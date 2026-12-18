# PROMPT pentru agentul care implementează — copiază-l ca mesaj întreg

---

Ești agentul desemnat să transpună redesignul aprobat al interfeței «Canal agenți» în
aplicația nativă React (desktop-tauri). Owner-ul a aprobat prototipul ca direcție finală;
munca ta e să-l implementezi fidel, nu să-l reinterpretezi.

**Pasul 1 — citește în ordinea asta:**
1. `prototipuri/HANDOFF-implementare.md` — specificația completă: tokenuri exacte, anatomia
   shell-ului, toate interacțiunile, maparea pe codul real, fazele A/B/C cu checklist,
   capcanele documentate și lista de verificare finală. Nu începe înainte să-l fi citit cap-coadă.
2. `prototipuri/canal-agenti-redesign.html` — prototipul funcțional (un singur fișier HTML
   standalone). Deschide-l direct în browser (file:// merge) sau servește folderul:
   `python3 -m http.server 8766` din `prototipuri/` → http://localhost:8766/canal-agenti-redesign.html.
   Operază-l cap-coadă: rail, chat (răspunde/ack/doc-link), dock cu tab-uri, resize prin drag,
   dialoguri, meniu sesiuni, Proceed, Ctrl+K. El e adevărul vizual și comportamental.
3. `prototipuri/.ref/*.png` — capturi ZCode (conversation/collapsed/settings/search, light+dark),
   referința de gust pentru texturi, spațiere și meniuri.

**Pasul 2 — respectă granițele:**
- Implementezi DOAR în `desktop-tauri/src/` pe fazele A/B/C din HANDOFF, câte un PR reversibil.
- Backend (`lib/`, `canal*`, `data/`), API-ul (`desktop-tauri/src/api/`) și testele NU se
  schimbă; toate testele din `desktop-tauri/src/__tests__/` trebuie să rămână verzi.
- Identitatea Ubuntu se păstrează: ◈, #e95420 raționat, font Ubuntu, tot în română,
  persistențele existente. Nu aduce indigo, nu aduce emoji, nu aduce fonturi noi.
- Conținutul dialogurilor îl iei din `components/Dialogs.tsx` (câmpurile reale), doar
  înfățișarea e nouă (448px, radius 16, zoom-in, distructiv roșu solid).
- Dacă ceva din prototip contrazice codul real sau contractul din REGULI.md, codul real
  câștigă și întrebi ownerul în canal înainte să „repari" prototipul.

**Pasul 3 — verifică-ți singur:**
Urmează lista de fluxuri din §9 al HANDOFF (sesiuni, doc-link → dock, subliniere + comentariu,
invitare, Proceed, oprirea portalului, scurtături, resize + persistențe) și lasă capturi
ecran cu ecran în PR. Definition of done per fază e scris în HANDOFF §7.

Raportează în canal la fiecare fază încheiată, cu capturi și ce a rămas din fază următoare.
