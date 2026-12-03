# 게임 포털에 올리기 (itch.io · CrazyGames)

## 올릴 파일 만들기

```bash
bash tools/build_portal.sh itch
```

```bash
bash tools/build_portal.sh crazygames
```

- `dist/seoul-itch.zip`: itch.io·Newgrounds·GameJolt용. 게임 파일 그대로 (약 4.9MB, 파일 40개)
- `dist/seoul-crazygames.zip`: CrazyGames용. `index.html`에 CrazyGames SDK v3 스크립트가 더 들어간다
- `dist/`는 git에 넣지 않는다. 게임을 고친 뒤에는 다시 만들어 올린다.
- 포털 안(iframe)에서는 서비스 워커(오프라인 저장)를 등록하지 않는다.

이미지: `docs/store/` (표지 4가지 크기, 게임 화면 5장, 모두 영어 화면)

CrazyGames 표지(1920×1080, 800×1200, 800×800)는 게임 모델로 만든 그림이다 (CrazyGames 규칙: 게임 화면을 그대로 쓰지 말 것, 글자는 게임 제목만).
다시 만들기: 저장소 맨 위에서 `python3 -m http.server 8765` 를 켜 두고 `node tools/cover/make_covers.js`

CrazyGames 미리보기 영상: `docs/store/preview-1920x1080.mp4`(가로 16:9), `docs/store/preview-1080x1620.mp4`(세로 2:3).
약 18초, 소리 없음, 표지 그림으로 시작해서 광화문(작은 공) → 명동(건물 먹기) → 잠실(롯데월드타워 앞 큰 공) 순서.
다시 만들기: 같은 서버를 켜 두고 `node tools/video/record.js` (결과는 `dist/`에 생기므로 `docs/store/`로 옮긴다. 공은 간단한 봇이 몰아서 매번 조금씩 다르다)

## itch.io

1. https://itch.io 가입 → 오른쪽 위 메뉴 → **Upload new project**
2. 입력
   - Title: `Seoul: Eat Every Building`
   - Project URL: 예) `seoul-eat-every-building`
   - Short description: 아래 "한 줄 소개"
   - Classification: **Games**, Kind of project: **HTML**
   - Release status: **In development** (prototype이므로)
   - Pricing: **No payments** 또는 **Donate**(후원 받기)
   - Uploads: `dist/seoul-itch.zip` 올리고 **This file will be played in the browser** 체크
   - Embed options: 크기 **1280 × 720**, **Mobile friendly**(가로), **Fullscreen button** 체크
   - Description: 아래 "소개글"
   - Genre: **Action**, Tags: `3d`, `rolling`, `korea`, `seoul`, `city`, `casual`, `physics`, `webgl`, `real-world`, `map`
   - Cover image: `docs/store/cover-630x500-itch.jpg`
   - Screenshots: `docs/store/screenshot-*.jpg`
3. **Save** 후 **View page**에서 직접 한 판 해 보고, Visibility를 **Public**으로 바꾸면 공개.

## CrazyGames

1. https://developer.crazygames.com 가입 (개발자 포털)
2. 새 게임 제출 → HTML5 → `dist/seoul-crazygames.zip`의 **압축을 풀고**, 폴더 안의 6개 항목(`index.html`, `manifest.webmanifest`, `data`, `icons`, `src`, `vendor`)을 한꺼번에 업로드 칸에 끌어다 놓기.
   zip 그대로는 받지 않는다("Archive files are not supported"). 폴더째 넣으면 `index.html`이 한 단계 안으로 들어가므로 폴더 안의 내용을 넣는다.
   - Progress Save: **CrazyGames Data 모듈(클라우드 저장)** 쪽을 고른다. 이 묶음은 클리어 기록·언어·음악 설정을 Data 모듈에만 저장한다.
   - 언어: 처음에는 English로 시작하고, 시작 화면에서 한국어로 바꿀 수 있다 (고른 언어는 저장).
3. 포털의 미리보기·테스트 도구에서 아래 신호가 순서대로 찍히는지 확인
   - 시작 화면: SDK 초기화
   - 스테이지 시작: `loadingStart` → (지도 불러오기) → `loadingStop`
   - READY 카운트다운이 끝나면 `gameplayStart`, 일시정지 `gameplayStop`, 계속하기 `gameplayStart`
   - 결과 화면: `gameplayStop`, 클리어면 `happytime`
   - 결과 화면에서 **다시 하기** / **스테이지 목록**을 누르면 `midgame` 광고 → 광고 중 소리 꺼짐 → 끝나면 다음으로
4. 표지: `cover-1920x1080.jpg`, `cover-800x1200.jpg`, `cover-800x800.jpg` (포털 입력란이 다른 크기를 요구하면 알려 주세요)
5. 처음에는 일부 사용자에게만 보이는 테스트 기간(Basic Launch)을 거쳐 반응이 좋으면 전체 공개되고, 그때부터 광고 수익이 나뉜다.

### 확인하지 못한 것

SDK 연동(`src/platform.js`)은 CrazyGames 문서의 v3 방식(`window.CrazyGames.SDK`, `init()`, `environment`, `data`)과 맞췄고,
실제 SDK 대신 가짜 SDK로 신호 순서, 광고 뒤 진행, Data 모듈 저장을 확인했다.
제출 전에 위 3번의 테스트 도구로 꼭 확인할 것. SDK 호출은 모두 감싸 두어서 이름이 달라도 게임이 멈추지는 않는다 (그 신호만 빠짐).
그 밖에 포털이 요구할 수 있는 것:

- 저장: CrazyGames 묶음은 Data 모듈(`src/storage.js`), 그 밖에서는 브라우저 저장소(localStorage).
- 외부 요청: 글꼴을 Google Fonts에서 받는다. 외부 요청을 막는 포털이면 글꼴 파일을 zip에 넣어야 한다.
- 언어: CrazyGames 묶음은 처음에 English, 그 밖에서는 브라우저 언어. 어디서든 시작 화면에서 바꿀 수 있다.
  (CrazyGames 문서는 SDK의 사용자 언어를 따르라고 권하지만, 처음 언어는 English로 정했다.)

## 페이지 문구

### 한 줄 소개

- EN: Roll a sticky ball through real Seoul and grow it from a 10cm marble into a ball that swallows skyscrapers.
- KO: 실제 서울 지도 위에서 10cm 공을 굴려, 동전부터 빌딩까지 다 붙여 키우자.

### 소개글 (EN)

Roll a sticky ball through the real streets of Seoul!

Start as a tiny 10cm ball next to the statue of King Sejong. Coins, coffee cups, pigeons, taxis, buses, people: anything smaller than your ball sticks to it, and the more you pick up, the bigger you grow. Grow big enough and whole buildings start rolling up with you.

- 11 stages built from real OpenStreetMap data: Gwanghwamun, Hongdae, Myeongdong, Gangnam, Itaewon, Seongsu, Banpo, Dogok, Yeouido, Jamsil, and finally all of Seoul
- Real building footprints and heights, real hills, real landmarks: Gwanghwamun Gate, Myeongdong Cathedral, the 63 Building, Lotte World Tower (555m!), N Seoul Tower and the Han River bridges
- Building names pop up as you roll by. Eat them before the clock runs out!
- Korean / English, keyboard and touch controls

Controls: W/↑ forward · S/↓ back · A D/← → turn · Esc pause · M music. On phones, touch and drag.

Map data © OpenStreetMap contributors (ODbL).

### 소개글 (KO)

실제 서울 거리 위에서 공을 굴려 보세요!

세종대왕 동상 앞에서 10cm 공으로 시작합니다. 동전, 커피컵, 비둘기, 택시, 버스, 사람까지 공보다 작은 것은 닿으면 다 붙고, 붙일수록 공이 커집니다. 충분히 커지면 건물도 통째로 따라 굴러옵니다.

- OpenStreetMap 실제 지도로 만든 11개 스테이지: 광화문, 홍대, 명동, 강남역, 이태원, 성수, 반포, 도곡, 여의도, 잠실, 그리고 서울 전체
- 실제 건물 모양과 높이, 실제 언덕, 랜드마크: 광화문, 명동성당, 63빌딩, 롯데월드타워(555m), 남산서울타워, 한강 다리
- 지나가는 건물 이름이 말풍선으로 뜹니다. 시간 안에 다 먹어 치우세요!
- 한국어 / English, 키보드·터치 조작

조작: W/↑ 앞으로 · S/↓ 뒤로 · A D/← → 방향 전환 · Esc 일시정지 · M 음악. 휴대폰은 화면을 누른 채 드래그.

지도 데이터 © OpenStreetMap contributors (ODbL).
