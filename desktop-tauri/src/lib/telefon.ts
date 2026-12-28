import React from "react";

/** Sub această lățime aplicația arată un singur panou odată (chat | lucru | meniu), cu bară de jos. */
export const MQ_TELEFON = "(max-width: 700px)";
export type PanouMobil = "chat" | "lucru" | "meniu";

export function esteTelefon(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(MQ_TELEFON).matches;
}

export function useTelefon(): boolean {
  const [t, setT] = React.useState(esteTelefon);
  React.useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(MQ_TELEFON);
    const f = () => setT(mq.matches);
    f();
    mq.addEventListener?.("change", f);
    return () => mq.removeEventListener?.("change", f);
  }, []);
  return t;
}
