import React from "react";
import type { SessionInfo, SessionSignals } from "../api/types";
import { Icon } from "./ui";

/** Vârstă scurtă pentru rândul unei sesiuni: 5m, 2h, 3d. */
export function varsta(iso?: string, acum = Date.now()): string {
  if (!iso) return "";
  const s = (acum - new Date(iso).getTime()) / 1000;
  if (!isFinite(s) || s < 0) return "";
  if (s < 60) return "acum";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d`;
  return `${Math.round(s / 86400 / 30)}l`;
}

const NIMIC: SessionSignals = { waiting: 0, working: 0, agents: 0, messages: 0 };

export interface PanouProps {
  sessions: SessionInfo[];
  activeSid: string;
  signals: Record<string, SessionSignals>;
  /** ultimul mesaj văzut pe sesiune; ce e peste el se numără ca necitit */
  seen: Record<string, number>;
  projectName: (dir: string) => string;
  railOpen: boolean;
  onSelect: (id: string) => void;
  onExpandRail: () => void;
  onNew: (dir: string) => void;
  onMenu: (e: React.MouseEvent, s: SessionInfo) => void;
  /** arhivează (sau, cu `undo`, scoate din arhivă); o sesiune deschisă se închide întâi, de aceea cere confirmare */
  onArchive: (s: SessionInfo, undo?: boolean) => void;
  /** deschide dialogul de ștergere (care are propria confirmare) */
  onDelete: (s: SessionInfo) => void;
  onProjects: () => void;
}

type Grup<T> = { dir: string; nume: string; sesiuni: T[] };

/** Proiecte cu nume înregistrat primele, apoi folderele fără nume, apoi sesiunile fără proiect. Ordinea din
 *  interior: cele care te așteaptă, apoi după ultima activitate (lista vine deja sortată de server). */
export function grupeaza<T extends { id: string; closed: boolean; projectDir: string }>(
  sessions: T[], nume: (dir: string) => string, signals: Record<string, SessionSignals> = {}): Grup<T>[] {
  const ordine: string[] = [];
  const pe = new Map<string, T[]>();
  for (const s of sessions) {
    const d = s.projectDir || "";
    if (!pe.has(d)) { pe.set(d, []); ordine.push(d); }
    pe.get(d)!.push(s);
  }
  const cuNume = ordine.filter((d) => d && nume(d));
  const faraNume = ordine.filter((d) => d && !nume(d));
  const faraProiect = ordine.filter((d) => !d);
  return [...cuNume, ...faraNume, ...faraProiect].map((dir) => ({
    dir,
    nume: dir ? (nume(dir) || dir.split("/").filter(Boolean).pop() || dir) : "Fără proiect",
    // sortarea e stabilă: la egalitate rămâne ordinea serverului (ultima activitate)
    sesiuni: [...pe.get(dir)!].sort((a, b) =>
      Number(a.closed) - Number(b.closed) || (signals[b.id]?.waiting ? 1 : 0) - (signals[a.id]?.waiting ? 1 : 0)),
  }));
}

const CHEIE = "canal.proiecte";
const citestePliate = (): Set<string> => {
  try { return new Set<string>(JSON.parse(localStorage.getItem(CHEIE) || "[]")); } catch { return new Set(); }
};

export function PanouProiecte(p: PanouProps) {
  const [pliate, setPliate] = React.useState<Set<string>>(citestePliate);
  const [cauta, setCauta] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [doarAsteapta, setDoarAsteapta] = React.useState(false);
  const [arhivaDeschisa, setArhivaDeschisa] = React.useState(false);

  const comuta = (dir: string) => setPliate((v) => {
    const n = new Set(v);
    if (n.has(dir)) n.delete(dir); else n.add(dir);
    localStorage.setItem(CHEIE, JSON.stringify([...n]));
    return n;
  });

  const sem = (id: string) => p.signals[id] ?? NIMIC;
  const necitite = (id: string) => {
    const v = p.seen[id];
    return id === p.activeSid || v === undefined ? 0 : Math.max(0, sem(id).messages - v);
  };
  const asteapta = (s: SessionInfo) => sem(s.id).waiting > 0 || necitite(s.id) > 0;

  const qn = q.trim().toLowerCase();
  const potrivit = (s: SessionInfo, nume: string) =>
    (!qn || s.name.toLowerCase().includes(qn) || nume.toLowerCase().includes(qn))
    && (!doarAsteapta || asteapta(s));

  const toate = grupeaza(p.sessions, p.projectName, p.signals);
  const grupe = toate
    .map((g) => ({ ...g, sesiuni: g.sesiuni.filter((s) => !s.archived && potrivit(s, g.nume)) }))
    .filter((g) => g.sesiuni.length > 0 || (!qn && !doarAsteapta && g.dir));
  const arhivate = p.sessions.filter((s) => s.archived && potrivit(s, ""));

  /* bara restrânsă: câte un folder pe proiect (inclusiv «Fără proiect»), cu un punct de stare; clic = extinde bara.
     Plus «sesiune nouă» și arhiva, ca să nu dispară funcțiile din starea restrânsă. */
  if (!p.railOpen) {
    const nrArhivate = p.sessions.filter((s) => s.archived).length;
    return (
      <div className="pp pp-mic" aria-label="Proiecte">
        <button className="ritem" title="Sesiune nouă" aria-label="Sesiune nouă" onClick={() => p.onNew("")}>
          <Icon name="plus" />
        </button>
        {toate.map((g) => {
          const activ = g.sesiuni.some((s) => s.id === p.activeSid);
          const asteaptaG = g.sesiuni.some((s) => !s.archived && sem(s.id).waiting > 0);
          const lucreaza = g.sesiuni.some((s) => !s.archived && sem(s.id).working > 0);
          const nr = g.sesiuni.filter((s) => !s.archived).length;
          if (!g.dir && nr === 0) return null;
          return (
            <button key={g.dir || "fara"} className="ritem" aria-current={activ} onClick={p.onExpandRail}
              title={g.dir ? `${g.nume} · ${nr} sesiuni` : `Fără proiect · ${nr} sesiuni (atribuie-le un proiect)`}>
              <Icon name={g.dir ? "folder" : "alert"} />
              {(asteaptaG || lucreaza) && <span className={"rdot " + (asteaptaG ? "warn" : "ok")} />}
            </button>
          );
        })}
        {nrArhivate > 0 && (
          <button className="ritem" title={`Arhivă · ${nrArhivate} sesiuni`} aria-label="Arhivă"
            onClick={() => { setArhivaDeschisa(true); p.onExpandRail(); }}>
            <Icon name="inbox" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="pp" aria-label="Proiecte și sesiuni">
      <div className="pp-hd">
        <span className="lbl">Proiecte</span>
        <span className="pp-acts">
          <button className={"pp-ic" + (cauta ? " on" : "")} title="Caută o sesiune sau un proiect" aria-label="Caută sesiuni"
            onClick={() => { setCauta(!cauta); if (cauta) setQ(""); }}><Icon name="search" className="s14" /></button>
          <button className={"pp-ic" + (doarAsteapta ? " on" : "")} aria-pressed={doarAsteapta}
            title={doarAsteapta ? "Arată toate sesiunile" : "Arată doar sesiunile care te așteaptă"} aria-label="Doar sesiunile care mă așteaptă"
            onClick={() => setDoarAsteapta(!doarAsteapta)}><Icon name="filter" className="s14" /></button>
          <button className="pp-ic" title="Gestionează proiectele" aria-label="Gestionează proiectele" onClick={p.onProjects}>
            <Icon name="folder" className="s14" /></button>
          <button className="pp-ic" title="Sesiune nouă" aria-label="Sesiune nouă" onClick={() => p.onNew("")}>
            <Icon name="plus" className="s14" /></button>
        </span>
      </div>
      {cauta && (
        <input className="inp pp-q" autoFocus placeholder="Caută…" value={q} aria-label="Caută sesiuni"
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setQ(""); setCauta(false); } }} />
      )}
      <div className="pp-list">
        {grupe.map((g) => {
          const deschis = !pliate.has(g.dir || "fara") || !!qn || doarAsteapta;
          const totalAsteapta = g.sesiuni.reduce((n, s) => n + sem(s.id).waiting, 0);
          return (
            <div key={g.dir || "fara"} className="pp-grup">
              <div className="pp-row">
                <button className="pp-proj" aria-expanded={deschis} onClick={() => comuta(g.dir || "fara")}
                  title={g.dir || "Sesiuni fără proiect: atribuie-le unul din meniul lor"}>
                  <Icon name={deschis ? "chd" : "chr"} className="s14" />
                  <Icon name={g.dir ? "folder" : "alert"} className="s14" />
                  <span className="pp-nume">{g.nume}</span>
                  {!deschis && totalAsteapta > 0 && <span className="rbadge warn">{totalAsteapta}</span>}
                </button>
                {g.dir && (
                  <button className="pp-plus" title={`Sesiune nouă în ${g.nume}`}
                    aria-label={`Sesiune nouă în ${g.nume}`} onClick={() => p.onNew(g.dir)}>
                    <Icon name="plus" className="s14" /></button>
                )}
              </div>
              {deschis && g.sesiuni.length === 0 && <div className="pp-gol">Nicio sesiune încă</div>}
              {deschis && g.sesiuni.map((s) => <Rand key={s.id} s={s} p={p} sem={sem(s.id)} necitite={necitite(s.id)} />)}
            </div>
          );
        })}
        {grupe.length === 0 && <div className="pp-gol">{qn || doarAsteapta ? "Nicio sesiune nu se potrivește." : "Nicio sesiune."}</div>}
        {arhivate.length > 0 && (
          <div className="pp-grup">
            <button className="pp-proj" aria-expanded={arhivaDeschisa} onClick={() => setArhivaDeschisa(!arhivaDeschisa)}>
              <Icon name={arhivaDeschisa ? "chd" : "chr"} className="s14" />
              <Icon name="inbox" className="s14" />
              <span className="pp-nume">Arhivă</span>
              <span className="pp-n">{arhivate.length}</span>
            </button>
            {arhivaDeschisa && (
              <div className="pp-arhiva">
                {arhivate.map((s) => <Rand key={s.id} s={s} p={p} sem={sem(s.id)} necitite={0} />)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Rand({ s, p, sem, necitite }: { s: SessionInfo; p: PanouProps; sem: SessionSignals; necitite: number }) {
  const activ = s.id === p.activeSid;
  const stare = s.closed ? "inchisa" : sem.waiting ? "asteapta" : sem.working ? "lucreaza" : sem.agents ? "liber" : "fara";
  const eticheta = {
    inchisa: "închisă", asteapta: "așteaptă un răspuns de la tine", lucreaza: `${sem.working} agenți lucrează`,
    liber: `${sem.agents} agenți conectați, niciunul nu lucrează`, fara: "niciun agent pornit",
  }[stare];
  const [armat, setArmat] = React.useState(false);
  React.useEffect(() => {
    if (!armat) return;
    const t = window.setTimeout(() => setArmat(false), 4000);
    return () => window.clearTimeout(t);
  }, [armat]);
  // arhivarea cere sesiune închisă: pe una deschisă, prima apăsare doar întreabă (închiderea oprește agenții ei)
  const arhiveaza = () => {
    if (s.archived) { p.onArchive(s, true); return; }
    if (!s.closed && !armat) { setArmat(true); return; }
    setArmat(false); p.onArchive(s);
  };
  const actiune = s.archived ? "Scoate din arhivă" : s.closed ? "Arhivează" : "Închide și arhivează";
  return (
    <div className={"pp-srow" + (armat ? " armat" : "")}>
      <button className={"pp-ses" + (s.closed ? " inchisa" : "")} aria-current={activ}
        title={`${s.name} — ${eticheta}`}
        onClick={() => p.onSelect(s.id)} onContextMenu={(e) => p.onMenu(e, s)}>
        <span className={"pp-dot " + stare} aria-hidden="true" />
        <span className="pp-nume">{s.name}</span>
        {sem.waiting > 0 && <span className="rbadge warn" title="Te așteaptă un răspuns">{sem.waiting}</span>}
        {necitite > 0 && <span className="rbadge" title="Mesaje noi">{necitite > 99 ? "99+" : necitite}</span>}
        <span className="pp-v">{varsta(s.updatedAt)}</span>
      </button>
      <span className="pp-acts">
        <button className={"pp-act" + (armat ? " conf" : "")} aria-label={`${actiune}: ${s.name}`}
          title={armat ? "Închide sesiunea (agenții ei se opresc) și o arhivează — apasă din nou" : actiune}
          onClick={arhiveaza}>
          {armat ? <span>Închid?</span> : <Icon name={s.archived ? "refresh" : "inbox"} className="s14" />}
        </button>
        <button className="pp-act bad" aria-label={`Șterge sesiunea ${s.name}`} title="Șterge sesiunea"
          onClick={() => p.onDelete(s)}>
          <Icon name="trash" className="s14" />
        </button>
      </span>
    </div>
  );
}
