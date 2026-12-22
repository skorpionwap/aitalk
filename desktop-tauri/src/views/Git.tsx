import React from "react";
import type { GitAvertisment, GitFisier, GitStare } from "../api/types";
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
  const anulat = React.useRef(false);

  const incarca = React.useCallback(async () => {
    try { setSt(await api.gitStare(sid)); setEroare(""); }
    catch (e) { setEroare((e as Error).message); }
  }, [api, sid]);

  React.useEffect(() => {
    void incarca();
    const t = window.setInterval(() => { if (!document.hidden) void incarca(); }, 4000);
    const f = () => void incarca();
    window.addEventListener("focus", f);
    return () => { window.clearInterval(t); window.removeEventListener("focus", f); };
  }, [incarca]);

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
    api.gitDiff(sid, deschis).then((d) => { if (viu) setDiff(d); }).catch((e) => { if (viu) setDiff({ diff: String(e.message), taiat: false }); });
    return () => { viu = false; };
  }, [api, sid, deschis, st]);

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
      const r = await api.gitCommit(sid, alese, mesaj, ignora);
      if (!r.ok && r.avertismente?.length) { avertizeaza(r.avertismente); return; }
      ctx.toast(`Comis: ${r.commit ?? ""}`);
      setMesaj(""); setDeschis(null);
      await incarca(); ctx.refresh();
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
    anulat.current = false; setScriu(true);
    try {
      const n = await api.gitCereMesaj(sid, agent, alese);
      const termen = Date.now() + 180_000;
      while (!anulat.current && Date.now() < termen) {
        await new Promise((r) => setTimeout(r, 2000));
        const r = await api.gitRaspunsMesaj(sid, agent, n);
        if (r.stare === "gata") { setMesaj(r.mesaj); return; }
        if (r.stare === "eroare") { ctx.toast(`«${agent}» n-a putut: ${r.detalii}`); return; }
        if (r.stare === "tacut") { ctx.toast(`«${agent}» n-a răspuns cu un mesaj. Încearcă alt agent.`); return; }
      }
      if (!anulat.current) ctx.toast("Nu a venit niciun răspuns la timp.");
    } catch (e) { ctx.toast((e as Error).message); }
    finally { setScriu(false); }
  };

  const trimite = () => ctx.openDialog(
    <Confirma ctx={ctx} titlu="Trimit pe GitHub?" buton={`Trimite ${st?.deTrimis?.length ?? 0}`}
      onOk={() => ctx.act(async () => { await api.gitTrimite(sid); await incarca(); }, "Trimis.")}
      text={<><p>Se trimit în <code>{st?.upstream}</code>:</p>
        <ul>{(st?.deTrimis ?? []).map((c) => <li key={c}><code>{c}</code></li>)}</ul></>} />);
  const anuleaza = (f: GitFisier) => ctx.openDialog(
    <Confirma ctx={ctx} titlu="Arunc modificările?" buton="Arunc modificările" pericol
      onOk={() => ctx.act(async () => { await api.gitAnuleaza(sid, f.cale); await incarca(); }, "Modificările au fost aruncate.")}
      text={<><p><code>{f.cale}</code>{f.cod === "??" ? " e un fișier nou: va fi șters de pe disc." : " revine la ultima versiune comisă."}</p>
        <p><b>Nu se mai poate reface.</b></p></>} />);

  if (eroare && !st) return <div className="git-gol">Nu pot citi starea git: {eroare}</div>;
  if (!st) return <div className="git-gol">Se citește…</div>;
  if (!st.git) return <div className="git-gol">Folderul proiectului (<code>{st.folder}</code>) nu e un depozit git.</div>;

  const toate = fisiere.length > 0 && alese.length === fisiere.length;
  return (
    <section className="git" aria-label="Modificări">
      <header className="git-h">
        <span className="git-ram"><Icon name="git" className="s14" /> {st.ramura}</span>
        {st.upstream && <span className="git-up">→ {st.upstream}</span>}
        <span className="git-n">{fisiere.length ? `${fisiere.length} fișiere schimbate` : "nimic de comis"}</span>
        <span className="grow" />
        <button className="btn" onClick={() => void incarca()} title="Reîmprospătează">Reîmprospătează</button>
        <button className="btn pri" disabled={!st.deTrimis?.length} onClick={trimite}
          title={st.upstream ? "Trimite commiturile pe GitHub, cu confirmare" : "Ramura nu are upstream"}>
          Trimite pe GitHub{st.deTrimis?.length ? ` (${st.deTrimis.length})` : ""}</button>
      </header>
      <div className="git-corp">
        <div className="git-stanga">
          {fisiere.length > 0 && (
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
                  <input type="checkbox" aria-label={`Include ${f.cale}`} checked={!fara.has(f.cale)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => setFara((p) => { const n = new Set(p); if (n.has(f.cale)) n.delete(f.cale); else n.add(f.cale); return n; })} />
                  <span className={"git-st " + f.stare} title={ETICHETA[f.stare].nume}>{ETICHETA[f.stare].litera}</span>
                  <span className="git-cale" title={f.cale}>
                    {parti.length > 0 && <span className="dir">{parti.join("/")}/</span>}<b>{nume}</b></span>
                  {f.suspect && <span className="git-av" title="Numele seamănă a secret">⚠</span>}
                  {f.rezervatDe && <span className="git-rez" title="Fișier rezervat">{f.rezervatDe}</span>}
                  {f.adaugate != null && <span className="git-pm"><i className="p">+{f.adaugate}</i> <i className="m">−{f.sterse}</i></span>}
                  <button className="git-x" title="Aruncă modificările" aria-label={`Aruncă modificările din ${f.cale}`}
                    onClick={(e) => { e.stopPropagation(); anuleaza(f); }}><Icon name="trash" className="s14" /></button>
                </div>
              );
            })}
            {!fisiere.length && <div className="git-gol">Totul e comis.</div>}
          </div>
          <div className="git-commit">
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
                ? <button className="btn" onClick={() => { anulat.current = true; setScriu(false); }}>Renunț</button>
                : <button className="btn" disabled={!agent || !alese.length} onClick={() => void genereaza()}
                    title="Agentul primește lista și diff-ul fișierelor bifate, într-un mesaj privat">Generează</button>}
              {scriu && <span className="git-asteapta">se scrie…</span>}
            </div>
            <button className="btn pri git-ok" disabled={ocupat || !alese.length || !mesaj.trim()} onClick={() => void comite()}>
              Commit ({alese.length} {alese.length === 1 ? "fișier" : "fișiere"})</button>
          </div>
        </div>
        <div className="git-dreapta">
          {deschis && diff
            ? <><div className="git-dh">{deschis}{diff.taiat && " (tăiat)"}</div><Diff text={diff.diff} /></>
            : <div className="git-gol">Alege un fișier ca să vezi ce s-a schimbat.</div>}
        </div>
      </div>
    </section>
  );
}
