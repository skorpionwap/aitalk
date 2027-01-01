import React from "react";
import type { CanalApi, StareAccesDistanta } from "../api/types";
import { IN_REMOTE } from "../api/port";
import { cereNotificari } from "../lib/notifica";

/* Setări → Acces la distanță: aceeași aplicație, deschisă din browser pe alt dispozitiv, prin Tailscale
 * (HTTPS, doar contul owner-ului). Plus pornirea portalului la boot, ca accesul să meargă și cu aplicația
 * desktop închisă. Toate cererile de aici sunt comenzi ale owner-ului către portal. */
/** Starea accesului la distanță + acțiunile, comune panoului din Setări și butonului din antet. */
export function useAccesDistanta(api: CanalApi) {
  const [st, setSt] = React.useState<StareAccesDistanta | null>(null);
  const [eroare, setEroare] = React.useState("");
  const [ocupat, setOcupat] = React.useState(false);
  React.useEffect(() => {
    let viu = true;
    api.getAccesDistanta().then((s) => { if (viu) { setSt(s); setEroare(""); } })
      .catch((e: Error) => { if (viu) setEroare(e.message); });
    // butonul din antet și panoul din Setări arată aceeași stare
    const altul = (e: Event) => { if (viu) setSt((e as CustomEvent<StareAccesDistanta>).detail); };
    window.addEventListener("acces-distanta", altul);
    return () => { viu = false; window.removeEventListener("acces-distanta", altul); };
  }, [api]);
  const ruleaza = async (fn: () => Promise<StareAccesDistanta>) => {
    setOcupat(true); setEroare("");
    try {
      const s = await fn();
      setSt(s); window.dispatchEvent(new CustomEvent("acces-distanta", { detail: s }));
    } catch (e) { setEroare((e as Error).message); } finally { setOcupat(false); }
  };
  return { st, eroare, ocupat, ruleaza };
}

export function AccesDistanta({ api, remote = IN_REMOTE }: { api: CanalApi; remote?: boolean }) {
  const { st, eroare, ocupat, ruleaza } = useAccesDistanta(api);
  const [notif, setNotif] = React.useState<string>(
    typeof Notification !== "undefined" ? Notification.permission : "indisponibil");


  return (
    <details className="panel" open>
      <summary><span className="lbl">Acces la distanță (Tailscale)</span>
        <span className="cnt">{st ? (st.activ ? "pornit" : "oprit") : "…"}</span></summary>
      <div className="pbody" style={{ display: "grid", gap: 12, maxWidth: 640 }}>
        <p style={{ margin: 0, color: "var(--dim)", fontSize: 13.5 }}>
          Deschizi AITalk din browser, pe laptop sau telefon, la o adresă HTTPS vizibilă doar în rețeaua ta
          Tailscale. Portalul rămâne pe acest calculator, iar celelalte dispozitive sunt doar ferestre către el.</p>
        <p role="note" style={{ margin: 0, color: "var(--warn)", fontSize: 13 }}>
          De la distanță ai același acces ca pe acest calculator: poți porni agenți, aproba comenzi și șterge sesiuni.
          Intră doar contul Tailscale al acestui calculator. Un telefon pierdut și deblocat înseamnă acces la tot.</p>
        {eroare && <div role="alert" style={{ color: "var(--bad)", fontSize: 13 }}>{eroare}</div>}
        {st && !st.tailscale && (
          <div style={{ color: "var(--warn)", fontSize: 13 }}>Tailscale nu e instalat pe calculatorul care rulează portalul.</div>
        )}
        {st?.avertisment && <div style={{ color: "var(--warn)", fontSize: 13 }}>{st.avertisment}</div>}

        {st?.activ && st.url && (
          <div>
            <div style={{ fontSize: 12.5, color: "var(--dim)" }}>Adresa, de pe orice dispozitiv din rețeaua ta Tailscale:</div>
            <div style={{ fontFamily: "var(--mono)", userSelect: "all", margin: "4px 0" }}>{st.url}</div>
            <div style={{ fontSize: 12.5, color: "var(--dim)" }}>Intră doar contul {st.cont}.</div>
          </div>
        )}

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {st && (
            <button className={"btn" + (st.activ ? " bad" : " pri")}
              disabled={ocupat || (!st.tailscale && !st.activ) || (remote && st.activ)}
              title={remote && st.activ ? "Se oprește doar de pe acest calculator: altfel ți-ai tăia accesul." : undefined}
              onClick={() => ruleaza(() => api.setAccesDistanta(!st.activ))}>
              {st.activ ? "Oprește accesul la distanță" : "Pornește accesul la distanță"}
            </button>
          )}
        </div>

        {st && (
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13 }}>
            <input type="checkbox" checked={!!st.terminal} disabled={ocupat || remote}
              title={remote ? "Se schimbă doar de pe calculator." : undefined}
              onChange={(e) => ruleaza(() => api.setTerminalDistanta(e.target.checked))} />
            <span>Permite și terminalul de la distanță. Cu el poți rula orice comandă pe calculator, de pe orice
              dispozitiv cu contul tău. Implicit e închis. Atenție: și fără el, de la distanță poți porni agenți, iar ei
              pot rula comenzi.</span>
          </label>
        )}

        <hr style={{ width: "100%", border: 0, borderTop: "1px solid var(--line)" }} />
        <div>
          <b>Portal la boot</b>
          <p style={{ margin: "4px 0 8px", color: "var(--dim)", fontSize: 13 }}>
            Portalul pornește singur când se pornește calculatorul și rămâne pornit după ce închizi aplicația desktop.
            Fără asta, accesul la distanță funcționează doar cât aplicația e deschisă.</p>
          {st && (
            <button className={"btn" + (st.portal_permanent ? "" : " pri")} disabled={ocupat}
              onClick={() => ruleaza(() => api.setPortalPermanent(!st.portal_permanent))}>
              {st.portal_permanent ? "Nu mai porni portalul la boot" : "Pornește portalul la boot"}
            </button>
          )}
          {st?.portal_permanent && st.comanda_linger && (
            <p style={{ margin: "8px 0 0", fontSize: 13 }}>
              Ca să pornească și fără să te loghezi, rulează o dată în terminal (cere parola ta):
              <br /><code style={{ userSelect: "all" }}>{st.comanda_linger}</code></p>
          )}
        </div>

        {remote && (
          <>
            <hr style={{ width: "100%", border: 0, borderTop: "1px solid var(--line)" }} />
            <div>
              <b>Notificări în acest browser</b>
              <p style={{ margin: "4px 0 8px", color: "var(--dim)", fontSize: 13 }}>
                Primești o notificare la întrebări, blocaje și permisiuni, doar cât pagina e ascunsă și deschisă undeva.</p>
              {notif === "granted"
                ? <span>Notificările sunt permise.</span>
                : notif === "denied"
                  ? <span style={{ color: "var(--warn)" }}>Notificările sunt blocate în setările browserului.</span>
                  : <button className="btn" onClick={async () => setNotif(await cereNotificari())}>Permite notificările</button>}
            </div>
          </>
        )}
      </div>
    </details>
  );
}
