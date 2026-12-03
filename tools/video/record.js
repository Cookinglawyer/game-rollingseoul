// 포털 미리보기 영상 만들기 (CrazyGames: 15~20초, 소리 없음, 표지로 시작, 가로 1920x1080 · 세로 1080x1620)
// 사용법 (저장소 맨 위 폴더에서):
//   python3 -m http.server 8765 &
//   node tools/video/record.js [landscape|portrait|all] [http://localhost:8765]
// 결과: dist/preview-1920x1080.mp4, dist/preview-1080x1620.mp4 (dist/는 git에 넣지 않음)
//
// 실시간 녹화가 아니라, 게임 시간을 1/30초씩 직접 진행시키며 한 장씩 찍는다 (느린 컴퓨터에서도 정상 속도 영상).
// 게임의 setTimeout과 CSS 애니메이션(알림·말풍선)도 같은 가상 시간으로 맞춘다. 공은 간단한 봇이 몬다.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const which = process.argv[2] || 'all';
const base = process.argv[3] || 'http://localhost:8765';
const FPS = 30;

const FORMATS = {
  landscape: { w: 1920, h: 1080, coverLayout: 'landscape' },
  portrait: { w: 1080, h: 1620, coverLayout: 'portrait' },
};

// 장면: 스테이지, 시작 공 크기(m), 길이(초), 시작 위치(이름 있는 건물 근처면 near)
const SCENES = [
  { stage: 'gwanghwamun', d: 3, sec: 5.2 },
  { stage: 'myeongdong', d: 30, sec: 5.6 },
  { stage: 'jamsil', d: 272, sec: 6.4, near: '롯데월드타워', back: 330 },
];
const COVER_SEC = 1.0;
const FADE = 0.4;

const ALL_IDS = ['gwanghwamun', 'hongdae', 'myeongdong', 'gangnam', 'itaewon', 'seongsu', 'banpo', 'dogok', 'yeouido', 'jamsil', 'seoul'];

// 페이지 안에서: 가상 시간 setTimeout, CSS 애니메이션 맞추기, 봇
const PAGE_HELPERS = `
(() => {
  const realSetTimeout = window.setTimeout.bind(window);
  let virtual = false, vnow = 0, timers = [];
  window.setTimeout = (fn, ms = 0, ...a) => {
    if (!virtual) return realSetTimeout(fn, ms, ...a);
    const id = Math.random();
    timers.push({ id, t: vnow + ms, fn: () => fn(...a) });
    return id;
  };
  const realClear = window.clearTimeout.bind(window);
  window.clearTimeout = (id) => { timers = timers.filter((x) => x.id !== id); realClear(id); };
  const animStart = new WeakMap();

  window.__video = {
    start() { virtual = true; vnow = 0; timers = []; },
    // dt초 진행: 게임 갱신·그리기, 타이머, CSS 애니메이션
    step(dt) {
      const G = window.__game;
      vnow += dt * 1000;
      const due = timers.filter((x) => x.t <= vnow);
      timers = timers.filter((x) => x.t > vnow);
      due.sort((a, b) => a.t - b.t).forEach((x) => x.fn());
      G.update(dt);
      G.render();
      G.updateLabels(dt);
      for (const a of document.getAnimations()) {
        if (!animStart.has(a)) animStart.set(a, vnow);
        a.pause();
        a.currentTime = vnow - animStart.get(a);
      }
    },
  };

  // 봇: 지금 먹을 수 있는 가까운 것으로 방향을 튼다 (건물 우선). 막히면 다른 목표.
  window.__bot = (G, firstTarget) => {
    let target = firstTarget || null, retarget = 0, stuck = 0, lastPos = null, banned = new Set();
    const angTo = (x, z) => Math.atan2(x - G.ball.position.x, z - G.ball.position.z);
    G.input.update = () => {
      const c = G.ball.position;
      retarget -= 1 / 30;
      const alive = (t) => t && (t.alive !== false);
      if (!alive(target) || retarget <= 0) {
        retarget = 0.6;
        let best = null, bestScore = Infinity;
        const range = Math.max(60, G.diameter * 6);
        for (const b of G.world.buildings) {
          if (!b.alive || banned.has(b) || !G.canEatBuilding(b)) continue;
          const d = Math.hypot(b.x - c.x, b.z - c.z);
          if (d > range) continue;
          const s = d / Math.max(1, b.pick) ** 0.5;
          if (s < bestScore) { bestScore = s; best = b; }
        }
        if (!best) for (const it of G.items) {
          if (!it.alive || banned.has(it) || it.type.pick >= G.diameter * 0.8) continue;
          const d = Math.hypot(it.x - c.x, it.z - c.z);
          if (d > range) continue;
          const s = d / Math.max(0.05, it.type.pick) ** 0.35;
          if (s < bestScore) { bestScore = s; best = it; }
        }
        // 처음 목표(랜드마크)는 먹을 수 있을 때만 쫓는다
        if (firstTarget && alive(firstTarget) && G.canEatBuilding(firstTarget)) target = firstTarget;
        else target = best || target;
      }
      if (lastPos) {
        const moved = Math.hypot(c.x - lastPos[0], c.z - lastPos[1]);
        stuck = moved < G.diameter * 0.004 ? stuck + 1 : 0;
        if (stuck > 25 && target) { banned.add(target); target = null; retarget = 0; stuck = 0; }
      }
      lastPos = [c.x, c.z];
      let turn = 0;
      if (target) {
        let diff = angTo(target.x, target.z) - G.heading;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        turn = Math.max(-1, Math.min(1, diff * 2.5));
      }
      G.input.forward = 1;
      G.input.turn = turn;
    };
  };
})();
`;

async function renderCover(browser, fmt, file) {
  const page = await browser.newPage({ viewport: { width: fmt.w, height: fmt.h } });
  await page.goto(`${base}/tools/cover/index.html?layout=${fmt.coverLayout}`);
  await page.waitForFunction(() => window.__done, null, { timeout: 180000 });
  await page.screenshot({ path: file });
  await page.close();
}

async function recordScene(browser, fmt, scene, dir) {
  const ctx = await browser.newContext({ viewport: { width: fmt.w, height: fmt.h }, locale: 'en-US' });
  await ctx.addInitScript(({ ids }) => {
    const cleared = {};
    ids.forEach((i) => (cleared[i] = { size: 300, time: 200 }));
    localStorage.setItem('seoul-ddamukgi-save', JSON.stringify({ cleared }));
    localStorage.setItem('seoul-ddamukgi-lang', 'en');
    localStorage.setItem('seoul-ddamukgi-music-off', '1');
  }, { ids: ALL_IDS });
  await ctx.addInitScript(PAGE_HELPERS);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.goto(base + '/');
  await page.waitForFunction(() => document.querySelector('.lang-btn[aria-pressed=true]'));
  // 맑은 날만, 스테이지 열기
  await page.evaluate(async (id) => {
    const sky = await import('/src/game/sky.js');
    sky.WEATHERS.splice(1);
    const { STAGES } = await import('/src/stages.js');
    document.getElementById('btn-start').click();
    await new Promise((r) => setTimeout(r, 300));
    [...document.querySelectorAll('.stage-card')][STAGES.findIndex((s) => s.id === id)].click();
    await new Promise((r) => setTimeout(r, 300));
    document.getElementById('btn-play').click();
  }, scene.stage);
  await page.waitForFunction(() => window.__game && window.__game.running, null, { timeout: 180000 });
  await page.evaluate((sc) => {
    const G = window.__game;
    G.loop = () => {}; // 자동 진행을 멈추고 우리가 한 칸씩 진행
    G.diameter = sc.d; G.r = sc.d / 2;
    let first = null;
    if (sc.near) {
      first = G.world.buildings.find((b) => b.name === sc.near);
      // 목표 건물 남쪽 back(m) 지점에서 건물을 바라보고 시작
      const p = G.ball.position;
      p.x = first.x; p.z = first.z + sc.back;
      G.heading = Math.PI; G.camYaw = G.heading;
    }
    G.pickable = new Set(); G.announced = new Set(); G.buildingsUnlocked = false;
    G.countdown = 0.01;
    window.__video.start();
    window.__bot(G, first);
    // 첫 프레임 전에 카메라·말풍선을 자리 잡게 몇 칸 진행 (찍지 않음)
    for (let i = 0; i < 20; i++) window.__video.step(1 / 30);
    document.getElementById('countdown').hidden = true;
    document.getElementById('feed').innerHTML = '';
    document.getElementById('banner').hidden = true;
  }, scene);
  const n = Math.round(scene.sec * FPS * (Number(process.env.VIDEO_SCALE) || 1));
  for (let i = 0; i < n; i++) {
    await page.evaluate(() => window.__video.step(1 / 30));
    await page.screenshot({ path: path.join(dir, `f${String(i).padStart(4, '0')}.png`) });
    if (i % 30 === 0) process.stdout.write(`  ${scene.stage} ${i}/${n}\r`);
  }
  const end = await page.evaluate(() => ({ d: window.__game.diameter.toFixed(1), eaten: window.__game.bEaten }));
  console.log(`  ${scene.stage}: ${n} frames, ball ${end.d}m, buildings ${end.eaten}`);
  await ctx.close();
}

function ff(args) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
}

async function make(browser, name) {
  const fmt = FORMATS[name];
  const work = path.join(ROOT, 'dist', `video-${name}`);
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  console.log(`${name} ${fmt.w}x${fmt.h}`);
  const cover = path.join(work, 'cover.png');
  await renderCover(browser, fmt, cover);
  const clips = [];
  // 표지 정지 화면
  const coverClip = path.join(work, 'clip0.mp4');
  ff(['-loop', '1', '-framerate', String(FPS), '-t', String(COVER_SEC + FADE), '-i', cover, '-vf', `scale=${fmt.w}:${fmt.h},format=yuv420p`, '-c:v', 'libx264', '-crf', '16', coverClip]);
  clips.push({ file: coverClip, sec: COVER_SEC + FADE });
  for (const [i, sc] of SCENES.entries()) {
    const dir = path.join(work, `s${i}`);
    fs.mkdirSync(dir);
    await recordScene(browser, fmt, sc, dir);
    const clip = path.join(work, `clip${i + 1}.mp4`);
    ff(['-framerate', String(FPS), '-i', path.join(dir, 'f%04d.png'), '-vf', `scale=${fmt.w}:${fmt.h},format=yuv420p`, '-c:v', 'libx264', '-crf', '16', clip]);
    clips.push({ file: clip, sec: Math.round(sc.sec * FPS) / FPS });
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // 이어 붙이기: 장면 사이 0.4초 겹쳐 넘기기 (검은 화면 없음), 소리 없음
  const inputs = clips.flatMap((c) => ['-i', c.file]);
  let filter = '', last = '[0:v]', offset = 0;
  for (let i = 1; i < clips.length; i++) {
    offset += clips[i - 1].sec - FADE;
    const out = i === clips.length - 1 ? '[v]' : `[x${i}]`;
    filter += `${last}[${i}:v]xfade=transition=fade:duration=${FADE}:offset=${offset.toFixed(3)}${out};`;
    last = out;
  }
  const outFile = path.join(ROOT, 'dist', `preview-${fmt.w}x${fmt.h}.mp4`);
  ff([...inputs, '-filter_complex', filter.replace(/;$/, ''), '-map', '[v]', '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart', outFile]);
  const total = clips.reduce((s, c) => s + c.sec, 0) - FADE * (clips.length - 1);
  console.log(`dist/${path.basename(outFile)}: ${total.toFixed(1)}s, ${(fs.statSync(outFile).size / 1e6).toFixed(1)}MB`);
  fs.rmSync(work, { recursive: true, force: true });
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars'] });
  for (const name of which === 'all' ? ['landscape', 'portrait'] : [which]) await make(browser, name);
  await browser.close();
})();
