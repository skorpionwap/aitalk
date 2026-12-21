import React from "react";
import type { CanalApi, StarePortalMobil } from "../api/types";

/* Butonul «Telefon» din antet: pornește și oprește pagina pentru telefon (server separat,
 * fără parolă). Stă oprit până îl pornește owner-ul și se închide odată cu nucleul. */
export function PortalMobil({ api }: { api: CanalApi }) {
  const [stare, setStare] = React.useState<StarePortalMobil | null>(null);
  const [deschis, setDeschis] = React.useState(false);
  const [eroare, setEroare] = React.useState("");
  const [ocupat, setOcupat] = React.useState(false);
  const radacina = React.useRef<HTMLSpanElement>(null);

  const citeste = React.useCallback(() => {
    api.getMobil().then((s) => { setStare(s); setEroare(""); })
      .catch((e: Error) => { setStare(null); setEroare(e.message); });
  }, [api]);
  React.useEffect(citeste, [citeste]);

  React.useEffect(() => {
    if (!deschis) return;
    const inchide = (e: MouseEvent) => {
      if (!radacina.current?.contains(e.target as Node)) setDeschis(false);
    };
    document.addEventListener("mousedown", inchide);
    return () => document.removeEventListener("mousedown", inchide);
  }, [deschis]);

  const comuta = async (pornit: boolean) => {
    setOcupat(true); setEroare("");
    try { setStare(await api.setMobil(pornit)); }
    catch (e) { setEroare((e as Error).message); }
    finally { setOcupat(false); }
  };

  return (
    <span className="overflow-wrap" ref={radacina}>
      <button className="tag" aria-expanded={deschis} title="Pagina pentru telefon, în rețeaua locală"
        onClick={() => { if (!deschis) citeste(); setDeschis(!deschis); }}>
        Telefon{stare ? (stare.pornit ? ": pornit" : ": oprit") : ""}
      </button>
      {deschis && (
        <div className="sesmenu on" role="dialog" aria-label="Portalul pentru telefon"
          style={{ position: "absolute", right: 0, top: "calc(100% + 6px)", width: 300, padding: 12 }}>
          {stare?.pornit && (
            <>
              <div style={{ fontSize: 12.5, color: "var(--dim)" }}>Pe telefon, în aceeași rețea, deschide:</div>
              <div style={{ fontFamily: "var(--mono)", userSelect: "all", margin: "4px 0 8px" }}>{stare.adresa}</div>
              {stare.retea === false && (
                <div style={{ fontSize: 12.5, color: "var(--warn)", marginBottom: 8 }}>
                  Calculatorul nu pare conectat la o rețea: telefonul nu va ajunge la această adresă.</div>
              )}
            </>
          )}
          <div style={{ fontSize: 12.5, color: "var(--warn)", marginBottom: 10 }}>
            Fără parolă: oricine din rețea cu adresa poate scrie ca tine, aproba cereri și opri agenți.</div>
          {eroare && <div role="alert" style={{ fontSize: 12.5, color: "var(--bad)", marginBottom: 8 }}>{eroare}</div>}
          {stare && (
            <button className={"btn" + (stare.pornit ? " bad" : " pri")} disabled={ocupat}
              onClick={() => comuta(!stare.pornit)}>
              {stare.pornit ? "Oprește" : "Pornește"}
            </button>
          )}
        </div>
      )}
    </span>
  );
}
