#!/usr/bin/env bash
# Capturi ale aplicației native cu date mock, sub Xvfb (fereastra Tauri reală).
# Cere: npm run dev pornit (build debug încarcă devUrl), cargo build făcut,
# Xvfb + scrot + xdotool. Ieșire: ../../capturi-aplicatie-v2 (sau $1).
# Navigarea e prin click pe tab-uri (Alt+cifră nu ajunge în WebKit sub Xvfb);
# coordonatele presupun fereastra implicită 1440×920 la origine.
set -eu
cd "$(dirname "$0")/.."
OUT="${1:-$(cd ../.. && pwd)/capturi-aplicatie-v2}"
mkdir -p "$OUT"
curl -sf http://127.0.0.1:5173/ >/dev/null || { echo "pornește întâi: npm run dev" >&2; exit 1; }
[ -x target/debug/canal-agenti-desktop ] || { echo "lipsește target/debug/canal-agenti-desktop (cargo build)" >&2; exit 1; }

export DISPLAY=:99
Xvfb :99 -screen 0 1500x980x24 >/tmp/xvfb.log 2>&1 &
XVFB=$!
sleep 1
rm -rf ~/.local/share/local.canal.agenti
CANAL_MOCK=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 ./target/debug/canal-agenti-desktop >/tmp/tauri-app.log 2>&1 &
APP=$!
trap 'kill $APP $XVFB 2>/dev/null || true' EXIT
sleep 8

shot() { xdotool mousemove 200 400; sleep 1; scrot -o "$OUT/$1.png"; echo "$OUT/$1.png"; }
tab() { xdotool mousemove "$1" 178 click 1; sleep 2; }

shot 01-acum
tab 665;  shot 02-agenti-acp
tab 790;  shot 03-documente-plan
tab 925;  shot 04-tablou
tab 1075; shot 05-brainstorming
tab 1205; shot 06-activitate
tab 1300; shot 07-consum-bugete
tab 1385; shot 08-setari-doctor
# temă întunecată (butonul ☾ din header), înapoi la Acum și Agenți
xdotool mousemove 1330 104 click 1; sleep 2
tab 560;  shot 09-acum-intunecat
tab 665;  shot 10-agenti-intunecat
