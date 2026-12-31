"""Acces la distanță prin Tailscale și pornirea portalului la boot.

Portalul rămâne pe 127.0.0.1. `tailscale serve` îl publică doar în rețeaua owner-ului, cu HTTPS valid,
și pune în fiecare cerere contul care apelează (antetul `Tailscale-User-Login`). Poarta de aici
(`permis`) acceptă o cerere de la distanță numai dacă:
  * accesul la distanță e pornit,
  * cererea vine de pe loopback (adică de la `tailscale serve`, nu de pe o altă mașină),
  * `Host` e numele ts.net al acestui calculator (sau local, când antetul de identitate e prezent),
  * contul din antet e exact contul owner-ului fixat la activare.
Fără antet sau cu alt cont: refuz. `tailscale funnel` (internet public) nu pune antetul, deci nu trece.
Ce nu apără: un proces local poate falsifica antetul, dar un proces local are oricum acces la API
(aceeași încredere locală ca până acum). Din browser, antetele `Host` și `Origin` nu pot fi falsificate.
"""
import getpass
import ipaddress
import json
import os
import re
import shlex
import shutil
import subprocess
import sys

import canal_core as core

NUME_SERVICIU = "aitalk-portal.service"
PORT_PORTAL = 8766
PORT_HTTPS_IMPLICIT = 443
ANTET_CONT = "Tailscale-User-Login"


class DistantaEroare(Exception):
    """Mesaj pentru om (se afișează în Setări sau în terminal)."""


# ───────────────────────── configurare ─────────────────────────
def _cale_config():
    return os.path.join(core.DATA, "acces-distanta.json")


def citeste_config():
    try:
        with open(_cale_config(), encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _scrie_config(d):
    os.makedirs(core.DATA, exist_ok=True)
    core.scrie_atomic(_cale_config(), json.dumps(d, ensure_ascii=False, indent=2) + "\n")


# ───────────────────────── rulare comenzi ─────────────────────────
def _rula(argv, timeout=20):
    """(cod, stdout, stderr). Singurul loc care pornește procese: testele îl înlocuiesc."""
    try:
        r = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, check=False)
    except FileNotFoundError:
        return 127, "", f"{argv[0]}: negăsit"
    except subprocess.TimeoutExpired as e:
        # ce a apucat să scrie până atunci (ex. linkul de activare Tailscale) e cel mai util lucru de arătat
        def _text(x):
            return x.decode("utf-8", "replace") if isinstance(x, bytes) else (x or "")
        return 124, _text(e.stdout), (_text(e.stderr) + f"\n{argv[0]}: nu a răspuns în {timeout} s").strip()
    return r.returncode, r.stdout or "", r.stderr or ""


def _tailscale():
    return shutil.which("tailscale") or "tailscale"


# ───────────────────────── Tailscale ─────────────────────────
def identitate():
    """{'host': 'fedora.rețea.ts.net', 'cont': 'cineva@…', 'stare': 'Running'}.
    Ridică DistantaEroare cu un mesaj clar dacă Tailscale lipsește sau nu e conectat."""
    cod, out, err = _rula([_tailscale(), "status", "--json"])
    if cod == 127:
        raise DistantaEroare("Tailscale nu e instalat pe acest calculator.")
    if cod != 0 and not out.strip():
        raise DistantaEroare("Tailscale nu răspunde: " + (err.strip() or f"cod {cod}"))
    try:
        d = json.loads(out)
        eu = d["Self"]
        host = str(eu["DNSName"]).rstrip(".").lower()
        cont = str(d["User"][str(eu["UserID"])]["LoginName"])
    except (ValueError, KeyError, TypeError):
        raise DistantaEroare("Nu pot citi contul și numele din Tailscale. Ești conectat? Încearcă `tailscale up`.")
    stare = str(d.get("BackendState") or "")
    if stare != "Running":
        raise DistantaEroare(f"Tailscale nu e conectat (stare: {stare or 'necunoscută'}). Rulează `tailscale up`.")
    if not host or not cont:
        raise DistantaEroare("Tailscale nu a dat numele sau contul acestui calculator.")
    return {"host": host, "cont": cont, "stare": stare, "https_activ": bool(d.get("CertDomains"))}


def _url(host, port):
    return f"https://{host}" + ("" if port == 443 else f":{port}")


def _pe_serve_deja(host, port):
    """None = liber, 'al-nostru' = deja îndreptat spre portal, altfel textul țintei străine."""
    cod, out, _ = _rula([_tailscale(), "serve", "status", "--json"])
    if cod != 0 or not out.strip():
        return None
    try:
        web = (json.loads(out) or {}).get("Web") or {}
    except ValueError:
        return None
    intrare = web.get(f"{host}:{port}")
    if not intrare:
        return None
    ours = {f"http://127.0.0.1:{PORT_PORTAL}", f"http://localhost:{PORT_PORTAL}",
            f"127.0.0.1:{PORT_PORTAL}", f"localhost:{PORT_PORTAL}"}
    ținte = {str(h.get("Proxy") or "") for h in (intrare.get("Handlers") or {}).values()}
    ținte.discard("")
    if ținte and ținte <= ours:
        return "al-nostru"
    return ", ".join(sorted(ținte)) or "un conținut"


def _mesaj_serve(err):
    t = (err or "").strip()
    jos = t.lower()
    if "nu a răspuns" in jos:
        # `tailscale serve` așteaptă să activezi funcția în consola Tailscale și afișează linkul
        link = re.search(r"https://[^\s'\"<>]+", t)
        return ("Tailscale nu a terminat în timp: de obicei așteaptă să activezi funcția «Serve» în contul tău Tailscale. "
                + (f"Deschide {link.group(0)}, activeaz-o, apoi apasă din nou." if link
                   else "Activeaz-o din consola Tailscale (login.tailscale.com/admin), apoi apasă din nou."))
    if "access denied" in jos or "permission denied" in jos or "operator" in jos:
        return ("Tailscale cere drepturi pentru `serve`. O singură dată, în terminal: "
                "`sudo tailscale set --operator=$USER`. " + t[:300])
    return t[:600] or "tailscale serve a eșuat."


def porneste_distanta(port_https=PORT_HTTPS_IMPLICIT):
    """Publică portalul în rețeaua Tailscale a owner-ului și fixează contul permis."""
    ident = identitate()
    if not ident["https_activ"]:
        raise DistantaEroare(
            "HTTPS nu e activat pe rețeaua ta Tailscale, iar fără el nu pot publica pagina. O singură dată, din consola "
            "Tailscale: deschide https://login.tailscale.com/admin/dns, la «HTTPS Certificates» apasă «Enable HTTPS», "
            "apoi apasă din nou «Pornește accesul la distanță».")
    conflict = _pe_serve_deja(ident["host"], port_https)
    if conflict not in (None, "al-nostru"):
        raise DistantaEroare(
            f"Portul HTTPS {port_https} al acestui calculator e deja folosit de Tailscale pentru {conflict}. "
            "Nu l-am atins. Oprește-l tu sau alege alt port.")
    if conflict is None:
        cod, out, err = _rula([_tailscale(), "serve", "--bg", f"--https={port_https}",
                             f"http://127.0.0.1:{PORT_PORTAL}"], timeout=45)
        if cod != 0:
            raise DistantaEroare(_mesaj_serve(out + "\n" + err if cod == 124 else err))
    cfg = citeste_config()
    cfg.update({"activ": True, "cont": ident["cont"], "host": ident["host"], "port_https": port_https})
    _scrie_config(cfg)
    return stare()


def opreste_distanta():
    """Scoate portalul din Tailscale (doar intrarea noastră) și închide poarta."""
    cfg = citeste_config()
    cfg["activ"] = False
    _scrie_config(cfg)  # poarta se închide întâi: chiar dacă `serve off` eșuează, cererile sunt refuzate
    host, port = cfg.get("host"), int(cfg.get("port_https") or PORT_HTTPS_IMPLICIT)
    eroare = None
    if host and _pe_serve_deja(host, port) == "al-nostru":
        cod, _, err = _rula([_tailscale(), "serve", f"--https={port}", "off"], timeout=30)
        if cod != 0:
            eroare = _mesaj_serve(err)
    st = stare()
    if eroare:
        st["avertisment"] = "Accesul e oprit în aplicație, dar intrarea din Tailscale a rămas: " + eroare
    return st


# ───────────────────────── poarta ─────────────────────────
def _loopback(ip):
    try:
        return ipaddress.ip_address(ip).is_loopback
    except ValueError:
        return False


def _fara_port(host):
    h = (host or "").strip().lower()
    if h.startswith("["):
        return h[1:h.find("]")] if "]" in h else h
    return h.split(":")[0]


def permis(host, client_ip, login, origin=None, cfg=None):
    """Poate această cerere (venită prin `tailscale serve`) să folosească API-ul?"""
    cfg = cfg if cfg is not None else citeste_config()
    if not cfg.get("activ") or not cfg.get("cont") or not cfg.get("host"):
        return False
    if not _loopback(client_ip):
        return False
    if not login or login.strip().lower() != str(cfg["cont"]).strip().lower():
        return False
    nume = _fara_port(host)
    if nume != str(cfg["host"]).lower() and nume not in ("127.0.0.1", "localhost"):
        return False
    if origin is not None and origin.strip().lower() != _url(str(cfg["host"]).lower(), int(cfg.get("port_https") or 443)):
        return False
    return True


# ───────────────────────── portal la boot (systemd, utilizator) ─────────────────────────
def _cale_unitate():
    return os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"),
                        "systemd", "user", NUME_SERVICIU)


def _q(s):
    """Citare pentru systemd: spații, ghilimele, % și $ în căi."""
    return '"' + str(s).replace("\\", "\\\\").replace('"', '\\"').replace("%", "%%").replace("$", "$$") + '"'


def text_unitate():
    script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "canal_server.py")
    radacina = os.path.dirname(os.path.dirname(script))
    mediu = {"CANAL_DATA": core.DATA, "PYTHONDONTWRITEBYTECODE": "1"}
    if os.environ.get("PATH"):  # serviciile de utilizator pornesc cu PATH minimal: agenții n-ar găsi ~/.local/bin, nvm etc.
        mediu["PATH"] = os.environ["PATH"]
    for k in ("AITALK_CONECTARE_AUTO", "CANAL_WEB"):
        if os.environ.get(k):
            mediu[k] = os.environ[k]
    linii = ["[Unit]", "Description=AITalk: portalul agenților",
             "StartLimitIntervalSec=60", "StartLimitBurst=5", "",
             "[Service]", "Type=simple",
             f"ExecStart={_q(sys.executable)} {_q(script)} --port {PORT_PORTAL}",
             f"WorkingDirectory={_q(radacina)}"]
    linii += [f"Environment={_q(f'{k}={v}')}" for k, v in sorted(mediu.items())]
    linii += ["OOMPolicy=continue", "Restart=on-failure", "RestartSec=10", "", "[Install]", "WantedBy=default.target", ""]
    return "\n".join(linii)


def _systemctl(*args):
    return _rula(["systemctl", "--user", *args], timeout=30)


def _utilizator():
    try:
        return getpass.getuser()
    except (KeyError, OSError):
        return os.environ.get("USER") or str(os.getuid())


def boot_activ():
    if not os.path.isfile(_cale_unitate()):
        return False
    cod, out, _ = _systemctl("is-enabled", NUME_SERVICIU)
    return cod == 0 and out.strip() in ("enabled", "enabled-runtime", "alias", "static")


def boot_salvat():
    """Steagul salvat în acces-distanta.json (fără apel `systemctl` — folosit la `?scurt=1` la închidere).
    Dacă lipsește din config (instalare veche), citește o dată din systemd."""
    cfg = citeste_config()
    if "portal_permanent" in cfg:
        return bool(cfg["portal_permanent"])
    return boot_activ()


def linger_activ():
    cod, out, _ = _rula(["loginctl", "show-user", _utilizator(), "-p", "Linger"])
    return cod == 0 and out.strip().endswith("=yes")


def boot(activ):
    """Activează sau dezactivează pornirea portalului la boot. Nu pornește și nu oprește portalul de acum."""
    if activ:
        cale = _cale_unitate()
        os.makedirs(os.path.dirname(cale), exist_ok=True)
        core.scrie_atomic(cale, text_unitate())
        cod, _, err = _systemctl("daemon-reload")
        if cod == 0:
            cod, _, err = _systemctl("enable", NUME_SERVICIU)
        if cod != 0:
            try:
                os.unlink(cale)
            except FileNotFoundError:
                pass
            raise DistantaEroare("systemd (utilizator) a refuzat: " + (err.strip()[:300] or f"cod {cod}"))
    else:
        _systemctl("disable", NUME_SERVICIU)
        try:
            os.unlink(_cale_unitate())
        except FileNotFoundError:
            pass
        _systemctl("daemon-reload")
    cfg = citeste_config()
    cfg["portal_permanent"] = bool(activ)
    _scrie_config(cfg)
    return stare()


# ───────────────────────── stare pentru Setări ─────────────────────────
def permite_terminal(activ):
    """Terminalul din aplicație rulează orice comandă: de la distanță e închis până îl deschide owner-ul."""
    _scrie_config({**citeste_config(), "terminal": bool(activ)})
    return stare()


def stare():
    cfg = citeste_config()
    cod, _, _ = _rula([_tailscale(), "version"], timeout=8)
    activ = bool(cfg.get("activ"))
    port = int(cfg.get("port_https") or PORT_HTTPS_IMPLICIT)
    boot_pornit = boot_activ()
    st = {
        "tailscale": cod == 0,
        "activ": activ,
        "url": _url(cfg["host"], port) if activ and cfg.get("host") else None,
        "cont": cfg.get("cont") if activ else None,
        "portal_permanent": boot_pornit,
        "linger": linger_activ() if boot_pornit else None,
        "comanda_linger": None,
        "terminal": bool(cfg.get("terminal")),
    }
    if boot_pornit and not st["linger"]:
        st["comanda_linger"] = "sudo loginctl enable-linger " + shlex.quote(_utilizator())
    return st
