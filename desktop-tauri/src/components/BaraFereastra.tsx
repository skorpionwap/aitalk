import React from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

/* Fereastra nu mai are bara și meniul sistemului: butoanele ei și meniul aplicației stau aici.
 * În browser (inclusiv de la distanță) nu apare nimic din ele. */

const SEMNE = {
  min: "M6 12h12",
  max: "M7 7h10v10H7z",
  x: "M7 7l10 10M17 7L7 17",
} as const;

/** Minimizează · maximizează · închide, fixe în colț ca să existe și pe ecranele fără bară. */
export function ButoaneFereastra() {
  const nativ = isTauri();
  React.useEffect(() => {
    if (!nativ) return;
    document.body.classList.add("tauri");
    return () => document.body.classList.remove("tauri");
  }, [nativ]);
  if (!nativ) return null;
  const b = (nume: string, semn: keyof typeof SEMNE, fn: () => Promise<void>) => (
    <button type="button" className={"winbtn " + semn} title={nume} aria-label={nume}
      onClick={() => { fn().catch(() => {}); }}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={SEMNE[semn]} /></svg>
    </button>
  );
  return (
    <div className="winctl" role="group" aria-label="Fereastra">
      {b("Minimizează", "min", () => getCurrentWindow().minimize())}
      {b("Maximizează", "max", () => getCurrentWindow().toggleMaximize())}
      {b("Închide fereastra", "x", () => getCurrentWindow().close())}
    </div>
  );
}

/** Meniul de la siglă: ce era în meniul «Canal» și «Editare» (ecranele au meniul din stânga și Alt+1…8). */
export function MeniuAplicatie({ toast }: { toast: (m: string) => void }) {
  const [deschis, setDeschis] = React.useState(false);
  const radacina = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    if (!deschis) return;
    const inchide = (e: MouseEvent) => { if (!radacina.current?.contains(e.target as Node)) setDeschis(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setDeschis(false); } };
    document.addEventListener("mousedown", inchide);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", inchide); document.removeEventListener("keydown", esc, true); };
  }, [deschis]);

  const item = (nume: string, fn: () => void, scurtatura?: string) => (
    <button type="button" role="menuitem" onClick={() => { setDeschis(false); fn(); }}>
      {nume}{scurtatura && <small>{scurtatura}</small>}
    </button>
  );
  const editare = (comanda: string) => () => { document.execCommand(comanda); };

  return (
    // mousedown nu mută cursorul: «Copiază», «Lipește» lucrează pe câmpul în care scriai
    <span className="overflow-wrap meniu-app" ref={radacina} onMouseDown={(e) => e.preventDefault()}>
      <button type="button" className="ibtn sigla" aria-haspopup="menu" aria-expanded={deschis}
        title="Meniul AITalk" aria-label="Meniul AITalk" onClick={() => setDeschis(!deschis)}>
        <span className="mark">◈</span>
      </button>
      {deschis && (
        <div className="ctxmenu on" role="menu">
          {item("Repornește nucleul", () => { invoke("core_restart").catch((e) => toast(String(e))); })}
          <hr />
          {item("Anulează", editare("undo"), "Ctrl Z")}
          {item("Refă", editare("redo"), "Ctrl ⇧ Z")}
          {item("Taie", editare("cut"), "Ctrl X")}
          {item("Copiază", editare("copy"), "Ctrl C")}
          {item("Lipește", () => { invoke("paste").catch((e) => toast(String(e))); }, "Ctrl V")}
          {item("Selectează tot", editare("selectAll"), "Ctrl A")}
          <hr />
          {item("Ieși", () => { invoke("quit").catch((e) => toast(String(e))); })}
        </div>
      )}
    </span>
  );
}
