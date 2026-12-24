#!/usr/bin/env python3
"""Adaptor ACP pentru un model local din Ollama.

Vorbește ACP (JSON-RPC pe stdio, un obiect pe linie) cu supervizorul canalului și
HTTP cu Ollama de pe calculatorul ăsta. Răspunde în text sau alege o singură
unealtă din canal_unelte_local, pe care o execută programul.
Fiecare prompt e de sine stătător (contextul îl pune supervizorul), deci memoria
conversației nu crește. Modelul se descarcă din memorie la oprirea agentului."""

import json
import os
import re
import signal
import sys
import threading
import urllib.error
import urllib.request

URL = os.environ.get("CANAL_OLLAMA_URL", "http://127.0.0.1:11434")  # schimbat doar de teste
PREFERAT = "gemma4:e4b"
CONTEXT = int(os.environ.get("CANAL_OLLAMA_CONTEXT", "8192"))
SISTEM = (
    "Ești asistentul local al unei echipe de agenți, pe calculatorul owner-ului. Răspunzi în "
    "română, scurt și la obiect. La întrebări generale (comenzi, noțiuni, limbaj, programare) "
    "răspunzi din ce știi. Despre proiect spui doar ce scrie în context, nu inventa. Nu poți "
    "rula comenzi, citi sau modifica fișiere de cod. Folosește o unealtă numai când ultima cerere "
    "o cere, cel mult una. Dacă nu apelezi o unealtă, nu spune că ai notat, creat sau trimis ceva.")

# un model mic mai «confirmă» fapte pe care nu le-a făcut: fără unealtă apelată, nu trec
PRETINDE = re.compile(r"\b(am notat|decizie notată|am pus pe tablou|am creat|am adăugat|am trimis|"
                      r"voi trimite)\b|^\s*[📌📋➡]", re.I)
NIMIC = ("N-am făcut nimic: nu am folosit nicio unealtă. Spune-mi mai direct, de exemplu "
         "«@{h} notează că …» sau «@{h} pune pe tablou: …».")

def apel_scris(text, unelte):
    """Modelul scrie uneori apelul ca text, «nume(cheie="v")». Se ia în seamă doar dacă
    e tot răspunsul și unealta chiar i-a fost oferită."""
    m = re.fullmatch(r"\s*`{0,3}\s*(\w+)\((.*)\)\s*`{0,3}\s*", text, re.S)
    if not m or m[1] not in {u["function"]["name"] for u in unelte}:
        return None
    return {"name": m[1], "arguments": dict(re.findall(r'(\w+)\s*=\s*"((?:[^"\\]|\\.)*)"', m[2]))}


_scriere = threading.Lock()


def _http(cale, date=None, timeout=10):
    cerere = urllib.request.Request(
        URL + cale, None if date is None else json.dumps(date).encode(),
        {"Content-Type": "application/json"})
    # fără proxy din mediu: e un serviciu local
    return urllib.request.build_opener(urllib.request.ProxyHandler({})).open(cerere, timeout=timeout)


def modele(timeout=2):
    """Modelele instalate: [(nume, octeți)], cele mici întâi. Listă goală dacă Ollama nu răspunde."""
    try:
        with _http("/api/tags", timeout=timeout) as r:
            lista = json.load(r).get("models") or []
    except (OSError, ValueError):
        return []
    return sorted(((m["name"], m.get("size") or 0) for m in lista if m.get("name")),
                  key=lambda m: (m[1], m[0]))


def alege_implicit(nume):
    """Modelul implicit: cel preferat dacă e instalat, altfel primul (cel mai mic) care nu e
    evident de embedding (numele conține «embed»). Lista afișată rămâne nefiltrată."""
    if PREFERAT in nume:
        return PREFERAT
    return next((n for n in nume if "embed" not in n.lower()), nume[0] if nume else "")


def descarca(model):
    """Scoate modelul din memorie (keep_alive=0)."""
    try:
        _http("/api/generate", {"model": model, "keep_alive": 0}, timeout=3).close()
        return True
    except OSError:
        return False


class Adaptor:
    def __init__(self):
        self.lista = []
        self.model = ""
        self.anulat = threading.Event()
        self.asteptate = {}  # id cerere către supervizor → (eveniment, răspuns)
        self.nr = 0

    def aproba(self, sesiune, titlu, date):
        """Cere acordul owner-ului prin session/request_permission; fără el, nu."""
        self.nr += 1
        rid = f"ollama-{self.nr}"
        gata, raspuns = self.asteptate[rid] = (threading.Event(), {})
        self.trimite({"jsonrpc": "2.0", "id": rid, "method": "session/request_permission", "params": {
            "sessionId": sesiune,
            "toolCall": {"toolCallId": rid, "title": titlu, "kind": "other", "rawInput": date},
            "options": [{"optionId": "da", "name": "Da", "kind": "allow_once"},
                        {"optionId": "nu", "name": "Nu", "kind": "reject_once"}]}})
        while not gata.wait(0.2):
            if self.anulat.is_set():
                return False
        return ((raspuns.get("result") or {}).get("outcome") or {}).get("optionId") == "da"

    def actioneaza(self, sesiune, canal, apel):
        import canal_core as core
        import canal_unelte_local as unelte
        nume, argumente = apel.get("name") or "", apel.get("arguments") or {}
        self.noutate(sesiune, {"sessionUpdate": "tool_call", "toolCallId": nume, "title": nume,
                               "kind": "other", "status": "in_progress", "rawInput": argumente})
        stare = "completed"
        try:
            c = core.connect(canal["db"])
            try:
                text = unelte.executa(c, canal["sid"], canal["handle"], nume, argumente,
                                      lambda titlu, date: self.aproba(sesiune, titlu, date), canal.get("cerere"))
            finally:
                c.close()
        except core.CanalError as e:
            stare, text = "failed", f"Nu am reușit: {e}"
        self.noutate(sesiune, {"sessionUpdate": "tool_call_update", "toolCallId": nume, "status": stare})
        self.bucata(sesiune, text)

    def optiuni(self):
        return [{"id": "model", "name": "Model", "category": "model", "type": "select",
                 "currentValue": self.model,
                 "options": [{"value": n, "name": f"{n} ({o / 1e9:.1f} GB)"} for n, o in self.lista]}]

    def trimite(self, obiect):
        with _scriere:
            sys.stdout.write(json.dumps(obiect, ensure_ascii=False) + "\n")
            sys.stdout.flush()

    def noutate(self, sesiune, update):
        self.trimite({"jsonrpc": "2.0", "method": "session/update",
                      "params": {"sessionId": sesiune, "update": update}})

    def bucata(self, sesiune, text):
        self.noutate(sesiune, {"sessionUpdate": "agent_message_chunk",
                               "content": {"type": "text", "text": text}})

    def genereaza(self, sesiune, text, canal=None):
        if not self.model:
            raise RuntimeError("Ollama nu răspunde sau nu are niciun model instalat")
        date = {"model": self.model, "stream": True, "think": False,
                "options": {"num_ctx": CONTEXT},
                "messages": [{"role": "system", "content": SISTEM},
                             {"role": "user", "content": text}]}
        if canal and canal.get("conversatie"):
            date["messages"][1:1] = [{"role": t["rol"], "content": t["text"]} for t in canal["conversatie"]]
        if canal:
            import canal_core as core
            import canal_unelte_local as unelte
            core.DATA = canal["data"]
            c = core.connect(canal["db"])
            try:
                date["tools"] = unelte.schemele(c, canal["sid"], canal["handle"], canal["nivel"])
            finally:
                c.close()
        apeluri, spus = [], []
        try:
            raspuns = _http("/api/chat", date, timeout=600)
        except urllib.error.HTTPError as e:
            if e.code != 400:
                raise
            date.pop("think")  # modelele fără „gândire” pot refuza parametrul
            raspuns = _http("/api/chat", date, timeout=600)
        with raspuns:
            for linie in raspuns:
                if self.anulat.is_set():
                    return "cancelled"
                d = json.loads(linie)
                if d.get("error"):
                    raise RuntimeError(d["error"])
                apeluri += [a.get("function") or {} for a in (d.get("message") or {}).get("tool_calls") or []]
                if (d.get("message") or {}).get("content"):
                    if canal:  # se verifică întreg, la final
                        spus.append(d["message"]["content"])
                    else:
                        self.bucata(sesiune, d["message"]["content"])
                if d.get("done"):
                    self.noutate(sesiune, {"sessionUpdate": "usage_update", "size": CONTEXT,
                                           "used": (d.get("prompt_eval_count") or 0)
                                           + (d.get("eval_count") or 0)})
        if canal and not apeluri:
            scris = apel_scris("".join(spus), date["tools"])
            apeluri = [scris] if scris else []
        if apeluri and canal:
            self.actioneaza(sesiune, canal, apeluri[0])
            if len(apeluri) > 1:
                self.bucata(sesiune, "\n(Fac o singură acțiune pe mesaj; cere-mi restul separat.)")
        elif canal and spus:
            text = "".join(spus)
            self.bucata(sesiune, NIMIC.format(h=canal["handle"])
                        if PRETINDE.search(text) and not canal.get("text_liber") else text)
        return "end_turn"

    def prompt(self, rid, p):
        sesiune = p.get("sessionId")
        text = "\n".join(b.get("text") or "" for b in p.get("prompt") or []
                         if b.get("type") == "text").strip()
        canal = next((b["_meta"]["canal"] for b in p.get("prompt") or []
                      if (b.get("_meta") or {}).get("canal")), None)
        try:
            if text == "/elibereaza":
                descarca(self.model)
                self.bucata(sesiune, "[[tac]]")
                oprire = "end_turn"
            else:
                oprire = self.genereaza(sesiune, text, canal)
            self.trimite({"jsonrpc": "2.0", "id": rid, "result": {"stopReason": oprire}})
        except Exception as e:  # noqa: BLE001 — eroarea ajunge la supervizor, nu omoară adaptorul
            self.trimite({"jsonrpc": "2.0", "id": rid,
                          "error": {"code": -32603, "message": f"Ollama: {e}"}})

    def trateaza(self, m):
        metoda, rid, p = m.get("method"), m.get("id"), m.get("params") or {}
        if metoda == "session/cancel":
            self.anulat.set()
            return
        if rid is None:
            return
        if metoda is None:  # răspunsul la o cerere a noastră (aprobare)
            gata, raspuns = self.asteptate.pop(rid, (None, None))
            if gata:
                raspuns.update(m)
                gata.set()
            return
        if metoda == "initialize":
            rezultat = {"protocolVersion": 1, "authMethods": [],
                        "agentInfo": {"name": "ollama", "title": "Ollama (local)", "version": "1"},
                        "agentCapabilities": {}}
        elif metoda == "session/new":
            self.lista = modele()
            nume = [n for n, _ in self.lista]
            self.model = alege_implicit(nume)
            rezultat = {"sessionId": f"ollama-{os.getpid()}", "configOptions": self.optiuni()}
        elif metoda == "session/set_config_option":
            nou = p.get("value")
            if nou not in [n for n, _ in self.lista]:
                self.trimite({"jsonrpc": "2.0", "id": rid,
                              "error": {"code": -32602, "message": f"model neinstalat: {nou}"}})
                return
            if self.model and self.model != nou:
                descarca(self.model)  # cel vechi nu rămâne în memorie
            self.model = nou
            rezultat = {"configOptions": self.optiuni()}
        elif metoda == "session/prompt":
            self.anulat.clear()
            threading.Thread(target=self.prompt, args=(rid, p), daemon=True).start()
            return
        else:
            self.trimite({"jsonrpc": "2.0", "id": rid,
                          "error": {"code": -32601, "message": f"metodă neimplementată: {metoda}"}})
            return
        self.trimite({"jsonrpc": "2.0", "id": rid, "result": rezultat})

    def inchide(self, *_):
        self.anulat.set()
        if self.model:
            descarca(self.model)
        os._exit(0)


def main():
    a = Adaptor()
    signal.signal(signal.SIGTERM, a.inchide)
    for linie in sys.stdin:
        try:
            m = json.loads(linie)
        except ValueError:
            continue
        if isinstance(m, dict):
            a.trateaza(m)
    a.inchide()


if __name__ == "__main__":
    main()
