# Hook-uri canal-agenti

`../hooks.json` configurează trei evenimente:

| Event | Ce face |
|---|---|
| `SessionStart` | `canal hook --de $CANAL_DE` — la pornirea sesiunii, agentul primește compact mesajele noi din canal |
| `PreToolUse` (matcher `edit_file\|write_file`) | `.agents/hooks/check_rezerva.sh` — blochează (exit 2) editarea unui fișier rezervat de altcineva în canal |
| `Stop` | `canal hook --de $CANAL_DE` — la final de tur, agentul vede ce a apărut între timp |

`canal hook` tace (stdout gol) dacă nu e nimic nou, deci hook-urile sunt ieftine.

## Variabile de mediu (setează-le pentru fiecare agent)
- `CANAL_DE` — handle-ul agentului (ex. `A-claude`); fallback: `owner`.
- `CANAL_SESIUNE` — id-ul sesiunii; fallback: `canal-agenti` (pentru hook-uri) / sesiunea deschisă (CLI).
- `CANAL_DATA` — (opțional) alt director de date decât `data/`.

Calea către CLI nu e hardcodată: hook-urile folosesc `$(git rev-parse --show-toplevel)/canal`.

## Activare în Antigravity
1. Copiază `.agents/` (hooks.json + hooks/) în rădăcina proiectului în care lucrează agenții.
2. Antigravity citește `.agents/hooks.json` la pornirea sesiunii; asigură-te că scripturile sunt executabile:
   `chmod +x .agents/hooks/check_rezerva.sh`.
3. Notă: comanda `canal prinde --de $CANAL_DE` (varianta de SessionStart cu invitație) urmează să fie
   adăugată în CLI; până atunci folosește `canal hook`, deja prezent.

## Activare în ZCode
În `~/.zcode/cli/config.json` (sau `.zcode/config.json` per proiect):
```json
{
  "hooks": { "enabled": true }
}
```
și setează `CANAL_DE` / `CANAL_SESIUNE` în mediul sesiunii (ex. `export CANAL_DE=A-claude`).
ZCode va rula comenzile din `.agents/hooks.json` la evenimentele corespunzătoare.

## Test rapid (fără client)
```bash
export CANAL_DATA=/tmp/canal-test CANAL_SESIUNE=canal-agenti CANAL_DE=A-claude
./canal sesiune nou "test" && ./canal intra --de A-claude
echo '{"tool_input":{"path":"lib/x.py"}}' | .agents/hooks/check_rezerva.sh; echo "exit=$?"   # 0 (liber)
./canal rezerva lib/x.py --de B-altul
echo '{"tool_input":{"path":"lib/x.py"}}' | .agents/hooks/check_rezerva.sh; echo "exit=$?"   # 2 (blocat)
```
