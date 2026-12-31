import React from "react";

/** Text început și netrimis: supraviețuiește schimbării de card, document, pagină sau sesiune
    (cât aplicația e deschisă). */
const ciorne = new Map<string, unknown>();
export const citesteCiorna = <T,>(cheie: string) => ciorne.get(cheie) as T | undefined;
export const scrieCiorna = (cheie: string, v: unknown) => { ciorne.set(cheie, v); };
export const stergeCiorna = (cheie: string) => { ciorne.delete(cheie); };
export const golesteCiorne = () => ciorne.clear();

export function useCiorna<T>(cheie: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const [v, setV] = React.useState<T>(() => (ciorne.has(cheie) ? (ciorne.get(cheie) as T) : initial));
  const curent = React.useRef(v);
  curent.current = v;
  const set = React.useCallback((n: T | ((p: T) => T)) => {
    const urm = typeof n === "function" ? (n as (p: T) => T)(curent.current) : n;
    curent.current = urm;
    ciorne.set(cheie, urm);
    setV(urm);
  }, [cheie]);
  return [v, set];
}

/** Gardă la dublu-click: cât rulează o trimitere, următoarea apăsare nu face nimic. */
export function useOcupat(): [boolean, (fn: () => Promise<unknown> | unknown) => Promise<void>] {
  const [ocupat, setOcupat] = React.useState(false);
  const inCurs = React.useRef(false);
  const ruleaza = React.useCallback(async (fn: () => Promise<unknown> | unknown) => {
    if (inCurs.current) return;
    inCurs.current = true; setOcupat(true);
    try { await fn(); } finally { inCurs.current = false; setOcupat(false); }
  }, []);
  return [ocupat, ruleaza];
}
