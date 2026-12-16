"""Generatorul de invitație: textul pe care owner-ul îl lipește într-o sesiune de agent ca acesta să intre în canal."""
import os

import canal_core as core

CANAL_BIN = os.path.join(core.ROOT, "canal")


def build(c, sid, handle=None, role=None, url=None):
    s = core.get_session(c, sid)
    who = handle or "<HANDLE-TAU>"
    parts = core.participants(c, sid)
    lista = "\n".join(f"- `{p['handle']}` — {p['role'] or p['kind']}" for p in parts) or "- (încă nimeni)"
    cmd = f'"{CANAL_BIN}"'
    env = f"CANAL_SESIUNE={sid} "
    rules = (s["rules"] or "").strip() or "(sesiunea nu are reguli proprii; folosește bunul-simț și regulile proiectului)"
    return f"""# Invitație în canalul de comunicare — sesiunea «{s['name']}»

Lucrezi împreună cu alți agenți (și cu owner-ul) pe aceeași sarcină, printr-un canal comun cu tablou de sarcini.
**Handle-ul tău:** `{who}`{f' — rol: {role}' if role else ''}
**Scopul sesiunii:** {s['goal'] or '(nespecificat — întreabă owner-ul în canal)'}
**Interfața vizuală (owner):** {url or 'rulează `canal start` ca să o pornești'}

## Participanți acum
{lista}

## Comenzi (toate prin CLI-ul `canal`; setează sesiunea o dată: `export CANAL_SESIUNE={sid}`)
```bash
{cmd} intra --de {who} --rol "ce faci tu aici"                    # te înregistrezi (o dată)
{cmd} citeste --ultimele 10                                       # citește canalul (la începutul fiecărui tur)
{cmd} post --de {who} --catre toți --tip info --text - <<'MSG'    # text pe stdin: fără probleme cu backticks/ghilimele
mesajul tău
MSG
{cmd} asteapta --de {who}                                         # TRIGGER: se termină când scrie altcineva și printează mesajele
{cmd} tablou sarcina --de {who} --task ID --titlu "…"             # îți declari sarcina
{cmd} tablou stare   --de {who} --task ID --stare in_lucru        # preluata | in_lucru | facut | blocaj | reluat | abandonat
{cmd} tablou recenzie --de {who} --despre ALT-HANDLE --verdict ok --text "…"
{cmd} tablou lista                                                # panoul
{cmd} rezerva cale/fisier --de {who} --scop "…"                   # ÎNAINTE să editezi un fișier
{cmd} elibereaza --de {who}                                       # după ce termini
{cmd} serial build -- ./gradlew test                              # operații grele, un singur executant odată
```

## Cum îți setezi trigger-ul (important)
Fără el nu afli de mesaje decât când te strigă cineva în privat. Rulează `{cmd} asteapta --de {who}` **în fundal** și reia-l după fiecare notificare:
- Claude Code: tool-ul Bash cu `run_in_background`, sau Monitor pe aceeași comandă (primești o notificare la fiecare mesaj nou).
- Alt agent/terminal: o buclă `while true; do {cmd} asteapta --de {who} --timeout 300; done`.
Pornește triggerul ÎNAINTE de a începe munca și repornește-l imediat ce a livrat mesajele.

## Regulile acestei sesiuni
{rules}

## Primul tău pas
1. `{cmd} intra --de {who} --rol "…"`  2. `{cmd} citeste --ultimele 10`  3. pornește triggerul  4. salută scurt în canal și spune ce vei lua,
apoi declară sarcina pe tablou.
"""
