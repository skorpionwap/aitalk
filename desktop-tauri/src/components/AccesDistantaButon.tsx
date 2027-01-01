import React from "react";
import type { CanalApi } from "../api/types";
import { IN_REMOTE } from "../api/port";
import { useAccesDistanta } from "./AccesDistanta";
import { Icon } from "./ui";

/* Butonul din antet (în locul vechiului «Telefon»): pornește și oprește accesul la distanță prin Tailscale.
 * Detaliile (portal la boot, notificări) sunt în Setări → Acces la distanță. */
export function AccesDistantaButon({ api, remote = IN_REMOTE, doarCandPornit, deschis: dinAfara, setDeschis: puneDinAfara }: {
  api: CanalApi; remote?: boolean;
  /** În antet butonul apare doar cât accesul e pornit; altfel fereastra lui se deschide din «⋯». */
  doarCandPornit?: boolean; deschis?: boolean; setDeschis?: (v: boolean) => void;
}) {
  const { st, eroare, ocupat, ruleaza } = useAccesDistanta(api);
  const [propriu, setPropriu] = React.useState(false);
  const deschis = dinAfara ?? propriu;
  const setDeschis = puneDinAfara ?? setPropriu;
  const radacina = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    if (!deschis) return;
    const inchide = (e: MouseEvent) => { if (!radacina.current?.contains(e.target as Node)) setDeschis(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setDeschis(false); } };
    document.addEventListener("mousedown", inchide);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", inchide); document.removeEventListener("keydown", esc); };
  }, [deschis, setDeschis]);

  const stare = st ? (st.activ ? "pornit" : "oprit") : "";
  return (
    <span className="overflow-wrap" ref={radacina}>
      {(!doarCandPornit || st?.activ) && <button className={"tag acces-buton" + (st?.activ ? " pornit" : "")} aria-expanded={deschis}
        title={`Acces la distanță${stare ? ": " + stare : ""} — AITalk de pe alte dispozitive, prin Tailscale`}
        aria-label={"Acces la distanță" + (stare ? ": " + stare : "")}
        onClick={() => setDeschis(!deschis)}>
        {/* pe ferestre mai înguste rămâne doar iconița; starea se vede din culoare și din tooltip */}
        <Icon name="phone" className="s14" />
        <span>Acces la distanță{stare ? ": " + stare : ""}</span>
      </button>}
      {deschis && (
        <div className="sesmenu on" role="dialog" aria-label="Acces la distanță"
          style={{ position: "absolute", right: 0, top: "calc(100% + 6px)", width: 320, padding: 12 }}>
          {st?.activ && st.url && (
            <>
              <div style={{ fontSize: 12.5, color: "var(--dim)" }}>Pe laptop sau telefon, în rețeaua ta Tailscale, deschide:</div>
              <div style={{ fontFamily: "var(--mono)", userSelect: "all", margin: "4px 0 2px", wordBreak: "break-all" }}>{st.url}</div>
              <div style={{ fontSize: 12.5, color: "var(--dim)", marginBottom: 8 }}>Intră doar contul {st.cont}.</div>
            </>
          )}
          <div style={{ fontSize: 12.5, color: "var(--warn)", marginBottom: 10 }}>
            De la distanță ai același acces ca pe acest calculator: poți porni agenți, aproba comenzi și șterge sesiuni.</div>
          {st && !st.tailscale && (
            <div style={{ fontSize: 12.5, color: "var(--warn)", marginBottom: 8 }}>Tailscale nu e instalat pe acest calculator.</div>
          )}
          {eroare && <div role="alert" style={{ fontSize: 12.5, color: "var(--bad)", marginBottom: 8 }}>{eroare}</div>}
          {st && (
            <button className={"btn" + (st.activ ? " bad" : " pri")}
              disabled={ocupat || (!st.tailscale && !st.activ) || (remote && st.activ)}
              onClick={() => ruleaza(() => api.setAccesDistanta(!st.activ))}>
              {st.activ ? "Oprește" : "Pornește"}
            </button>
          )}
          {remote && st?.activ && (
            <div style={{ fontSize: 12.5, color: "var(--dim)", marginTop: 8 }}>Se oprește doar de pe acest calculator.</div>
          )}
          <div style={{ fontSize: 12.5, color: "var(--dim)", marginTop: 8 }}>Portal la boot și notificări: Setări → Acces la distanță.</div>
        </div>
      )}
    </span>
  );
}
