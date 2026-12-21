/* Panoul lateral «Document rapid», ca în prototip: doar o previzualizare a documentului
   dat clic în chat. Citirea completă, diff-ul și comentariile stau pe pagina Documente. */
import React from "react";
import type { ViewProps } from "../components/context";
import { md, rel } from "../lib/md";
import { Icon, mdClick } from "../components/ui";

export function DocRapid({ ctx, onDeschide }: { ctx: ViewProps; onDeschide: () => void }) {
  const { snap, sid, docName, api } = ctx;
  const meta = snap.docs.find((d) => d.name === docName);
  const plan = snap.plans?.find((p) => p.doc === docName);
  const [text, setText] = React.useState<{ name: string; src: string } | null>(null);
  React.useEffect(() => {
    if (!docName) return;
    let viu = true;
    api.readDoc(sid, docName)
      .then((src) => { if (viu) { setText({ name: docName, src }); ctx.markDocSeen(docName); } })
      .catch(() => { if (viu) setText({ name: docName, src: "Documentul nu a putut fi încărcat." }); });
    return () => { viu = false; };
  }, [api, sid, docName, meta?.mtime]);

  if (!docName) return <p className="doc-rapid-gol">Dă clic pe un document din chat ca să îl previzualizezi aici.</p>;
  const src = text?.name === docName ? text.src : null;
  return (
    <div className="doc-rapid">
      <div className="doc-rapid-cap">
        <b>{docName}</b>
        {plan && <span className={`vb ${plan.status === "aprobat" ? "ok" : "new"}`}>v{plan.version}</span>}
        {meta && <span className="doc-rapid-cand">{rel(meta.mtime)}</span>}
      </div>
      <button className="btn sm pri" onClick={onDeschide}><Icon name="file" className="s14" />Deschide mare în Documente</button>
      {src === null
        ? <p className="doc-rapid-gol">Se încarcă…</p>
        : <div className="doc-rapid-text mdtext" onClick={mdClick(ctx.jumpMsg, ctx.toast)} dangerouslySetInnerHTML={{
          __html: md(docName.endsWith(".md") ? src : "```\n" + src + "\n```", true, true) }} />}
    </div>
  );
}
