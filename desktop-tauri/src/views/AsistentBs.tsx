import React from "react";
import type { ViewProps } from "../components/context";
import { Icon } from "../components/ui";

const VII = ["liber", "lucreaza", "asteapta-permisiune", "asteapta-raspuns"];

/** Asistentul din dezbatere: harta ideilor după sens și un proiect de decizie, de la un agent la alegere.
 *  Răspunsul nu intră ca idee în dezbatere: harta se citește aici, proiectul de decizie ajunge în formular. */
export function AsistentBs({ ctx, bid, onDecizie }:
  { ctx: ViewProps; bid: number; onDecizie: (text: string) => void }) {
  const { api, sid } = ctx;
  const agenti = ctx.snap.agents.filter((a) => VII.includes(a.status));
  const [agent, setAgent] = React.useState("");
  const [ce, setCe] = React.useState<"harta" | "decizie" | null>(null);
  const [harta, setHarta] = React.useState<{ text: string; necunoscute: number[] } | null>(null);
  const [minoritate, setMinoritate] = React.useState("");
  const rulare = React.useRef(0); // un număr nou oprește bucla veche

  React.useEffect(() => {
    if (agent && agenti.some((a) => a.handle === agent)) return;
    const preferat = agenti.find((a) => a.handle === ctx.snap.secretar) || agenti.find((a) => a.preset === "ollama") || agenti[0];
    setAgent(preferat?.handle ?? "");
  }, [agenti, agent, ctx.snap.secretar]);

  const cere = async (tip: "harta" | "decizie") => {
    if (!agent) return;
    const eu = ++rulare.current; setCe(tip);
    try {
      const n = await api.brainstormAsistentCere(sid, bid, agent, tip);
      const termen = Date.now() + 180_000;
      while (rulare.current === eu && Date.now() < termen) {
        await new Promise((r) => setTimeout(r, 2000));
        const r = await api.brainstormAsistentRaspuns(sid, bid, agent, n, tip);
        if (r.stare === "asteapta") continue;
        if (r.stare !== "gata" && r.stare !== "eroare") { ctx.toast(`«${agent}» n-a răspuns. Încearcă alt agent.`); return; }
        if (r.stare === "eroare") { ctx.toast(`«${agent}» n-a putut: ${r.detalii}`); return; }
        if (r.stare !== "gata") return;
        const avert = r.necunoscute.length ? ` ⚠ citează idei care nu există: ${r.necunoscute.map((x) => "#" + x).join(", ")}` : "";
        if (tip === "harta") setHarta({ text: r.text ?? "", necunoscute: r.necunoscute });
        else {
          onDecizie(`${r.decizie ?? ""}${r.motiv ? `\n\nMotiv: ${r.motiv}` : ""}`);
          setMinoritate(r.minoritate ?? "");
          ctx.toast("Proiectul de decizie e în formular: citește-l și corectează-l." + avert);
        }
        return;
      }
      if (rulare.current === eu) ctx.toast("Nu a venit niciun răspuns la timp.");
    } catch (e) { ctx.toast((e as Error).message); }
    finally { if (rulare.current === eu) setCe(null); }
  };

  return (
    <details className="panel" open>
      <summary>
        <span className="lbl"><Icon name="bot" className="s14" />Asistent de dezbatere</span>
        <span className="cnt">harta după sens · proiect de decizie</span>
        <Icon name="chd" className="s14 chev" />
      </summary>
      <div className="pbody">
        <div className="row">
          <select value={agent} onChange={(e) => setAgent(e.target.value)} disabled={!!ce || !agenti.length}
            aria-label="Agentul asistent">
            {!agenti.length && <option value="">niciun agent pornit</option>}
            {agenti.map((a) => <option key={a.handle} value={a.handle}>{a.handle}{a.model ? ` · ${a.model}` : ""}</option>)}
          </select>
          <button className="btn" disabled={!agent || !!ce} onClick={() => void cere("harta")}
            title="Grupează propunerile după sens, nu după cuvinte comune">Harta ideilor</button>
          <button className="btn" disabled={!agent || !!ce} onClick={() => void cere("decizie")}
            title="Scrie un proiect de decizie în formularul de mai jos; decizi tot tu">Schițează decizia</button>
          {ce && <><span className="cnt">se scrie…</span>
            <button className="btn ghost sm" onClick={() => { rulare.current++; setCe(null); }}>Renunț</button></>}
        </div>
        <p className="bs-asist-nota">Doar o schiță: poate lega greșit ideile. Verifică numerele citate înainte să te sprijini pe ea.</p>
        {harta && (
          <div className="bs-harta">
            <pre>{harta.text}</pre>
            {harta.necunoscute.length > 0 && <div className="bs-harta-av">
              ⚠ Citează idei care nu există: {harta.necunoscute.map((x) => "#" + x).join(", ")}</div>}
            <button className="btn ghost sm" onClick={() => setHarta(null)}>Ascunde harta</button>
          </div>
        )}
        {minoritate && (
          <div className="bs-harta">
            <b>Dezacord rămas (după asistent):</b> {minoritate}
            <div><button className="btn ghost sm" onClick={() => setMinoritate("")}>Ascunde</button></div>
          </div>
        )}
      </div>
    </details>
  );
}
