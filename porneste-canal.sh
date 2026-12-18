#!/bin/bash
# Pornire portal canal-agenti cu dublu-click:
# pornește serverul în fundal (dacă nu rulează deja), apoi deschide interfața în browser.
# Nu deschide terminal; nu strică nimic dacă portalul rulează deja.
# Dacă pornirea eșuează, iese cu eroare FĂRĂ să deschidă browserul spre un
# server mort; motivul rămâne în jurnalul de mai jos.
cd "$(dirname "$0")" || exit 1
PORT="${CANAL_PORT:-8766}"
case "$PORT" in
  ''|*[!0-9]*)
    echo "CANAL_PORT invalid: $PORT (trebuie număr 1-65535)" >&2
    exit 1
    ;;
esac
if [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
  echo "CANAL_PORT invalid: $PORT (trebuie număr 1-65535)" >&2
  exit 1
fi
URL="http://127.0.0.1:${PORT}/"

LOG_DIR="${XDG_STATE_HOME:-$HOME/.local/state}"
mkdir -p "$LOG_DIR" 2>/dev/null || true
if [ ! -w "$LOG_DIR" ]; then
  LOG_DIR="./data"
  mkdir -p "$LOG_DIR" 2>/dev/null || true
fi
LOG_FILE="${LOG_DIR}/canal-start.log"

# pornește portalul în fundal; dacă rulează deja, comanda nu face nimic (ieșire 0)
if ! ./canal start --port "$PORT" --fundal --nu-deschide >"$LOG_FILE" 2>&1; then
  echo "pornirea canalului a eșuat; detalii în $LOG_FILE" >&2
  exit 1
fi

# așteaptă scurt până răspunde serverul (max ~5 s), apoi deschide browserul;
# curl -f: un răspuns HTTP de eroare nu înseamnă «serverul e sus»
for i in 1 2 3 4 5 6 7 8 9 10; do
  if command -v curl >/dev/null 2>&1; then
    curl -fs -o /dev/null --max-time 1 "http://127.0.0.1:${PORT}/api/sessions" && break
  elif python3 -c 'import sys, urllib.request; urllib.request.urlopen(sys.argv[1], timeout=1)' \
      "http://127.0.0.1:${PORT}/api/sessions" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done
xdg-open "$URL" >/dev/null 2>&1 &
