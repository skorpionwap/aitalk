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
CONTEXT_IMPLICIT = 16384
CONTEXT_GANDIRE = 32768  # gândirea consumă tokeni: cu ea pornită contextul nu coboară sub atât
CONTEXT = int(os.environ.get("CANAL_OLLAMA_CONTEXT") or CONTEXT_IMPLICIT)
MAX_PASI = 5            # unelte de citire înlănțuite într-un singur mesaj
PLAFON_TOKENI = 48000   # tokeni procesați în total (prompt + răspuns, pe toți pașii) într-un mesaj
SISTEM = (
    "Ești asistentul local al unei echipe de agenți, pe calculatorul owner-ului. Răspunzi în "
    "română, scurt și la obiect. La întrebări generale (comenzi, noțiuni, limbaj, programare) "
    "răspunzi din ce știi. Despre proiect spui doar ce scrie în context, nu inventa. Nu poți "
    "rula comenzi sau modifica fișiere; fișierele proiectului le citești doar cu uneltele de citire "
    "(citeste_fisier, cauta_in_proiect, diff_git), când cererea o cere. În memoria proiectului notezi doar reguli sau decizii durabile cerute explicit, nu rezultate de teste sau progres. Folosește o unealtă numai "
    "când ultima cerere o cere; cele de citire le poți înlănțui, dar cea care scrie e una singură. Dacă nu apelezi o unealtă, nu spune că ai notat, creat sau trimis ceva. "
    "Imagini: poți arăta o imagine existentă din proiect cu ![descriere](cale/relativa.png) (png, jpeg, gif, webp); nu inventa căi.")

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


def context(gandire=False):
    """Fereastra de context cerută: CANAL_OLLAMA_CONTEXT dacă e setat (alegerea owner-ului câștigă),
    altfel 16384, iar cu gândirea pornită cel puțin 32768."""
    if os.environ.get("CANAL_OLLAMA_CONTEXT"):
        return CONTEXT
    return max(CONTEXT, CONTEXT_GANDIRE) if gandire else CONTEXT


def alege_implicit(nume, dorit=None):
    """Modelul implicit: cel setat în CANAL_OLLAMA_MODEL dacă e instalat; altfel cel preferat dacă
    e instalat, altfel primul (cel mai mic) care nu e evident de embedding (numele conține «embed»).
    Lista afișată rămâne nefiltrată."""
    dorit = (os.environ.get("CANAL_OLLAMA_MODEL", "") if dorit is None else dorit).strip()
    for varianta in (dorit, dorit + ":latest") if dorit else ():
        if varianta in nume:
            return varianta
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
        self.gandire = False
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

    def _executa(self, sesiune, canal, nume, argumente, tid):
        """Rulează o unealtă, cu tool_call / tool_call_update în activitate. Întoarce (stare, text)."""
        import canal_core as core
        import canal_unelte_local as unelte
        self.noutate(sesiune, {"sessionUpdate": "tool_call", "toolCallId": tid, "title": nume,
                               "kind": "read" if nume in unelte.CITIRE else "other",
                               "status": "in_progress", "rawInput": argumente})
        stare = "completed"
        try:
            c = core.connect(canal["db"])
            try:
                text = unelte.executa(c, canal["sid"], canal["handle"], nume, argumente,
                                      lambda titlu, date: self.aproba(sesiune, titlu, date),
                                      canal.get("cerere"), nivel=canal.get("nivel") or "tot",
                                      delegabili=canal.get("delegabili"))
            finally:
                c.close()
        except core.CanalError as e:
            stare, text = "failed", f"Nu am reușit: {e}"
        self.noutate(sesiune, {"sessionUpdate": "tool_call_update", "toolCallId": tid, "status": stare})
        return stare, text

    def actioneaza(self, sesiune, canal, apel):
        """Unealta care scrie: trece prin garda și aprobarea existente, iar confirmarea ajunge în chat."""
        nume, argumente = apel.get("name") or "", apel.get("arguments") or {}
        self.bucata(sesiune, self._executa(sesiune, canal, nume, argumente, nume)[1])

    def optiuni(self):
        return [{"id": "model", "name": "Model", "category": "model", "type": "select",
                 "currentValue": self.model,
                 "options": [{"value": n, "name": f"{n} ({o / 1e9:.1f} GB)"} for n, o in self.lista]},
                {"id": "gandire", "name": "Gândire", "category": "thought_level", "type": "select",
                 "currentValue": "pornita" if self.gandire else "oprita",
                 "options": [{"value": "oprita", "name": "Oprită"},
                             {"value": "pornita", "name": "Pornită (mai lent, mai atent)"}]}]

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

    def _pas(self, sesiune, date, canal):
        """Un apel /api/chat. Gândirea merge în activitate (agent_thought_chunk), niciodată în chat.
        Întoarce (texte, apeluri, tokeni) sau None dacă a fost anulat."""
        try:
            raspuns = _http("/api/chat", date, timeout=600)
        except urllib.error.HTTPError as e:
            if e.code != 400 or "think" not in date:
                raise
            date.pop("think")  # modelele fără „gândire” pot refuza parametrul
            raspuns = _http("/api/chat", date, timeout=600)
        apeluri, spus, tokeni = [], [], 0
        with raspuns:
            for linie in raspuns:
                if self.anulat.is_set():
                    return None
                d = json.loads(linie)
                if d.get("error"):
                    raise RuntimeError(d["error"])
                mesaj = d.get("message") or {}
                apeluri += [a.get("function") or {} for a in mesaj.get("tool_calls") or []]
                if mesaj.get("thinking"):
                    self.noutate(sesiune, {"sessionUpdate": "agent_thought_chunk",
                                           "content": {"type": "text", "text": mesaj["thinking"]}})
                if mesaj.get("content"):
                    if canal:  # se verifică întreg, la final
                        spus.append(mesaj["content"])
                    else:
                        self.bucata(sesiune, mesaj["content"])
                if d.get("done"):
                    tokeni = (d.get("prompt_eval_count") or 0) + (d.get("eval_count") or 0)
                    self.noutate(sesiune, {"sessionUpdate": "usage_update",
                                           "size": date["options"]["num_ctx"], "used": tokeni})
        return spus, apeluri, tokeni

    def genereaza(self, sesiune, text, canal=None):
        if not self.model:
            raise RuntimeError("Ollama nu răspunde sau nu are niciun model instalat")
        date = {"model": self.model, "stream": True, "think": bool(self.gandire),
                "options": {"num_ctx": context(self.gandire)},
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
                date["tools"] = unelte.schemele(c, canal["sid"], canal["handle"], canal["nivel"],
                                                canal.get("memorie", True),
                                                delegabili=canal.get("delegabili"))
            finally:
                c.close()
            citire = unelte.CITIRE
        rezultat = self._pas(sesiune, date, canal)
        if rezultat is None:
            return "cancelled"
        spus, apeluri, tokeni = rezultat
        if not canal:
            return "end_turn"
        total, pasi, ultim = tokeni, 0, ""
        while True:
            if not apeluri:
                scris = apel_scris("".join(spus), date["tools"])
                apeluri = [scris] if scris else []
            if not apeluri:
                break
            apel = apeluri[0]
            nume, argumente = apel.get("name") or "", apel.get("arguments") or {}
            if nume not in citire:  # prima unealtă care scrie oprește bucla: garda și aprobarea de până acum
                self.actioneaza(sesiune, canal, apel)
                if len(apeluri) > 1:
                    self.bucata(sesiune, "\n(Fac o singură acțiune pe mesaj; cere-mi restul separat.)")
                return "end_turn"
            if pasi >= MAX_PASI or total >= PLAFON_TOKENI:
                motiv = (f"am făcut deja {MAX_PASI} pași de citire" if pasi >= MAX_PASI
                         else f"am atins plafonul de {PLAFON_TOKENI} de tokeni")
                self.bucata(sesiune, f"M-am oprit: {motiv} într-un singur mesaj. Cere-mi mai precis ce te "
                                     "interesează și continui." + (f"\n\nCe am aflat până acum:\n{ultim}" if ultim else ""))
                return "end_turn"
            pasi += 1
            _, ultim = self._executa(sesiune, canal, nume, argumente, f"{nume}-{pasi}")
            date["messages"] += [
                {"role": "assistant", "content": "".join(spus), "tool_calls": [{"function": {
                    "name": nume, "arguments": argumente}}]},
                {"role": "tool", "tool_name": nume, "content": ultim}]
            rezultat = self._pas(sesiune, date, canal)
            if rezultat is None:
                return "cancelled"
            spus, apeluri, tokeni = rezultat
            total += tokeni
        raspuns = "".join(spus)
        if raspuns.strip():
            self.bucata(sesiune, NIMIC.format(h=canal["handle"])
                        if PRETINDE.search(raspuns) and not canal.get("text_liber") and not pasi else raspuns)
        elif pasi and ultim:  # modelul n-a mai zis nimic după citire: arătăm ce a aflat
            self.bucata(sesiune, ultim)
        return "end_turn"

    def prompt(self, rid, p):
        sesiune = p.get("sessionId")
        blocuri = p.get("prompt") or []
        imagini = sum(1 for b in blocuri if b.get("type") == "image")
        text = "\n".join(b.get("text") or "" for b in blocuri
                         if b.get("type") == "text").strip()
        canal = next((b["_meta"]["canal"] for b in blocuri
                      if (b.get("_meta") or {}).get("canal")), None)
        try:
            if text == "/elibereaza":
                descarca(self.model)
                self.bucata(sesiune, "[[tac]]")
                oprire = "end_turn"
            else:
                if imagini:
                    nota = "[imagine neprimită: modelul local nu citește imagini]"
                    text = f"{text}\n{nota}".strip()
                    self.bucata(sesiune, f"({nota})\n\n")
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
            self.gandire = False
            rezultat = {"sessionId": f"ollama-{os.getpid()}", "configOptions": self.optiuni()}
        elif metoda == "session/set_config_option":
            nou, cheie = p.get("value"), p.get("configId") or "model"
            if cheie == "gandire":
                if nou not in ("oprita", "pornita"):
                    self.trimite({"jsonrpc": "2.0", "id": rid,
                                  "error": {"code": -32602, "message": f"valoare de gândire necunoscută: {nou}"}})
                    return
                self.gandire = nou == "pornita"
            elif cheie != "model" or nou not in [n for n, _ in self.lista]:
                self.trimite({"jsonrpc": "2.0", "id": rid, "error": {
                    "code": -32602, "message": f"model neinstalat: {nou}" if cheie == "model"
                    else f"opțiune necunoscută: {cheie}"}})
                return
            else:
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
