import React from "react";
import { createPortal } from "react-dom";
import type { Message, Snapshot } from "../api/types";
import { Icon, isOperationalNoise, isOwner } from "./ui";

/* Comentariu pe o selecție din chat: selectezi o parte dintr-un singur mesaj, apare o bară
   «Comentează», apoi un câmp mic; «Trimite» postează în chat un mesaj către autorul mesajului,
   cu fragmentul citat. Randat printr-un portal în <body> (`.log`/`.workbody` taie position:fixed).

   Decizii:
   - selecția care traversează mai multe mesaje, sau atinge antetul/butoanele, NU are bară;
   - mesajele de prezență/sistem (isOperationalNoise) nu au bară; mesajele proprii DA;
   - selecție în bloc de cod (ambele capete în același <pre>) → citatul e un bloc ``` neprefixat;
   - altfel citatul e blockquote markdown (`> ` pe fiecare linie, fără linii goale). */

export const MAX_CITAT = 400;
const ZWSP = "\u200b";

export interface SelectieChat {
  n: number;
  /** textul fragmentului (fără butoane, cu \n între blocuri) */
  text: string;
  cod: boolean;
  range: Range;
}

/** Text curat al unui Range: fără butoanele din <pre> (📋) și fără eticheta de limbaj, cu rând nou între blocuri. */
export function textDinRange(range: Range): string {
  const frag = range.cloneContents();
  frag.querySelectorAll("button, pre > span, span[style*=\"position:absolute\"]").forEach((el) => el.remove());
  frag.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  frag.querySelectorAll("p,li,blockquote,h1,h2,h3,h4,h5,h6,pre,tr,div").forEach((el) => el.append("\n"));
  return (frag.textContent || "").replace(/\r\n?/g, "\n");
}

const elDe = (nod: Node | null): Element | null => (nod instanceof Element ? nod : nod?.parentElement ?? null);

/** Selecția curentă → mesajul și fragmentul ei, sau null dacă nu e strict în corpul unui singur mesaj. */
export function selectieInMesaj(sel: Selection | null, log: HTMLElement | null, msgs: Message[]): SelectieChat | null {
  if (!sel || sel.isCollapsed || !sel.rangeCount || !log) return null;
  const range = sel.getRangeAt(0);
  const a = elDe(range.startContainer), b = elDe(range.endContainer);
  if (!a || !b) return null;
  const corpA = a.closest(".m-b"), corpB = b.closest(".m-b");
  if (!corpA || corpA !== corpB || !log.contains(corpA)) return null;
  if (a.closest("button, a, input, textarea") || b.closest("button, a, input, textarea")) return null;
  const art = corpA.closest("article.msg");
  const n = Number(art?.id.replace(/^m/, ""));
  if (!art || !Number.isFinite(n)) return null;
  const m = msgs.find((x) => x.n === n);
  if (!m || isOperationalNoise(m)) return null;
  const preA = a.closest("pre"), preB = b.closest("pre");
  const cod = !!preA && preA === preB;
  const text = textDinRange(range);
  if (!text.trim()) return null;
  return { n, text, cod, range: range.cloneRange() };
}

/** Taie la ~MAX_CITAT caractere cu «…». */
export const taie = (t: string, max = MAX_CITAT): string => (t.length > max ? t.slice(0, max).trimEnd() + "…" : t);

/** Scapă o linie de text ca să nu devină structură markdown în interiorul unui citat. */
export function scapaLinie(l: string): string {
  return l
    .replace(/`/g, "\\`")
    .replace(/@/g, "@" + ZWSP) // un @handle citat nu trebuie să trezească agenți
    .replace(/^(\s*)([#>\-+*~|]|\d+(?=[.)]\s))/, "$1\\$2");
}

/** Blocul citat: `> ` pe fiecare linie (fără linii goale) sau, pentru cod, un bloc ```. */
export function construiesteCitat(text: string, cod: boolean): string {
  const brut = text.replace(/\r\n?/g, "\n");
  if (cod) {
    const linii = brut.split("\n").map((l) => l.replace(/\s+$/, ""));
    while (linii.length && !linii[0]) linii.shift();
    while (linii.length && !linii[linii.length - 1]) linii.pop();
    const corp = taie(linii.join("\n"));
    const maxRun = Math.max(0, ...(corp.match(/`+/g) ?? []).map((r) => r.length));
    const gard = "`".repeat(Math.max(3, maxRun + 1));
    return `${gard}\n${corp}\n${gard}`;
  }
  const linii = brut.split("\n").map((l) => l.trim()).filter(Boolean);
  return taie(linii.join("\n")).split("\n").map((l) => "> " + scapaLinie(l)).join("\n");
}

/** Mesajul complet: mențiune către autor, citat, comentariu. */
export function construiesteMesaj(autor: string, aOwner: boolean, n: number, text: string, cod: boolean, comentariu: string): string {
  const cap = aOwner ? `Despre #${n}:` : `@${autor}, despre #${n}:`;
  return `${cap}\n\n${construiesteCitat(text, cod)}\n\n${comentariu.trim()}`;
}

interface Poz { x: number; y: number; sub: boolean; ascuns: boolean }

function pozitie(range: Range, log: HTMLElement | null): Poz {
  const r = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect()
    : { top: 0, bottom: 0, left: 0, width: 0, height: 0 };
  const lr = log?.getBoundingClientRect();
  const ascuns = !!lr && lr.height > 0 && (r.bottom < lr.top || r.top > lr.bottom);
  const vw = window.innerWidth || 1024;
  const x = Math.min(Math.max(r.left + r.width / 2, 110), Math.max(110, vw - 110));
  const sub = r.top < 52; // prea sus: bara trece sub selecție
  return { x, y: sub ? r.bottom + 8 : r.top - 8, sub, ascuns };
}

interface Props {
  snap: Snapshot; msgs: Message[]; sid: string; from: string;
  log: React.RefObject<HTMLDivElement | null>;
  api: { postMessage: (s: string, text: string, type: string, to: string, replyTo?: number, from?: string, key?: string) => Promise<void> };
  toast: (m: string) => void; refresh: () => void;
}

const NUME_HL = "aitalk-comentariu";

export function ComentariuSelectie({ snap, msgs, sid, from, log, api, toast, refresh }: Props) {
  const [sel, setSel] = React.useState<SelectieChat | null>(null);
  const [mod, setMod] = React.useState<"bara" | "camp">("bara");
  const [poz, setPoz] = React.useState<Poz | null>(null);
  const [comentariu, setComentariu] = React.useState("");
  const [trimite, setTrimite] = React.useState(false);
  const selRef = React.useRef(sel); selRef.current = sel;
  const modRef = React.useRef(mod); modRef.current = mod;
  const msgsRef = React.useRef(msgs); msgsRef.current = msgs;
  const cheie = React.useRef("");
  const taRef = React.useRef<HTMLTextAreaElement>(null);
  const radRef = React.useRef<HTMLDivElement>(null);
  const focusAnterior = React.useRef<HTMLElement | null>(null);

  const inchide = React.useCallback((restaureazaFocus = false) => {
    const prev = focusAnterior.current;
    focusAnterior.current = null;
    setSel(null); setPoz(null); setMod("bara"); setComentariu("");
    if (restaureazaFocus && prev && prev.isConnected) prev.focus();
  }, []);

  // detectarea selecției: la sfârșitul selectării (mouse/tastatură) și la golire
  React.useEffect(() => {
    const evalueaza = () => {
      if (modRef.current === "camp") return; // în timpul comentariului selecția se păstrează din Range
      const s = selectieInMesaj(window.getSelection(), log.current, msgsRef.current);
      setSel(s);
      setPoz(s ? pozitie(s.range, log.current) : null);
    };
    const laSelectionChange = () => {
      if (modRef.current === "camp") return;
      const s = window.getSelection();
      if (!s || s.isCollapsed) { setSel(null); setPoz(null); }
    };
    const laMouseUp = (e: MouseEvent) => {
      if (radRef.current?.contains(e.target as Node)) return;
      window.setTimeout(evalueaza, 0);
    };
    const laKeyUp = (e: KeyboardEvent) => {
      if (e.shiftKey || e.key === "Shift" || (e.ctrlKey && e.key.toLowerCase() === "a")) evalueaza();
    };
    const laMouseDown = (e: MouseEvent) => {
      if (radRef.current?.contains(e.target as Node)) return;
      if (modRef.current === "camp") inchide(); else if (selRef.current) { setSel(null); setPoz(null); }
    };
    // telefon: selecția cu atingere lungă se termină la touchend, iar mânerele ei se mută încă puțin după
    let touchTimer: number | null = null;
    const laTouchEnd = (e: Event) => {
      if (radRef.current?.contains(e.target as Node)) return;
      if (touchTimer !== null) window.clearTimeout(touchTimer);
      touchTimer = window.setTimeout(() => { touchTimer = null; evalueaza(); }, 250);
    };
    document.addEventListener("touchend", laTouchEnd);
    document.addEventListener("mouseup", laMouseUp);
    document.addEventListener("keyup", laKeyUp);
    document.addEventListener("mousedown", laMouseDown);
    document.addEventListener("selectionchange", laSelectionChange);
    return () => {
      if (touchTimer !== null) window.clearTimeout(touchTimer);
      document.removeEventListener("touchend", laTouchEnd);
      document.removeEventListener("mouseup", laMouseUp);
      document.removeEventListener("keyup", laKeyUp);
      document.removeEventListener("mousedown", laMouseDown);
      document.removeEventListener("selectionchange", laSelectionChange);
    };
  }, [log, inchide]);

  // repoziționare la scroll (inclusiv în .log) și resize
  React.useEffect(() => {
    if (!sel) return;
    const repoz = () => { const s = selRef.current; if (s) setPoz(pozitie(s.range, log.current)); };
    window.addEventListener("scroll", repoz, true);
    window.addEventListener("resize", repoz);
    return () => { window.removeEventListener("scroll", repoz, true); window.removeEventListener("resize", repoz); };
  }, [sel, log]);

  // Esc închide (bara sau câmpul)
  React.useEffect(() => {
    if (!sel) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); inchide(modRef.current === "camp"); } };
    document.addEventListener("keydown", k, true);
    return () => document.removeEventListener("keydown", k, true);
  }, [sel, inchide]);

  // selecția rămâne vizibilă cât scrii (focusul în textarea o golește): Custom Highlight API
  React.useEffect(() => {
    const css = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS;
    const H = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (mod !== "camp" || !sel || !css?.highlights || !H) return;
    css.highlights.set(NUME_HL, new H(sel.range));
    return () => { css.highlights?.delete(NUME_HL); };
  }, [mod, sel]);

  React.useEffect(() => { if (mod === "camp") taRef.current?.focus(); }, [mod]);

  const mesaj = sel ? msgs.find((m) => m.n === sel.n) : undefined;
  if (!sel || !poz || !mesaj || poz.ascuns) return null;
  const aOwner = isOwner(snap, mesaj.from);
  const autor = mesaj.from;
  const catre = aOwner || autor === from ? "toți" : autor;
  const citatPrevizualizat = taie(sel.text.split("\n").map((l) => l.trim()).filter(Boolean).join(" "), 220);

  const deschide = () => {
    const a = document.activeElement;
    focusAnterior.current = a instanceof HTMLElement && a !== document.body ? a : null;
    setMod("camp");
  };
  const trimiteComentariu = async () => {
    const c = comentariu.trim();
    if (!c || trimite) return;
    if (!cheie.current) cheie.current = globalThis.crypto?.randomUUID?.() || `ui-${Date.now()}-${Math.random()}`;
    setTrimite(true);
    try {
      await api.postMessage(sid, construiesteMesaj(autor, aOwner, sel.n, sel.text, sel.cod, c), "info", catre, sel.n, from, cheie.current);
      cheie.current = "";
      toast(aOwner ? "Comentariu trimis în chat." : `Comentariu trimis către ${autor}.`);
      window.getSelection()?.removeAllRanges();
      inchide(true);
      refresh();
    } catch (e) { toast("Eroare: " + (e as Error).message); }
    setTrimite(false);
  };

  const stil: React.CSSProperties = { left: poz.x, top: poz.y, transform: poz.sub ? "translate(-50%,0)" : "translate(-50%,-100%)" };
  return createPortal(
    mod === "bara" ? (
      <div ref={radRef} className="selpop on selpop-chat" role="toolbar" aria-label="Acțiuni pe textul selectat din mesaj"
        style={stil} onMouseDown={(e) => e.preventDefault()}>
        <button type="button" aria-label="Comentează fragmentul selectat" onClick={deschide}>
          <Icon name="chat" className="s14" />Comentează</button>
      </div>
    ) : (
      <div ref={radRef} className="selpop on selpop-chat selcom" role="dialog" aria-label={`Comentariu către ${aOwner ? "toți" : autor}`}
        style={stil}>
        <blockquote className="selcom-citat" title={sel.text.trim()}>{citatPrevizualizat}</blockquote>
        <textarea ref={taRef} rows={3} value={comentariu} aria-label="Comentariul tău"
          placeholder={aOwner ? "Comentariu pentru toți…" : `Comentariu pentru ${autor}…`}
          onChange={(e) => setComentariu(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); void trimiteComentariu(); }
          }} />
        <div className="selcom-act">
          <button type="button" onClick={() => inchide(true)}>Anulează</button>
          <button type="button" className="selcom-trimite" disabled={!comentariu.trim() || trimite}
            title="Trimite (Ctrl+Enter)" onClick={() => void trimiteComentariu()}>Trimite</button>
        </div>
      </div>
    ),
    document.body,
  );
}
