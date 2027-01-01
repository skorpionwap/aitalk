import React from "react";
import type { CtxMenuItem } from "./context";
import { Icon, SPRITE } from "./ui";

const FOCUSABIL = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const vizibil = (el: HTMLElement) => {
  if (el.closest("[hidden]")) return false;
  const st = getComputedStyle(el);
  return st.display !== "none" && st.visibility !== "hidden";
};
const focusabile = (rad: HTMLElement) => Array.from(rad.querySelectorAll<HTMLElement>(FOCUSABIL)).filter(vizibil);

let seq = 0;

/** Dialogul shell-ului: aria-modal + titlu etichetat, focus pe primul control la deschidere, Tab prins în dialog,
 *  focusul revine la elementul care a deschis dialogul, iar scrim-ul închide doar dacă și apăsarea, și
 *  eliberarea sunt pe el (un clic care începe într-un câmp și se termină afară nu pierde formularul). */
export function DialogShell({ wide, onClose, token, children }: {
  wide?: boolean; onClose: () => void; /** se schimbă când se înlocuiește conținutul dialogului */ token?: unknown;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const apasatPeScrim = React.useRef(false);
  const idEticheta = React.useRef("dlg-t-" + ++seq);
  const opener = React.useRef<HTMLElement | null>(
    typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
  React.useEffect(() => {
    const el = opener.current;
    return () => { if (el && el.isConnected && typeof el.focus === "function") el.focus(); };
  }, []);
  React.useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const titlu = d.querySelector<HTMLElement>("h3,h2");
    if (titlu) { if (!titlu.id) titlu.id = idEticheta.current + "-h"; d.setAttribute("aria-labelledby", titlu.id); }
    if (d.contains(document.activeElement) && document.activeElement !== d) return; // autoFocus deja pus de conținut
    const corp = d.querySelector<HTMLElement>(".dbody");
    const primul = (corp ? focusabile(corp)[0] : undefined) ?? focusabile(d).find((x) => !x.matches(".dfoot *")) ?? focusabile(d)[0];
    (primul ?? d).focus();
  }, [token]);
  const tasta = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !ref.current) return;
    const lista = focusabile(ref.current);
    if (!lista.length) { e.preventDefault(); ref.current.focus(); return; }
    const primul = lista[0], ultimul = lista[lista.length - 1];
    const activ = document.activeElement;
    if (e.shiftKey && (activ === primul || activ === ref.current)) { e.preventDefault(); ultimul.focus(); }
    else if (!e.shiftKey && activ === ultimul) { e.preventDefault(); primul.focus(); }
    else if (!ref.current.contains(activ)) { e.preventDefault(); primul.focus(); }
  };
  return (
    <div className="dlgscrim on"
      onMouseDown={(e) => { apasatPeScrim.current = e.target === e.currentTarget; }}
      onMouseUp={(e) => { if (apasatPeScrim.current && e.target === e.currentTarget) onClose(); apasatPeScrim.current = false; }}>
      <div ref={ref} className={`dlg${wide ? " wide" : ""}`} role="dialog" aria-modal="true" tabIndex={-1} onKeyDown={tasta}>
        {children}
      </div>
    </div>
  );
}

/** Meniul contextual: role=menu/menuitem, navigare cu săgeți (+Home/End), Esc/Tab îl închid, poziția se măsoară
 *  și se limitează la fereastră, focusul revine la elementul de dinainte. */
export function MeniuContextual({ x, y, title, items, onClose }: {
  x: number; y: number; title: string; items: (CtxMenuItem | "---")[]; onClose: () => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [poz, setPoz] = React.useState<{ left: number; top: number } | null>(null);
  const opener = React.useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const marja = 8;
    setPoz({
      left: Math.max(marja, Math.min(x, window.innerWidth - r.width - marja)),
      top: Math.max(marja, Math.min(y, window.innerHeight - r.height - marja)),
    });
  }, [x, y, items.length, title]);
  React.useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const el = opener.current;
    return () => { if (el && el.isConnected && typeof el.focus === "function") el.focus(); };
  }, []);
  const tasta = (e: React.KeyboardEvent) => {
    const it = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const i = it.indexOf(document.activeElement as HTMLElement);
    const mergi = (j: number) => { e.preventDefault(); it[(j + it.length) % it.length]?.focus(); };
    if (e.key === "ArrowDown") mergi(i + 1);
    else if (e.key === "ArrowUp") mergi(i < 0 ? it.length - 1 : i - 1);
    else if (e.key === "Home") mergi(0);
    else if (e.key === "End") mergi(it.length - 1);
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); onClose(); }
  };
  return (
    <div ref={ref} className="ctxmenu on" role="menu" aria-label={title} onKeyDown={tasta}
      style={{ left: poz?.left ?? x, top: poz?.top ?? y, visibility: poz ? "visible" : "hidden" }}
      onClick={(e) => e.stopPropagation()}>
      <div className="ctxhd" role="presentation">{title}</div>
      {items.map((item, i) => item === "---"
        ? <hr key={i} role="separator" />
        : (
          <button key={i} role="menuitem" className={item.danger ? "danger" : ""}
            onClick={() => {
              // focusul se întoarce pe buton înaintea acțiunii: un dialog deschis din meniu îl reține și revine la el
              if (opener.current?.isConnected) opener.current.focus?.();
              onClose(); item.fn?.();
            }}>
            {item.icon && <span>{SPRITE[item.icon] ? <Icon name={item.icon} className="s14" /> : item.icon}</span>}<span style={{ flex: 1 }}>{item.label}</span>
            {item.hint && <span className="kbd">{item.hint}</span>}
          </button>
        ))}
    </div>
  );
}
