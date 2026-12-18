#!/usr/bin/env bash
# check_rezerva.sh — hook PreToolUse (editare + shell: Edit|Write|Bash la ZCode/Claude Code,
# edit_file|write_file|run_command la Antigravity)
# pentru canal-agenti. Punct de intrare comun pentru toate clientelele: decizia se ia în `canal hook`, care citește
# JSON-ul de pe stdin, își găsește handle-ul din identitatea legată de sesiunea clientului și iese cu:
#   0, tăcere          — fișierul e liber sau e rezervat de cel care editează
#   0, {"decision":…}  — Antigravity: "deny", sau "ask" când identitatea nu e cunoscută
#   2, mesaj pe stderr — ZCode și Claude Code: refuz deliberat, cu motivul
# Formatul se alege singur după JSON-ul de pe stdin.
#
# Prima versiune decidea aici, în bash, și lăsa să treacă orice editare în ZCode și Claude Code: câmpul gol al
# conversației dispărea la `IFS=$'\t' read` (tabul e spațiu IFS), calea nimerisea în CONV_ID, RAW rămânea gol,
# deci exit 0 pe orice fișier, chiar rezervat de altcineva.
# Rădăcina proiectului se ia din locul scriptului, nu din directorul curent al hook-ului (care poate fi oricare).
ROOT="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/../.." 2>/dev/null && pwd)" || {
  echo "BLOCAT: garda de rezervări nu își găsește rădăcina (check_rezerva.sh mutat?) — editarea e oprită până repari instalarea (canal doctor)." >&2
  exit 2
}
# fail-closed deliberat, dar cu motiv: fără canal/python3 garda nu poate decide,
# deci editarea nu trece tăcut; reparația e reinstalarea din rădăcina corectă
[ -f "$ROOT/canal" ] || {
  echo "BLOCAT: lipsește $ROOT/canal — garda de rezervări nu poate rula (proiect mutat? rulează «canal instalare» din rădăcina corectă)." >&2
  exit 2
}
command -v python3 >/dev/null 2>&1 || {
  echo "BLOCAT: python3 nu e în PATH — garda de rezervări nu poate rula." >&2
  exit 2
}
# prima args e calea, DOAR dacă nu e o opțiune: `check_rezerva.sh --sesiune X` nu trebuie să trateze
# «--sesiune» ca pe o cale de fișier; opțiunile (--sesiune, --de, --cale…) trec ca atare spre `canal hook`
case "$1" in
  ""|-*) ;;
  *) set -- --cale "$1" "${@:2}" ;;
esac
exec python3 "$ROOT/canal" hook --format auto "$@"
