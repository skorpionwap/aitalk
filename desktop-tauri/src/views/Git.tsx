import React from "react";
import type { GitAvertisment, GitCommit, GitFisier, GitPunct, GitRamura, GitStare } from "../api/types";
import { rel } from "../lib/md";
import { Icon } from "../components/ui";
import type { ViewProps } from "../components/context";

/** Zona «Modificări»: ce s-a schimbat în proiect și câteva acțiuni git, fără editor. */

const ETICHETA: Record<GitFisier["stare"], { litera: string; nume: string }> = {
  modificat: { litera: "M", nume: "modificat" }, nou: { litera: "N", nume: "nou" },
  sters: { litera: "Ș", nume: "șters" }, redenumit: { litera: "R", nume: "redenumit" },
  conflict: { litera: "!", nume: "conflict" },
};
const VII = ["liber", "lucreaza", "asteapta-permisiune", "asteapta-raspuns"];

function Diff({ text }: { text: string }) {
  return (
    <pre className="git-diff">
      {text.split("\n").map((l, i) => {
        const k = l.startsWith("+++") || l.startsWith("---") ? "h" : l.startsWith("@@") ? "z"
          : l.startsWith("+") ? "a" : l.startsWith("-") ? "s" : "";
        return <div key={i} className={"gl" + (k ? " " + k : "")}>{l || " "}</div>;
      })}
    </pre>
  );
}

function Confirma({ ctx, titlu, text, buton, pericol, onOk }:
  { ctx: ViewProps; titlu: string; text: React.ReactNode; buton: string; pericol?: boolean; onOk: () => void }) {
  return (
    <div>
      <h3>{titlu}</h3>
      <div className="ddesc">{text}</div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Renunț</button>
        <button className={"btn " + (pericol ? "bad" : "pri")} onClick={() => { ctx.closeDialog(); onOk(); }}>{buton}</button>
      </div>
    </div>
  );
}

function Intreaba({ ctx, titlu, text, eticheta, initial, buton, onOk }:
  { ctx: ViewProps; titlu: string; text: React.ReactNode; eticheta: string; initial?: string; buton: string; onOk: (v: string) => void }) {
  const [v, setV] = React.useState(initial ?? "");
  const trimis = () => { if (!v.trim() && !initial) return; ctx.closeDialog(); onOk(v.trim()); };
  return (
    <div>
      <h3>{titlu}</h3>
      <div className="ddesc">{text}</div>
      <input className="git-camp" autoFocus aria-label={eticheta} placeholder={eticheta} value={v}
        onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") trimis(); }} />
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Renunț</button>
        <button className="btn pri" onClick={trimis}>{buton}</button>
      </div>
    </div>
  );
}

export function GitView({ ctx }: { ctx: ViewProps }) {
  const { api, sid } = ctx;
  const [st, setSt] = React.useState<GitStare | null>(null);
  const [eroare, setEroare] = React.useState("");
  const [fara, setFara] = React.useState<Set<string>>(new Set()); // debifate
  const [vazute, setVazute] = React.useState<Set<string>>(new Set());
  const [deschis, setDeschis] = React.useState<string | null>(null);
  const [diff, setDiff] = React.useState<{ diff: string; taiat: boolean } | null>(null);
  const [mesaj, setMesaj] = React.useState("");
  const [agent, setAgent] = React.useState("");
  const [scriu, setScriu] = React.useState(false);
  const [ocupat, setOcupat] = React.useState(false);
  const rulare = React.useRef(0); // un număr nou oprește bucla veche
  const [punct, setPunct] = React.useState(""); // gol = față de ultimul commit
  const [puncte, setPuncte] = React.useState<GitPunct[]>([]);
  const [ramuri, setRamuri] = React.useState<GitRamura[]>([]);
  const [istoric, setIstoric] = React.useState<GitCommit[]>([]);
  const [genDe, setGenDe] = React.useState(""); // agentul care a scris mesajul curent
  const [aduc, setAduc] = React.useState(false);

  const incarca = React.useCallback(async () => {
    try { setSt(await api.gitStare(sid, punct || null)); setEroare(""); }
    catch (e) {
      if (punct && /punct/.test((e as Error).message)) { setPunct(""); return; } // punctul a dispărut
      setEroare((e as Error).message);
    }
  }, [api, sid, punct]);
  // ce se schimbă rar (branch-uri, puncte, istoric) se citește la deschidere, la focus și după acțiuni
  const incarcaMeta = React.useCallback(async () => {
    try {
      const [r, p, h] = await Promise.all([api.gitRamuri(sid), api.gitPuncte(sid), api.gitIstoric(sid, 15)]);
      setRamuri(r); setPuncte(p); setIstoric(h);
    } catch { /* afișăm ce avem */ }
  }, [api, sid]);
  const totul = React.useCallback(async () => { await Promise.all([incarca(), incarcaMeta()]); ctx.refresh(); }, [incarca, incarcaMeta, ctx]);

  React.useEffect(() => {
    void incarca();
    const t = window.setInterval(() => { if (!document.hidden) void incarca(); }, 4000);
    const f = () => { void incarca(); void incarcaMeta(); };
    window.addEventListener("focus", f);
    return () => { window.clearInterval(t); window.removeEventListener("focus", f); };
  }, [incarca, incarcaMeta]);
  React.useEffect(() => { void incarcaMeta(); }, [incarcaMeta]);

  // fișierele care seamănă a secret încep debifate; restul, bifate
  React.useEffect(() => {
    if (!st?.fisiere) return;
    const noi = st.fisiere.filter((f) => !vazute.has(f.cale));
    if (!noi.length) return;
    setVazute((p) => new Set([...p, ...noi.map((f) => f.cale)]));
    setFara((p) => new Set([...p, ...noi.filter((f) => f.suspect).map((f) => f.cale)]));
  }, [st, vazute]);

  React.useEffect(() => {
    if (!deschis || !st?.fisiere?.some((f) => f.cale === deschis)) { setDiff(null); return; }
    let viu = true;
    api.gitDiff(sid, deschis, punct || null).then((d) => { if (viu) setDiff(d); }).catch((e) => { if (viu) setDiff({ diff: String(e.message), taiat: false }); });
    return () => { viu = false; };
  }, [api, sid, deschis, st, punct]);

  const fisiere = st?.fisiere ?? [];
  const alese = fisiere.filter((f) => !fara.has(f.cale)).map((f) => f.cale);
  const agenti = ctx.snap.agents.filter((a) => VII.includes(a.status));
  React.useEffect(() => {
    if (agent && agenti.some((a) => a.handle === agent)) return;
    const preferat = agenti.find((a) => a.handle === ctx.snap.secretar) || agenti.find((a) => a.preset === "ollama") || agenti[0];
    setAgent(preferat?.handle ?? "");
  }, [agenti, agent, ctx.snap.secretar]);

  const comite = async (ignora = false) => {
    setOcupat(true);
    try {
      const r = await api.gitCommit(sid, alese, mesaj, ignora, genDe || undefined);
      if (!r.ok && r.avertismente?.length) { avertizeaza(r.avertismente); return; }
      ctx.toast(`Comis: ${r.commit ?? ""}`);
      setMesaj(""); setDeschis(null); setGenDe("");
      await totul();
    } catch (e) { ctx.toast((e as Error).message); }
    finally { setOcupat(false); }
  };
  const avertizeaza = (av: GitAvertisment[]) => ctx.openDialog(
    <Confirma ctx={ctx} titlu="⚠ Pare a fi ceva secret" buton="Comit oricum" pericol onOk={() => void comite(true)}
      text={<><p>În fișierele alese pare să fie o cheie, un token sau o parolă:</p>
        <ul>{av.map((a) => <li key={a.cale}><code>{a.cale}</code> — {a.motiv}</li>)}</ul>
        <p>Ce ajunge în commit și apoi pe GitHub rămâne în istoric. Poți debifa fișierele și comite restul.</p></>} />);

  const genereaza = async () => {
    if (!agent || !alese.length) return;
    const eu = ++rulare.current; setScriu(true);
    try {
      const n = await api.gitCereMesaj(sid, agent, alese);
      const termen = Date.now() + 180_000;
      while (rulare.current === eu && Date.now() < termen) {
        await new Promise((r) => setTimeout(r, 2000));
        const r = await api.gitRaspunsMesaj(sid, agent, n);
        if (r.stare === "gata") { setMesaj(r.mesaj); setGenDe(agent); return; }
        if (r.stare === "eroare") { ctx.toast(`«${agent}» n-a putut: ${r.detalii}`); return; }
        if (r.stare === "tacut") { ctx.toast(`«${agent}» n-a răspuns cu un mesaj. Încearcă alt agent.`); return; }
      }
      if (rulare.current === eu) ctx.toast("Nu a venit niciun răspuns la timp.");
    } catch (e) { ctx.toast((e as Error).message); }
    finally { if (rulare.current === eu) setScriu(false); }
  };

  const trimite = () => ctx.openDialog(
    <Confirma ctx={ctx} titlu="Trimit pe GitHub?" buton={`Trimite ${st?.deTrimis?.length ?? 0}`}
      onOk={() => ctx.act(async () => { await api.gitTrimite(sid); await totul(); }, "Trimis.")}
      text={<><p>Se trimit în <code>{st?.upstream}</code>:</p>
        <ul>{(st?.deTrimis ?? []).map((c) => <li key={c}><code>{c}</code></li>)}</ul></>} />);
  const anuleaza = (f: GitFisier) => ctx.openDialog(
    <Confirma ctx={ctx} titlu="Arunc modificările?" buton="Arunc modificările" pericol
      onOk={() => ctx.act(async () => { await api.gitAnuleaza(sid, f.cale); await totul(); }, "Modificările au fost aruncate.")}
      text={<><p><code>{f.cale}</code>{f.cod === "??" ? " e un fișier nou: va fi șters de pe disc." : " revine la ultima versiune comisă."}</p>
        <p><b>Nu se mai poate reface.</b></p></>} />);

  const schimbaRamura = (nume: string) => ctx.openDialog(
    <Confirma ctx={ctx} titlu={`Trec pe ramura «${nume}»?`} buton="Schimbă ramura"
      onOk={() => ctx.act(async () => { await api.gitRamura(sid, nume); setPunct(""); await totul(); }, `Acum ești pe «${nume}».`)}
      text={<><p>Fișierele din folder se schimbă pe loc, iar agenții pornit lucrează în același folder.</p>
        {fisiere.length > 0 && <p><b>Ai {fisiere.length} fișiere schimbate</b>: le duc cu mine dacă nu se ating de ce diferă între ramuri, altfel git refuză.</p>}</>} />);
  const ramuraNoua = () => ctx.openDialog(
    <Intreaba ctx={ctx} titlu="Ramură nouă" eticheta="nume-ramură" buton="Creează și trec pe ea"
      text={<p>Pornește din locul unde ești acum (<code>{st?.ramura}</code>) și <b>schimbă folderul tuturor agenților</b>. Nu pleacă pe GitHub până nu trimiți tu.</p>}
      onOk={(nume) => ctx.act(async () => { await api.gitRamura(sid, nume, true); setPunct(""); await totul(); }, `Ramura «${nume}» e creată.`)} />);
  const marcheaza = () => ctx.openDialog(
    <Intreaba ctx={ctx} titlu="Marchează starea acum" eticheta="de ex. înainte de refactorizare" initial="" buton="Marchează"
      text={<p>Se face o fotografie a folderului (inclusiv fișierele noi, fără cele care seamănă a secret). Nu e commit și nu e ramură, nu pleacă pe GitHub. Apoi poți vedea exact ce s-a schimbat de atunci.</p>}
      onOk={(titlu) => ctx.act(async () => { const p = await api.gitMarcheaza(sid, titlu); await incarcaMeta(); setPunct(p.nume); }, "Starea e marcată.")} />);
  const revino = (f: GitFisier) => ctx.openDialog(
    <Confirma ctx={ctx} titlu="Revin la cum era?" buton="Revino la punct" pericol
      onOk={() => ctx.act(async () => { await api.gitRevino(sid, f.cale, punct); await totul(); }, "Fișierul a revenit.")}
      text={<><p><code>{f.cale}</code>{f.stare === "nou" ? " a apărut după punctul de salvare: va fi șters." : " revine la cum era în punctul de salvare."}</p>
        <p><b>Modificările de după punct se pierd</b> pentru acest fișier.</p></>} />);
  const stergePunct = (p: GitPunct) => ctx.act(async () => { await api.gitStergePunct(sid, p.nume); if (punct === p.nume) setPunct(""); await incarcaMeta(); }, "Punct șters.");
  const aduce = async () => {
    setAduc(true);
    try { await api.gitAduce(sid); await totul(); ctx.toast("Am verificat pe GitHub."); }
    catch (e) { ctx.toast((e as Error).message); }
    finally { setAduc(false); }
  };

  if (eroare && !st) return <div className="git-gol">Nu pot citi starea git: {eroare}</div>;
  if (!st) return <div className="git-gol">Se citește…</div>;
  if (!st.git) return <div className="git-gol">Folderul proiectului (<code>{st.folder}</code>) nu e un depozit git.</div>;

  const toate = fisiere.length > 0 && alese.length === fisiere.length;
  /** ‹ / › în capul diff-ului: fișierul vecin din listă, circular */
  const vecin = (pas: number) => {
    const i = fisiere.findIndex((f) => f.cale === deschis);
    if (i < 0) return;
    setDiff(null);
    setDeschis(fisiere[(i + pas + fisiere.length) % fisiere.length].cale);
  };
  return (
    <section className="git" aria-label="Modificări">
      <header className="git-h">
        <h1 className="vtitle-s"><Icon name="git" className="s14" />Modificări</h1>
        <span className="git-ram"><Icon name="git" className="s14" />
          <select aria-label="Ramura" value={st.ramura} onChange={(e) => {
            if (e.target.value === "\0nou") ramuraNoua(); else if (e.target.value !== st.ramura) schimbaRamura(e.target.value);
          }}>
            {!ramuri.some((r) => r.nume === st.ramura) && <option value={st.ramura}>{st.ramura}</option>}
            {ramuri.map((r) => <option key={r.nume} value={r.nume}>{r.nume}</option>)}
            <option value={"\0nou"}>＋ Ramură nouă…</option>
          </select></span>
        {st.upstream && <span className="git-up">→ {st.upstream}</span>}
        {!!st.inUrma && <span className="git-urma" title="Pe GitHub sunt commituri pe care nu le ai încă">în urma GitHub cu {st.inUrma}</span>}
        <span className="git-n">{fisiere.length ? `${fisiere.length} fișiere schimbate` : punct ? "nimic schimbat de la punct" : "nimic de comis"}</span>
        <span className="grow" />
        <button className="btn" disabled={aduc || !st.upstream} onClick={() => void aduce()}
          title="Întreabă GitHub ce e nou; nu îți schimbă fișierele">{aduc ? "Verific…" : "Verifică pe GitHub"}</button>
        <button className="btn" onClick={() => void totul()} title="Reîmprospătează">Reîmprospătează</button>
        <button className="btn pri" disabled={!st.deTrimis?.length} onClick={trimite}
          title={st.upstream ? "Trimite commiturile pe GitHub, cu confirmare" : "Ramura nu are upstream"}>
          Trimite pe GitHub{st.deTrimis?.length ? ` (${st.deTrimis.length})` : ""}</button>
      </header>
      <div className="git-punct">
        <label>Față de
          <select aria-label="Compară cu" value={punct} onChange={(e) => { setPunct(e.target.value); setDeschis(null); }}>
            <option value="">ultimul commit</option>
            {puncte.map((p) => <option key={p.nume} value={p.nume}>{p.titlu} · {rel(p.data)}</option>)}
          </select></label>
        <button className="btn" onClick={marcheaza}
          title="Fotografie a folderului, înainte de o sarcină mare; nu e commit și nu e ramură">Marchează starea acum</button>
        {punct && <button className="btn ghost" onClick={() => { const p = puncte.find((x) => x.nume === punct); if (p) stergePunct(p); }}>Șterge punctul</button>}
        {punct && <span className="git-n">Vezi doar ce s-a schimbat de la punct. Commitul e oprit aici.</span>}
      </div>
      <div className="git-corp">
        <div className="git-stanga">
          {!punct && fisiere.length > 0 && (
            <label className="git-toate">
              <input type="checkbox" checked={toate}
                onChange={() => setFara(toate ? new Set(fisiere.map((f) => f.cale)) : new Set())} />
              {toate ? "Debifează tot" : "Bifează tot"} · {alese.length} din {fisiere.length} în commit</label>
          )}
          <div className="git-lista">
            {fisiere.map((f) => {
              const parti = f.cale.split("/"), nume = parti.pop()!;
              return (
                <div key={f.cale} className={"git-rand" + (deschis === f.cale ? " sel" : "")}
                  onClick={() => setDeschis(f.cale)}>
                  {!punct && <input type="checkbox" aria-label={`Include ${f.cale}`} checked={!fara.has(f.cale)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => setFara((p) => { const n = new Set(p); if (n.has(f.cale)) n.delete(f.cale); else n.add(f.cale); return n; })} />}
                  <span className={"git-st " + f.stare} title={ETICHETA[f.stare].nume}>{ETICHETA[f.stare].litera}</span>
                  <span className="git-cale" title={f.cale}>
                    {parti.length > 0 && <span className="dir">{parti.join("/")}/</span>}<b>{nume}</b></span>
                  {f.suspect && <span className="git-av" title="Numele seamănă a secret">⚠</span>}
                  {f.scrisDe && <span className="git-scr" title={`Ultimul agent care l-a editat: ${f.scrisDe}${f.scrisLa ? ", " + rel(f.scrisLa) : ""}`}>✎ {f.scrisDe}</span>}
                  {f.rezervatDe && <span className="git-rez" title="Fișier rezervat">{f.rezervatDe}</span>}
                  {f.adaugate != null && <span className="git-pm"><i className="p">+{f.adaugate}</i> <i className="m">−{f.sterse}</i></span>}
                  {punct
                    ? <button className="btn sm" title="Readu fișierul la cum era în punctul de salvare" aria-label={`Revino la punct pentru ${f.cale}`}
                        onClick={(e) => { e.stopPropagation(); revino(f); }}>Revino</button>
                    : <button className="git-x" title="Aruncă modificările" aria-label={`Aruncă modificările din ${f.cale}`}
                        onClick={(e) => { e.stopPropagation(); anuleaza(f); }}><Icon name="trash" className="s14" /></button>}
                </div>
              );
            })}
            {!fisiere.length && <div className="git-gol">{punct ? "Nimic nou de la punct." : "Totul e comis."}</div>}
          </div>
          <details className="git-istoric">
            <summary>Istoric ({istoric.length})</summary>
            {istoric.map((c) => (
              <div key={c.sha} className="git-ist">
                <code>{c.sha}</code><span className="git-ist-s" title={c.subiect}>{c.subiect}</span>
                {c.agent && <span className="git-scr" title="Agentul care a scris mesajul">✎ {c.agent}</span>}
                <span className="git-n" title={c.plecat === false ? "Încă nu e pe GitHub" : c.plecat ? "E pe GitHub" : ""}>
                  {c.plecat === false ? "local · " : ""}{rel(c.data)}</span>
              </div>
            ))}
            {!istoric.length && <div className="git-gol">Niciun commit încă.</div>}
          </details>
          {!punct && <div className="git-commit">
            <textarea rows={4} placeholder={st.ultimele?.[0] ? `Mesaj de commit, ca ultimele: ${st.ultimele[0]}` : "Mesaj de commit"}
              value={mesaj} onChange={(e) => setMesaj(e.target.value)} aria-label="Mesaj de commit" />
            <div className="git-scrie">
              <span>Scrie mesajul cu</span>
              <select value={agent} onChange={(e) => setAgent(e.target.value)} disabled={scriu || !agenti.length}
                aria-label="Agentul care scrie mesajul">
                {!agenti.length && <option value="">niciun agent pornit</option>}
                {agenti.map((a) => <option key={a.handle} value={a.handle}>{a.handle}{a.model ? ` · ${a.model}` : ""}</option>)}
              </select>
              {scriu
                ? <button className="btn" onClick={() => { rulare.current++; setScriu(false); }}>Renunț</button>
                : <button className="btn" disabled={!agent || !alese.length} onClick={() => void genereaza()}
                    title="Agentul primește lista și diff-ul fișierelor bifate, într-un mesaj privat">Generează</button>}
              {scriu && <span className="git-asteapta">se scrie…</span>}
            </div>
            <button className="btn pri git-ok" disabled={ocupat || !alese.length || !mesaj.trim()} onClick={() => void comite()}>
              Commit ({alese.length} {alese.length === 1 ? "fișier" : "fișiere"})</button>
          </div>}
        </div>
        <div className="git-dreapta">
          {deschis && diff
            ? <><div className="git-dh">
                <span className="git-dh-cale">{deschis}{diff.taiat && " (tăiat)"}</span>
                <button className="btn sm" aria-label="Fișierul anterior" title="Fișierul anterior"
                  disabled={fisiere.length < 2} onClick={() => vecin(-1)}>‹</button>
                <span className="git-n">{fisiere.findIndex((f) => f.cale === deschis) + 1}/{fisiere.length}</span>
                <button className="btn sm" aria-label="Fișierul următor" title="Fișierul următor"
                  disabled={fisiere.length < 2} onClick={() => vecin(1)}>fișier ›</button>
                <button className="btn sm" title={diff.taiat ? "Copiază partea afișată (diff-ul e tăiat)" : "Copiază diff-ul"}
                  onClick={() => navigator.clipboard.writeText(diff.diff)
                    .then(() => ctx.toast("Diff copiat."))
                    .catch(() => ctx.toast("Nu pot copia automat."))}>
                  <Icon name="copy" className="s14" />Copiază diff</button>
              </div><Diff text={diff.diff} /></>
            : <div className="git-gol">Alege un fișier ca să vezi ce s-a schimbat.</div>}
        </div>
      </div>
    </section>
  );
}
