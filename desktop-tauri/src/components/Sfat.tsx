import React from "react";
import type { ViewProps } from "./context";
import type { EchipaSalvata } from "../api/types";
import { ButonConfirmat } from "../views/Confirma";
import { Icon } from "./ui";

/** «Cere sfat» despre munca unui agent: consilierul primește sarcina, fișierele modificate și ultimele
 *  comenzi ale lui. Fără consilier ales, îl alegi aici și rămâne ținut minte. */
export function SfatDialog({ ctx, despre }: { ctx: ViewProps; despre: string }) {
  const { snap, sid, api } = ctx;
  const candidati = snap.participants.filter((p) => p.kind === "agent" && p.status !== "eliminat" && p.handle !== despre);
  const ales = candidati.find((p) => p.handle === snap.consilier)?.handle || "";
  const [consilier, setConsilier] = React.useState(ales || candidati[0]?.handle || "");
  const [intrebare, setIntrebare] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const trimite = async () => {
    setBusy(true);
    await ctx.act(async () => {
      await api.cereSfat(sid, despre, intrebare.trim(), consilier);
      ctx.closeDialog();
    }, `Cererea a plecat la ${consilier}.`);
    setBusy(false);
  };
  return (
    <div>
      <h3>Cere sfat despre munca lui {despre}</h3>
      <div className="ddesc">Se atașează singure sarcina, fișierele modificate și ultimele comenzi.</div>
      {!candidati.length ? <div className="ddesc">Mai invită un agent: el poate fi consilierul.</div> : (
        <>
          <label className="camp">Consilier
            <select className="inp" aria-label="Consilier" value={consilier} onChange={(e) => setConsilier(e.target.value)}>
              {candidati.map((p) => <option key={p.handle} value={p.handle}>{p.handle}</option>)}
            </select>
          </label>
          <textarea className="inp" rows={3} aria-label="Întrebarea pentru consilier" placeholder="Ce vrei să-l întrebi (opțional)"
            value={intrebare} onChange={(e) => setIntrebare(e.target.value)} />
        </>
      )}
      <div className="dfoot">
        <button className="btn" onClick={ctx.closeDialog}>Renunță</button>
        <button className="btn pri" disabled={busy || !consilier} onClick={trimite}>Cere sfat</button>
      </div>
    </div>
  );
}

/** «Salvează echipa» și pornirea ei dintr-o apăsare (agenți, modele, roluri), pe folderul proiectului. */
export function EchipaSalvataBara({ ctx }: { ctx: ViewProps }) {
  const { sid, api, snap } = ctx;
  const [echipa, setEchipa] = React.useState<EchipaSalvata | null>(null);
  React.useEffect(() => { setEchipa(null); }, [api, sid]);
  // cine e de reluat se schimbă odată cu stările agenților, deci se recitește atunci
  const stari = snap.agents.map((a) => `${a.handle}:${a.status}`).join(" ");
  React.useEffect(() => {
    let viu = true;
    api.echipaSalvata(sid).then((e) => { if (viu) setEchipa(e); }).catch(() => {});
    return () => { viu = false; };
  }, [api, sid, stari]);
  const salveaza = () => ctx.act(async () => { setEchipa(await api.salveazaEchipa(sid)); }, "Echipa a fost salvată.");
  const porneste = () => ctx.act(async () => {
    const r = await api.pornesteEchipa(sid);
    if (r.esuate.length) throw new Error(r.esuate.map((e) => `${e.handle}: ${e.motiv}`).join(" · "));
    ctx.toast(r.pornite.length ? `Pornesc: ${r.pornite.join(", ")}.` : "Toți agenții din echipă rulează deja.");
  });
  const reia = () => ctx.act(async () => {
    const r = await api.reiaEchipa(sid);
    if (r.esuate.length) throw new Error(r.esuate.map((e) => `${e.handle}: ${e.motiv}`).join(" · "));
    ctx.toast(`Reiau: ${r.pornite.join(", ")}.`);
  });
  const deReluat = echipa?.de_reluat ?? [];
  const lista = echipa?.agenti.map((a) => [a.handle, a.preset, a.model].filter(Boolean).join(" · ")) ?? [];
  return (
    <div className="etichete echipa-salvata">
      {deReluat.length > 0 && (
        <button className="btn sm pri" title={"Repornește cu conversația lor, secretarul primul: " + deReluat.join(", ")} onClick={reia}>
          <Icon name="refresh" className="s14" />Reia echipa ({deReluat.length})</button>
      )}
      {snap.agents.length > 0 && (echipa?.agenti.length
        ? <ButonConfirmat className="btn sm" eticheta="Înlocuiești echipa salvată?" title="Ține minte agenții de acum, cu modelul și rolul fiecăruia"
          onConfirm={salveaza}>Salvează echipa</ButonConfirmat>
        : <button className="btn sm" title="Ține minte agenții de acum, cu modelul și rolul fiecăruia" onClick={salveaza}>Salvează echipa</button>)}
      {lista.length > 0 && (
        <>
          <button className="btn sm pri" title={"Pornește: " + lista.join("; ")} onClick={porneste}>
            <Icon name="play" className="s14" />Pornește echipa salvată</button>
          <span className="note">{echipa?.alt_proiect ? `salvată în ${echipa.alt_proiect}: ` : ""}{lista.join(" — ")}</span>
        </>
      )}
    </div>
  );
}
