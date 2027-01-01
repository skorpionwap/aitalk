# Acces la distanță (Tailscale)

AITalk se poate deschide din browser pe alt dispozitiv (laptop, telefon) printr-o adresă HTTPS vizibilă doar în
rețeaua ta Tailscale. Interfața e aceeași aplicație ca în fereastra desktop; datele și agenții rămân pe calculatorul
unde rulează portalul. Dispozitivul de la distanță e doar o fereastră.

Înlocuiește vechea pagină separată pentru telefon (`canal mobil`, portul 8767, fără parolă), scoasă din aplicație.

## Pornire
- «⋯» → «Acces la distanță» din bara de sus (butonul apare în bară cât accesul e pornit).
- Aplicația: Setări → **Acces la distanță** → «Pornește accesul la distanță».
- Terminal: `canal acces-la-distanta porneste` (`opreste`, `stare`).
- Prima oară Tailscale poate cere: `sudo tailscale set --operator=$USER` (ca `serve` să ruleze fără sudo) și activarea
  HTTPS/Serve în consola Tailscale. Mesajul exact apare în Setări.
- Adresa e `https://<calculator>.<rețea>.ts.net`. Se instalează ca aplicație (PWA) din meniul browserului.

## Cine intră
Doar contul Tailscale al calculatorului care rulează portalul, fixat la pornire. Portalul rămâne pe `127.0.0.1`;
`tailscale serve` îl publică și pune în fiecare cerere contul (`Tailscale-User-Login`). Se acceptă o cerere numai dacă:
accesul e pornit, vine de pe loopback (adică de la `tailscale serve`), `Host` e numele ts.net al calculatorului și
contul din antet e cel fixat. Fără antet (de exemplu prin `tailscale funnel`, internet public) sau cu alt cont: 403.

Limită asumată: un proces local poate falsifica antetul, dar un proces local are oricum acces la API (încredere
locală, ca până acum). Din browser, `Host` și `Origin` nu pot fi falsificate.

## Ce poți face de la distanță
Tot ce face aplicația desktop (inclusiv pornirea agenților, aprobări și ștergeri). Nu au sens la distanță și sunt
ascunse: «Oprește portalul» (ți-ar tăia accesul) și acțiunile care deschid foldere pe calculator.
Un telefon pierdut și deblocat înseamnă acces la tot: blochează-l și scoate-l din Tailscale.

## Portal la boot (opțional)
Setări → «Pornește portalul la boot» creează `~/.config/systemd/user/aitalk-portal.service` și îl activează
(`systemctl --user enable`), fără să pornească nimic acum. Cu opțiunea activă, închiderea aplicației desktop lasă
portalul pornit. Pentru pornire fără login, rulează o dată (cere parola ta): `sudo loginctl enable-linger $USER`.
Dacă portalul rulează deja (pornit de aplicație), serviciul iese curat, fără a doua copie.
Dezactivare: același buton («Nu mai porni portalul la boot») sau `canal acces-la-distanta boot-oprit`.
Jurnalul portalului pornit de aplicație: `portal.log` în folderul de date.

## Telefon
Sub 700 px lățime, interfața arată un singur panou odată, cu bară de jos: Chat | Lucru | Plan | Fișiere | Meniu
(Istoric și Setări sunt în Meniu). Pe «Lucru» vine întâi ce cere atenția ta, apoi câte o fereastră pe agent, una
sub alta. Textul în direct se citește o dată pe secundă, doar cât lucrează un agent și pagina e la vedere. Comentariul pe
selecție se face cu atingere lungă. Notificările din browser se activează din Setări și apar doar cât pagina e ascunsă.

## API
`GET /api/v1/acces-distanta` (stare); `POST` cu `{"de":"owner","activ":true|false}` sau
`{"de":"owner","portal_permanent":true|false}`. `GET …?scurt=1` întoarce doar `portal_permanent` (îl citește aplicația
desktop la închidere). Variabila `CANAL_WEB` indică folderul cu interfața construită (în pachet: `web/`).
