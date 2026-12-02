// 저장소: 평소에는 브라우저 localStorage, CrazyGames에서는 SDK Data 모듈(로그인하면 계정에 저장되어 다른 기기와 맞춰짐).
// 두 저장소는 getItem/setItem 사용법이 같다. 어느 쪽을 쓸지는 src/platform.js가 SDK 초기화 뒤에 정한다.
// CrazyGames 규칙: Data 모듈을 쓰면 로컬 저장에 따로 기대지 말 것 → 포털에서는 Data 모듈에만 쓴다.
let backend = null;

export function useStorage(store) {
  backend = store;
}

export function getItem(key) {
  try {
    return (backend || localStorage).getItem(key);
  } catch {
    return null; // 저장이 막힌 환경
  }
}

export function setItem(key, value) {
  try {
    (backend || localStorage).setItem(key, String(value));
  } catch {
    // 저장이 막힌 환경에서는 이번 실행 동안만 유지
  }
}
