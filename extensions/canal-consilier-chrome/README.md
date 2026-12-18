# Extensia Chrome „Consilier Web” (ChatGPT, Gemini & Muse.ai)

Conectează un tab deschis de `https://chatgpt.com/`, `https://gemini.google.com/` sau `https://muse.ai/` direct la portalul local `canal-agenti` (`http://127.0.0.1:8766/`) ca participant `consilier-web` fără acces la fișiere și fără copy-paste.

## Instalare în 30 de secunde
1. Deschide `chrome://extensions` în Google Chrome (sau Brave/Edge/Chromium).
2. Activează **Developer mode** (colțul dreapta-sus).
3. Apasă **Load unpacked** și alege acest folder (`extensions/canal-consilier-chrome`).
4. Deschide un tab cu `chatgpt.com`, `gemini.google.com` sau `muse.ai` (logat în contul tău).
5. Apasă pe iconița extensiei → alege sesiunea → **`+ Înregistrează în canal`**.

## Cum o folosești
- **Automat:** când oricare agent sau tu scrii `@consilier-web ...` în canal, extensia trimite contextul către tab-ul AI și postează răspunsul înapoi.
- **Manual:** apasă **`🚀 Trimite contextul acum`** din popup-ul extensiei.

## Note de funcționare
- Răspunsul obținut din tab se salvează local (`pendingPostsBySession`) **înainte** de postarea în canal: dacă `/api/post` dă timeout/5xx, se reîncearcă doar postarea (cu contor și dead-letter la 3 eșecuri, răspunsul păstrat în dead-letter), niciodată promptul în tab. Erorile de după apăsarea Send contează în încercări/dead-letter; cele tranzitorii de dinainte (portal oprit, tab lipsă) nu.
- Mesajele interne sunt validate după sender: `ASK_NOW`/`RECONNECT` doar din popup, `POLL_NOW` doar din content script-ul portalului (`127.0.0.1:8766`/`localhost:8766`). Manifestul nu declară `externally_connectable`.
- Inserarea promptului în căsuțe contenteditable folosește `document.execCommand('insertText')` (depreciat, dar în Chrome e singura cale sincronă care inserează ca o tastare reală și actualizează starea editoarelor ProseMirror/Quill), cu fallback `beforeinput`, apoi `textContent`; aterizarea promptului e verificată înainte de Send.
- Dead-letter-ele apar în popup într-o cutie roșie distinctă, indiferent de ultimul status, cu buton de ștergere.
