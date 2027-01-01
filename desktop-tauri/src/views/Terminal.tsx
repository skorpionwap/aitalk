import React from "react";
import "@xterm/xterm/css/xterm.css";
import type { ListaTerminale, TerminalInfo } from "../api/types";
import type { ViewProps } from "../components/context";
import { Icon } from "../components/ui";
import { ButonConfirmat } from "./Confirma";

/* Terminalele owner-ului: shell real pe calculatorul portalului, în folderul proiectului, fiecare în cutia lui
 * de memorie. Se urmărește doar terminalul din față (browserul are puține conexiuni), restul rulează mai departe. */

const TASTE: [string, string, string][] = [
  ["Ctrl+C", "\x03", "Oprește comanda"], ["Tab", "\t", "Completează"], ["↑", "\x1b[A", "Comanda dinainte"],
  ["↓", "\x1b[B", "Comanda următoare"], ["Esc", "\x1b", "Escape"], ["Ctrl+D", "\x04", "Închide intrarea"],
];

/** O lipire mare pleacă în bucăți (serverul primește cel mult 100.000 de caractere odată), fără să rupă
 *  un caracter format din două jumătăți. */
export function inBucati(text: string, max = 50000): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length;) {
    let gata = Math.min(i + max, text.length);
    const ultim = text.charCodeAt(gata - 1);
    if (gata < text.length && gata - i > 1 && ultim >= 0xd800 && ultim <= 0xdbff) gata -= 1;
    out.push(text.slice(i, gata));
    i = gata;
  }
  return out;
}

const octeti = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

function Ecran({ ctx, t, onIesit }: { ctx: ViewProps; t: TerminalInfo; onIesit: () => void }) {
  const { api, sid } = ctx;
  const gazda = React.useRef<HTMLDivElement>(null);
  const coada = React.useRef<Promise<unknown>>(Promise.resolve());
  const [eroare, setEroare] = React.useState("");
  // tastele pleacă pe rând: două cereri paralele ar putea ajunge inversate
  const scrie = React.useCallback((date: string) => {
    // o singură verigă pe lipire: dacă o bucată nu ajunge, restul nu se mai tastează (ar fi altă comandă)
    coada.current = coada.current.then(async () => {
      for (const bucata of inBucati(date)) await api.writeTerminal(sid, t.id, bucata);
    }).catch((e: Error) => setEroare(e.message));
  }, [api, sid, t.id]);

  React.useEffect(() => {
    let viu = true;
    let curata = () => {};
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (!viu || !gazda.current) return;
      const x = new Terminal({
        fontFamily: "ui-monospace, 'JetBrains Mono', Menlo, Consolas, monospace", fontSize: 13,
        cursorBlink: true, scrollback: 5000,
      });
      const fit = new FitAddon();
      x.loadAddon(fit);
      x.open(gazda.current);
      let marime = "";
      const potriveste = () => {
        if (!gazda.current?.clientWidth) return;
        fit.fit();
        const acum = `${x.cols}x${x.rows}`;
        if (acum !== marime) { marime = acum; void api.resizeTerminal(sid, t.id, x.cols, x.rows).catch(() => {}); }
      };
      potriveste();
      x.onData(scrie);
      const obs = typeof ResizeObserver === "function" ? new ResizeObserver(potriveste) : null;
      obs?.observe(gazda.current);
      x.focus();
      curata = () => { obs?.disconnect(); x.dispose(); };
      let deLa = 0;
      while (viu) {
        try {
          const r = await api.readTerminal(sid, t.id, deLa);
          if (!viu) break;
          setEroare("");
          if (r.pierdut) x.write("\r\n[… o parte din ieșire s-a pierdut: a curs mai repede decât s-a putut afișa]\r\n");
          if (r.date) x.write(octeti(r.date));
          deLa = r.panaLa;
          if (r.cod !== null) {
            x.write(`\r\n[terminal încheiat, cod ${r.cod}]\r\n`);
            onIesit();
            break;
          }
          // portal fără așteptare (demo): nu învârtim în gol
          if (!r.date) await new Promise((gata) => window.setTimeout(gata, 200));
        } catch (e) {
          if (!viu) break;
          setEroare((e as Error).message);
          await new Promise((gata) => window.setTimeout(gata, 2000));
        }
      }
    })().catch((e: Error) => { if (viu) setEroare(e.message); });
    return () => { viu = false; curata(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, sid, t.id]);

  return (
    <>
      {eroare && <div role="alert" className="term-eroare">{eroare}</div>}
      <div className="term-gazda" ref={gazda} aria-label={`Terminal ${t.titlu}`} />
      <div className="term-taste" aria-label="Taste speciale">
        {TASTE.map(([nume, secventa, titlu]) => (
          <button key={nume} type="button" className="btn sm" title={titlu} onClick={() => scrie(secventa)}>{nume}</button>
        ))}
      </div>
    </>
  );
}

export function TerminalView({ ctx, activ }: { ctx: ViewProps; activ: boolean }) {
  const { api, sid } = ctx;
  const [lista, setLista] = React.useState<ListaTerminale | null>(null);
  const [ales, setAles] = React.useState("");
  const [eroare, setEroare] = React.useState("");
  const [ocupat, setOcupat] = React.useState(false);

  const incarca = React.useCallback(async () => {
    try {
      const l = await api.listTerminals(sid);
      setLista(l); setEroare("");
      setAles((a) => (l.terminale.some((t) => t.id === a) ? a : l.terminale[l.terminale.length - 1]?.id ?? ""));
    } catch (e) { setEroare((e as Error).message); }
  }, [api, sid]);
  // memoria folosită se vede în file; se reîmprospătează doar cât pagina e în față
  React.useEffect(() => {
    if (!activ) return;
    void incarca();
    const i = window.setInterval(() => void incarca(), 5000);
    return () => window.clearInterval(i);
  }, [activ, incarca]);

  const deschide = async (client = "") => {
    setOcupat(true);
    try { const t = await api.openTerminal(sid, client); await incarca(); setAles(t.id); setEroare(""); }
    catch (e) { setEroare((e as Error).message); }
    finally { setOcupat(false); }
  };
  const inchide = async (id: string) => {
    // întâi dispare ecranul, ca să nu mai ceară ieșirea unui terminal închis
    setLista((l) => l && { ...l, terminale: l.terminale.filter((t) => t.id !== id) });
    setAles("");
    try { await api.closeTerminal(sid, id); } catch (e) { setEroare((e as Error).message); }
    await incarca();
  };

  const curent = lista?.terminale.find((t) => t.id === ales);
  return (
    <div className="term-pagina">
      <div className="term-antet">
        <h1>Terminal</h1>
        <button type="button" className="btn sm pri" disabled={ocupat} onClick={() => void deschide()}>
          <Icon name="plus" className="s14" /> Terminal nou</button>
        {lista?.clienti.map((c) => (
          <button key={c} type="button" className="btn sm" disabled={ocupat} title={`Terminal nou cu ${c} pornit`}
            onClick={() => void deschide(c)}>{c}</button>
        ))}
        {lista && <span className="term-cwd" title="Folderul în care se deschid terminalele">{lista.cwd}</span>}
      </div>
      {eroare && <div role="alert" className="term-eroare">{eroare}</div>}
      {lista && !lista.terminale.length && (
        <p className="term-gol">Niciun terminal deschis. Comenzile rulează pe calculatorul portalului, în folderul
          proiectului. Terminalele rămân deschise cât rulează portalul.</p>
      )}
      {!!lista?.terminale.length && (
        <div className="term-file" role="tablist" aria-label="Terminale deschise">
          {lista.terminale.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === ales}
              className={"btn sm" + (t.id === ales ? " on" : "")} onClick={() => setAles(t.id)}>
              {t.titlu}{t.cod !== null ? " (încheiat)" : t.memorieMb ? ` · ${t.memorieMb} MB` : ""}</button>
          ))}
          {curent && (
            <ButonConfirmat className="btn sm" eticheta="Închizi terminalul?" onConfirm={() => void inchide(curent.id)}>
              Închide</ButonConfirmat>
          )}
        </div>
      )}
      {activ && curent && <Ecran key={curent.id} ctx={ctx} t={curent} onIesit={() => void incarca()} />}
    </div>
  );
}
