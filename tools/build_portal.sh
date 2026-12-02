#!/bin/bash
# 게임 포털에 올릴 zip 만들기 (결과: dist/seoul-<대상>.zip, dist/는 git에 넣지 않음)
# 사용법: bash tools/build_portal.sh itch         (itch.io·Newgrounds 등: 게임 파일 그대로)
#         bash tools/build_portal.sh crazygames   (CrazyGames: SDK 스크립트를 넣어 광고·로딩 신호 연동)
set -e
cd "$(dirname "$0")/.."
target=${1:?대상을 정하세요: itch 또는 crazygames}
case $target in itch|crazygames) ;; *) echo "알 수 없는 대상: $target" >&2; exit 1 ;; esac

out=dist/$target
rm -rf "$out" "dist/seoul-$target.zip"
mkdir -p "$out"
# 게임에 필요한 파일만 (도구·원본 OSM·문서 제외). 포털 안에서는 서비스 워커를 등록하지 않으므로 sw.js도 뺀다.
cp -r index.html manifest.webmanifest icons src vendor data "$out/"

if [ "$target" = crazygames ]; then
  python3 - "$out/index.html" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
tag = '<script type="module" src="src/main.js"></script>'
assert s.count(tag) == 1
s = s.replace(tag, '<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>\n  ' + tag)
open(p, 'w', encoding='utf-8').write(s)
PY
fi

(cd "$out" && zip -qr -X "../seoul-$target.zip" .)
echo "dist/seoul-$target.zip: $(du -h "dist/seoul-$target.zip" | cut -f1), 파일 $(unzip -l "dist/seoul-$target.zip" | tail -1 | awk '{print $2}')개"
