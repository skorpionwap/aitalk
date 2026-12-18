#!/usr/bin/env bash
# Capturi ale aplicației native cu date mock (CANAL_MOCK=1), sub Xvfb.
# Cere: npm run dev pornit (build debug încarcă devUrl), cargo build făcut,
# Xvfb + scrot + xdotool. Ieșire: ../capturi-aplicatie (sau $1).
set -u
OUT="${1:-$(cd "$(dirname "$0")/../.." && pwd)/capturi-aplicatie}"
mkdir -p "$OUT"
export DISPLAY=:99
Xvfb :99 -screen 0 1500x980x24 >/tmp/xvfb.log 2>&1 &
XVFB=$!
sleep 1
cd "$(dirname "$0")/.."
rm -rf ~/.local/share/local.canal.agenti
CANAL_MOCK=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 ./target/debug/canal-agenti-desktop >/tmp/tauri-app.log 2>&1 &
APP=$!
sleep 6
shot() { scrot -o "$OUT/$1.png" && echo "$OUT/$1.png"; }
nav() { xdotool mousemove 80 "$1" click 1; sleep 1.4; }
shot 01-agenti-modele
nav 188; shot 02-canal-viu
nav 218; shot 03-tablou-cross-review
nav 248; shot 04-brainstorming
nav 278; shot 05-documente
xdotool mousemove 700 430 click 1; sleep 1.4; shot 06-document-panou-lateral
nav 338; shot 07-consum-bugete
nav 368; shot 08-doctor-registru-acp
nav 158; xdotool mousemove 1365 48 click 1; sleep 1.2; shot 09-agenti-tema-deschisa
kill $APP $XVFB 2>/dev/null
