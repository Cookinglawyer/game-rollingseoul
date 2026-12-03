// 포털 표지 만들기: tools/cover/index.html을 크기별로 찍어 docs/store/cover-*.jpg로 저장
// 사용법 (저장소 맨 위 폴더에서):
//   python3 -m http.server 8765 &
//   node tools/cover/make_covers.js [http://localhost:8765]
// Playwright와 Chromium이 필요하다. 2배로 찍은 뒤 줄여서 가장자리를 매끄럽게 한다.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const path = require('path');

const base = process.argv[2] || 'http://localhost:8765';
const out = path.join(__dirname, '..', '..', 'docs', 'store');
const SIZES = [
  { layout: 'landscape', w: 1920, h: 1080 },
  { layout: 'portrait', w: 800, h: 1200 },
  { layout: 'square', w: 800, h: 800 },
];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const s of SIZES) {
    const page = await browser.newPage({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: 2 });
    page.on('pageerror', (e) => console.error(s.layout, e.message));
    await page.goto(`${base}/tools/cover/index.html?layout=${s.layout}`);
    await page.waitForFunction(() => window.__done, null, { timeout: 180000 });
    const png = path.join(out, `cover-${s.w}x${s.h}.png`);
    await page.screenshot({ path: png });
    // 2배 → 원래 크기 JPG
    execFileSync('python3', ['-c', `
from PIL import Image
im = Image.open(${JSON.stringify(png)}).convert('RGB').resize((${s.w}, ${s.h}), Image.LANCZOS)
im.save(${JSON.stringify(png.replace(/\.png$/, '.jpg'))}, quality=92, optimize=True)
import os; os.remove(${JSON.stringify(png)})
`]);
    console.log(`docs/store/cover-${s.w}x${s.h}.jpg`);
    await page.close();
  }
  await browser.close();
})();
