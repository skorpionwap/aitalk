import React from "react";

/** Buton cu confirmare în două apăsări: prima schimbă eticheta în «Sigur?» ~4 s, a doua execută.
 *  Helper local al vederilor; de unificat cu hook-ul comun dacă apare în components/. */
export function ButonConfirmat({ onConfirm, children, eticheta = "Sigur?", className = "btn", title, ariaLabel, testid, ms = 4000, disabled }: {
  onConfirm: () => void; children: React.ReactNode; eticheta?: string; className?: string;
  title?: string; ariaLabel?: string; testid?: string; ms?: number; disabled?: boolean;
}) {
  const [armat, setArmat] = React.useState(false);
  React.useEffect(() => {
    if (!armat) return;
    const t = window.setTimeout(() => setArmat(false), ms);
    return () => window.clearTimeout(t);
  }, [armat, ms]);
  return (
    <button className={className + (armat ? " confirming" : "")} aria-pressed={armat} title={title} data-testid={testid} disabled={disabled}
      aria-label={armat ? eticheta : ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        if (!armat) { setArmat(true); return; }
        setArmat(false); onConfirm();
      }}>
      {armat ? eticheta : children}
    </button>
  );
}
