#!/bin/bash
# Pornire portal canal-agenti cu dublu-click:
# pornește serverul în fundal (dacă nu rulează deja), apoi deschide interfața în browser.
# Nu deschide terminal; nu strică nimic dacă portalul rulează deja.
cd "$(dirname "$0")" || exit 1
PORT="${CANAL_PORT:-8766}"
URL="http://127.0.0.1:${PORT}/"

# pornește portalul în fundal; dacă rulează deja, comanda nu face nimic (ieșire 0)
./canal start --port "$PORT" --fundal --nu-deschide >/tmp/canal-start.log 2>&1

# așteaptă scurt până răspunde serverul (max ~5 s), apoi deschide browserul
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -s -o /dev/null --max-time 1 "http://127.0.0.1:${PORT}/api/sessions"; then
    break
  fi
  sleep 0.5
done
xdg-open "$URL" >/dev/null 2>&1 &
