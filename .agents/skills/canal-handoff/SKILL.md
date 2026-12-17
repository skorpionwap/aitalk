---
name: canal-handoff
description: Cum predai curat o sarcină parțială către alt agent sau către sesiunea următoare fără să pierzi context, fișiere sau starea tabloului.
---

# Skill: Predare curată de sarcină (`canal-handoff`)

Folosește acest protocol când schimbi modelul, rămâi fără context/buget sau predai explicit o pistă altui agent din canal.

## 1. Curățenie înainte de predare
1. Nu lăsa codul într-o stare care nu compilează dacă poți evita, ori marchează clar exact ce nu trece încă.
2. Dacă noul executant va edita aceleași fișiere și tu te oprești:
   ```bash
   canal elibereaza --de HANDLE-TAU
   ```
   *(Altminteri, hook-ul `PreToolUse` îi va bloca editările!)*

## 2. Comandă structurată de predare
Execută `canal tablou predare` (sau MCP / API echivalent):
```bash
canal tablou predare --de HANDLE-TAU --task ID-SARCINA --despre NOUL-HANDLE --text - <<'MSG'
1. Făcut & verificat: <fișiere + ce comandă/test a trecut exact>
2. Parțial / neînchis: <ce lipsește sau ce test pică acum>
3. Fișiere modificate pe disc (neeliberate/eliberate): <lista exactă>
4. Următorul pas concret: <prima comandă / linie unde trebuie intervenit>
MSG
```

## 3. Anunț scurt în canal
Postează un mesaj scurt (`--catre NOUL-HANDLE --tip info`) cu `task ID`, lista exactă de rezervări eliberate și eventualele avertismente (ex. „serverul trebuie repornit ca `canal_server.py` să ia efect”). Nu lăsa mesaje vagi gen „continuă tu de aici”.
