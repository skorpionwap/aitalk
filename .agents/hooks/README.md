# Hook-uri canal-agenti

Configurația se scrie cu `./canal instalare --client <client> --sesiune ID --scrie`
(ZCode: `.zcode/config.json`, Claude Code: `.claude/settings.json`, Antigravity:
`.agents/hooks.json` schema `hooks`, OpenCode: plugin `.opencode/plugins/canal.js`).
Nu edita schemele de mână; `canal doctor --client <client>` verifică ce e pe disc
față de ce rulează clientul de fapt.

| Event | Ce face |
|---|---|
| `SessionStart` | `canal hook --format <client>` — la pornirea sesiunii, agentul primește compact mesajele noi |
| `PreToolUse` (matcher larg: `Edit\|Write\|MultiEdit\|NotebookEdit\|Bash\|edit_file\|write_file\|replace_file_content\|multi_replace_file_content\|apply_patch\|create_file`, la Antigravity și `run_command`) | garda rezervărilor: editarea/shell-ul care atinge fișierul altui agent e refuzat (exit 2 / `deny`); la Antigravity prin shim-ul `.agents/hooks/check_rezerva.sh` |
| `Stop` | `canal hook --continua` — mesajele prioritare cer continuarea turei |

Handle-ul nu stă în configurație și nu vine din `CANAL_DE` ca fallback la owner:
`canal intra --de HANDLE` leagă identitatea de sesiunea clientului, iar hook-ul o
găsește de acolo. Fără identitate cunoscută, garda nu presupune owner.

`check_rezerva.sh` e fail-closed: dacă rădăcina/`canal` lipsește, iese cu 2 și
blochează editarea, cu mesaj — o gardă care nu poate rula nu lasă editarea să
treacă tăcut. Dacă blochează legitim (proiect mutat), reinstalează din rădăcina
corectă.

## Test rapid (fără client)
```bash
export CANAL_DATA=/tmp/canal-test
./canal sesiune nou "test"
./canal intra --de A-claude
echo '{"hook_event_name":"PreToolUse","tool_input":{"path":"lib/x.py"}}' | .agents/hooks/check_rezerva.sh; echo "exit=$?"   # 0 (liber)
./canal rezerva lib/x.py --de B-altul   # B-altul trebuie să fie participant
echo '{"hook_event_name":"PreToolUse","tool_input":{"path":"lib/x.py"}}' | .agents/hooks/check_rezerva.sh; echo "exit=$?"   # 2 (blocat, dacă identitatea e A-claude)
```

**Clientul își încarcă hook-urile la deschiderea sesiunii.** După rescrierea
configurației, o sesiune deja deschisă poate rula comenzile vechi; verificarea se
face într-o **sesiune nouă**, cu `canal doctor`.
