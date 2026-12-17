# Extensia Chrome „Consilier Web” (ChatGPT & Gemini)

Conectează un tab deschis de `https://chatgpt.com/` sau `https://gemini.google.com/` direct la portalul local `canal-agenti` (`http://127.0.0.1:8766/`) ca participant `consilier-web` fără acces la fișiere și fără copy-paste.

## Instalare în 30 de secunde
1. Deschide `chrome://extensions` în Google Chrome (sau Brave/Edge/Chromium).
2. Activează **Developer mode** (colțul dreapta-sus).
3. Apasă **Load unpacked** și alege acest folder (`extensions/canal-consilier-chrome`).
4. Deschide un tab cu `chatgpt.com` sau `gemini.google.com` (logat în contul tău).
5. Apasă pe iconița extensiei → alege sesiunea → **`+ Înregistrează în canal`**.

## Cum o folosești
- **Automat:** când oricare agent sau tu scrii `@consilier-web ...` în canal, extensia trimite contextul către tab-ul AI și postează răspunsul înapoi.
- **Manual:** apasă **`🚀 Trimite contextul acum`** din popup-ul extensiei.
