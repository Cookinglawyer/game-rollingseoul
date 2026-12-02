// 게임 포털 연동 (CrazyGames HTML5 SDK v3).
// CrazyGames용 묶음(tools/build_portal.sh crazygames)에만 SDK 스크립트가 들어가고,
// GitHub Pages·itch.io에서는 SDK가 없으므로 아래 함수는 모두 아무것도 하지 않는다.
// SDK 호출은 하나하나 있는지 확인하고 try/catch로 감싸, SDK가 바뀌거나 실패해도 게임은 그대로 돈다.
import { setAudioSuspended } from './game/audio.js';
import { useStorage } from './storage.js';

const sdk = () => window.CrazyGames?.SDK;
let active = false;
let playing = false;

// 시작할 때 한 번. 포털이면 true. SDK 초기화가 너무 오래 걸리면(5초) 포털 기능 없이 시작한다.
export async function initPlatform() {
  if (!sdk()) return false;
  try {
    await Promise.race([
      sdk().init(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
    ]);
    // environment: 'crazygames'(실제 사이트), 'local'(개발 중 테스트), 'disabled'(그 밖의 곳)
    active = sdk().environment !== 'disabled';
    // 저장은 CrazyGames Data 모듈로 (로그인 사용자는 계정에, 아니면 SDK가 알아서 브라우저에)
    if (active && sdk().data?.getItem) useStorage(sdk().data);
  } catch (e) {
    console.warn('CrazyGames SDK init 실패:', e);
    active = false;
  }
  return active;
}

export function onPortal() {
  return active;
}

function game(method) {
  if (!active) return;
  try {
    sdk().game?.[method]?.();
  } catch (e) {
    console.warn(`CrazyGames SDK game.${method} 실패:`, e);
  }
}

// 지도 불러오기 시작·끝
export const loadingStart = () => game('loadingStart');
export const loadingStop = () => game('loadingStop');

// 실제로 굴리는 중인지 (카운트다운 뒤 ~ 일시정지·결과 화면 전)
export function setPlaying(on) {
  if (on === playing) return;
  playing = on;
  game(on ? 'gameplayStart' : 'gameplayStop');
}

// 좋은 순간 (스테이지 클리어)
export const happytime = () => game('happytime');

// 판과 판 사이 광고. 광고가 나오는 동안은 소리를 끄고, 끝나면(또는 실패하면) 이어서 진행한다.
export function midgameAd() {
  if (!active || !sdk().ad?.requestAd) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setAudioSuspended(false);
      resolve();
    };
    try {
      sdk().ad.requestAd('midgame', {
        adStarted: () => setAudioSuspended(true),
        adFinished: finish,
        adError: finish,
      });
    } catch (e) {
      console.warn('CrazyGames 광고 요청 실패:', e);
      finish();
    }
    // 콜백이 끝내 오지 않아도 게임이 멈춰 있지 않게
    setTimeout(finish, 60000);
  });
}
