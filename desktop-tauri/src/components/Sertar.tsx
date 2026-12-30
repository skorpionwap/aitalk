import React from "react";
import { Icon } from "./ui";

/** Sertarul din dreapta (agent, sarcină): un singur tipar. Închidere cu ✕, clic pe fundal sau Esc.
 *  Stă sub dialoguri și meniuri, ca acțiunile din el să le poată deschide deasupra. */
export function Sertar({ titlu, sub, icon, eticheta, onClose, children }: {
  titlu: React.ReactNode; sub?: React.ReactNode; icon?: React.ReactNode; eticheta: string;
  onClose: () => void; children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLElement>(null);
  const inchide = React.useRef(onClose);
  inchide.current = onClose;
  React.useEffect(() => {
    const inapoi = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    // capturare: Esc închide întâi ce e deasupra (dialog, meniu, paletă, flyout), apoi sertarul
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".dlgscrim.on, .ctxmenu.on, .sesmenu.on, .overflow-menu.on, .palette.on, .fly-proiecte, .chat-meniu")) return;
      e.stopPropagation();
      inchide.current();
    };
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("keydown", esc, true);
      if (inapoi?.isConnected) inapoi.focus();
    };
  }, []);
  return (
    <>
      <div className="sertar-fundal" onClick={onClose} />
      <aside className="sertar" role="dialog" aria-modal="true" aria-label={eticheta} tabIndex={-1} ref={ref}>
        <header>
          {icon}
          <div className="sertar-titlu"><b>{titlu}</b>{sub && <div className="sertar-sub">{sub}</div>}</div>
          <button className="ibtn" aria-label="Închide" title="Închide (Esc)" onClick={onClose}><Icon name="x" className="s15" /></button>
        </header>
        <div className="sertar-corp">{children}</div>
      </aside>
    </>
  );
}
