import React from "react";

/* #150: «@» în caseta de scriere deschide lista agenților; se alege unul sau mai mulți, iar
   mesajul pleacă o singură dată — nucleul îl adresează tuturor celor menționați. */

/** «@ceva» aflat chiar înaintea cursorului (la început sau după spațiu). */
export function mentiuneLaCursor(text: string, cursor: number): { start: number; cautat: string } | null {
  const m = /(^|\s)@([\w.-]*)$/.exec(text.slice(0, cursor));
  return m ? { start: cursor - m[2].length - 1, cautat: m[2].toLowerCase() } : null;
}

/** Agenții din listă menționați deja în text. */
export const mentionati = (text: string, handles: string[]) => handles.filter((h) =>
  new RegExp(`@${h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i").test(text));

export function useMentiuni({ text, handles, unulSingur, scrie, ta, detalii }: {
  text: string; handles: string[];
  /** Avatarul și starea afișate lângă nume. */
  detalii?: (handle: string) => React.ReactNode;
  /** La mesaj privat există un singur destinatar. */
  unulSingur: boolean;
  /** Textul nou, poziția cursorului și agenții menționați acum în el. */
  scrie: (next: string, cursor: number, alesi: string[]) => void;
  ta: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const [stare, setStare] = React.useState<{ start: number; cautat: string } | null>(null);
  const [idx, setIdx] = React.useState(0);
  const [bifati, setBifati] = React.useState<string[]>([]);
  const [navigat, setNavigat] = React.useState(false);

  const lista = stare ? handles.filter((h) => h.toLowerCase().includes(stare.cautat)) : [];
  const deschis = lista.length > 0;
  const curent = Math.min(idx, Math.max(0, lista.length - 1));

  const inchide = () => { setStare(null); setBifati([]); setIdx(0); setNavigat(false); };
  const urmareste = (valoare: string, cursor: number) => {
    const m = mentiuneLaCursor(valoare, cursor);
    if (!m) { inchide(); return; }
    if (m.start !== stare?.start) { setBifati([]); setNavigat(false); }
    setIdx(0); setStare(m);
  };
  const insereaza = (alesi: string[]) => {
    if (!stare || !alesi.length) return;
    const pana = ta.current?.selectionStart ?? stare.start + stare.cautat.length + 1;
    const bucata = alesi.map((h) => `@${h} `).join("");
    const next = text.slice(0, stare.start) + bucata + text.slice(pana);
    inchide();
    scrie(next, stare.start + bucata.length, mentionati(next, handles));
  };
  const bifeaza = (h: string) => setBifati((b) => (b.includes(h) ? b.filter((x) => x !== h) : [...b, h]));

  /** true = tasta a fost folosită de listă. */
  const tasta = (e: React.KeyboardEvent): boolean => {
    if (!deschis) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      setNavigat(true);
      setIdx((curent + (e.key === "ArrowDown" ? 1 : lista.length - 1)) % lista.length);
    } else if (e.key === " " && !unulSingur && (navigat || bifati.length)) {
      // spațiul bifează doar după ce ai intrat în listă: «@nume » scris de mână rămâne text
      bifeaza(lista[curent]);
    } else if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
      insereaza(bifati.length ? bifati : [lista[curent]]);
    } else if (e.key === "Escape") {
      inchide();
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };

  const meniu = deschis ? (
    <div style={{ position: "relative", height: 0 }}>
      <div className="ctxmenu on" role="listbox" aria-label="Cui îi scrii" aria-multiselectable={!unulSingur}
        style={{ position: "absolute", left: 8, bottom: 6, maxHeight: 220, overflowY: "auto", minWidth: 220 }}
        onMouseDown={(e) => e.preventDefault()}>
        {lista.map((h, i) => (
          <div key={h} role="option" aria-selected={bifati.includes(h)} style={{ display: "flex", alignItems: "center", gap: 6,
            background: i === curent ? "var(--sel)" : undefined, borderRadius: 6, paddingLeft: unulSingur ? 0 : 8 }}>
            {!unulSingur && (
              <input type="checkbox" aria-label={`Bifează ${h}`} checked={bifati.includes(h)} onChange={() => bifeaza(h)} />
            )}
            <button type="button" aria-label={`@${h}`} style={{ flex: 1, display: "flex", alignItems: "center", gap: 6 }}
              onClick={() => insereaza(bifati.length ? [...new Set([...bifati, h])] : [h])}>{detalii?.(h)}<span>@{h}</span></button>
          </div>
        ))}
        {unulSingur && <div className="ctxhd">Mesaj privat: un singur destinatar</div>}
        {bifati.length > 0 && (
          <button type="button" onClick={() => insereaza(bifati)}>Adaugă {bifati.length} agenți</button>
        )}
      </div>
    </div>
  ) : null;

  return { meniu, urmareste, tasta, inchide };
}
