import React from "react";
import type { ViewProps } from "../components/context";
import type { AgentInstance, AgentLive } from "../api/types";
import { ButonConfirmat } from "./Confirma";
import { Avatar, Icon, colorOf, numeAfisat } from "../components/ui";
import { md, rel } from "../lib/md";
import { AtasDialog, doclinkRx, injectAtasamente, injectDoclinks } from "./Chat";
import { SfatDialog } from "../components/Sfat";
import { avertisment, eInTur, eViu, liniiFereastra, type StareFereastra } from "../lib/ferestre";

export type Detalii = Record<string, Partial<AgentInstance>>;

/** Detaliile fiecărui agent (unelte, evenimente, plan), reîncărcate odată cu sesiunea. */
export function useDetalii(ctx: ViewProps): Detalii {
  const { snap, sid, api } = ctx;
  const [detalii, setDetalii] = React.useState<Detalii>({});
  React.useEffect(() => {
    let viu = true;
    Promise.all(snap.agents.map((a) => api.agentDetail(sid, a.handle)
      .then((d) => [a.handle, d] as const).catch(() => [a.handle, {}] as const)))
      .then((perechi) => { if (viu) setDetalii(Object.fromEntries(perechi)); });
    return () => { viu = false; };
  }, [api, sid, snap]);
  return detalii;
}

/** Textul în direct: citit o dată pe secundă, doar cât lucrează cineva și ecranul e la vedere. */
function useLive(ctx: ViewProps, activ: boolean, radacina: React.RefObject<HTMLElement | null>): Record<string, AgentLive> {
  const { sid, api } = ctx;
  const [live, setLive] = React.useState<Record<string, AgentLive>>({});
  React.useEffect(() => {
    setLive({}); // textul altei sesiuni nu are ce căuta într-un agent cu același nume
    if (!activ || typeof api.agentsLive !== "function") return;
    let viu = true, inCurs = false;
    const citeste = () => {
      // nu citim cât fereastra nu se vede: altă pagină, lucru ascuns sau alt panou pe telefon (date mobile)
      const corp = document.body.classList;
      if (inCurs || document.hidden || radacina.current?.closest('[style*="display: none"]')
        || corp.contains("work-hidden") || (corp.contains("telefon") && !corp.contains("mp-lucru"))) return;
      inCurs = true;
      api.agentsLive(sid).then((r) => { if (viu) setLive(r); }).catch(() => { /* rămâne ce aveam */ })
        .finally(() => { inCurs = false; });
    };
    citeste();
    const t = window.setInterval(citeste, 1000);
    return () => { viu = false; window.clearInterval(t); };
  }, [api, sid, activ, radacina]);
  return live;
}

const ETICHETA: Record<StareFereastra, [string, string]> = {
  asteapta: ["te așteaptă", "warn"], verifica: ["de verificat", "warn"], lucreaza: ["lucrează", "a"], liber: ["liber", ""],
};

const RAPIDE: [string, string][] = [
  ["Ce faci?", "Spune pe scurt ce faci acum și de ce, apoi așteaptă răspunsul meu."],
  ["La sarcină", "Revino la sarcina ta și lasă deoparte ce nu ține de ea."],
  ["Doar minimul", "Fă doar minimul cerut de sarcină, fără extinderi sau refactorizări."],
];

function Fereastra({ ctx, a, d, live, faraGandire, mare, onMare, loc }: {
  ctx: ViewProps; a: AgentInstance; d: Partial<AgentInstance>; live?: AgentLive; faraGandire: boolean; mare: boolean; onMare: () => void; loc: number;
}) {
  const { snap, sid, api } = ctx;
  const handle = a.handle;
  const [corectie, setCorectie] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const inTur = eInTur(a);
  const unelte = d.toolCalls?.length ? d.toolCalls : a.toolCalls || [];
  const linii = liniiFereastra(unelte, d.events?.length ? d.events : a.events || [],
    snap.messages.filter((m) => m.from === handle).slice(-3))
    .filter((l) => !faraGandire || l.fel !== "gand").slice(-60);
  const perms = snap.permissions.filter((p) => p.handle === handle);
  const cereRaspuns = snap.elicitations.some((e) => e.handle === handle) || a.status === "autentificare";
  const alerta = avertisment(a, unelte, Date.now(), live?.at);
  const memorie = live?.memorieMb ?? a.memorieMb ?? 0;
  const stare: StareFereastra = perms.length || cereRaspuns || a.status === "asteapta-raspuns" ? "asteapta"
    : alerta ? "verifica" : inTur ? "lucreaza" : "liber";
  // sarcina deschisă a agentului: cea în lucru întâi, apoi cele blocate, reluate ori doar preluate
  const sarcina = ["in_lucru", "blocaj", "reluat", "asteapta_descoperire", "de_verificat", "preluata"]
    .map((st) => snap.tasks.find((t) => t.lane === handle && t.state === st)).find(Boolean);
  const plan = d.plan?.length ? d.plan : a.plan || [];
  const pas = plan.find((s) => s.status === "in_progress");
  const numeDoc = snap.docs.map((x) => x.name);
  const rxDoc = doclinkRx(numeDoc);
  const html = (text: string) => injectDoclinks(injectAtasamente(md(text, false, true)), numeDoc, rxDoc);
  const deschide = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const doc = t.closest<HTMLElement>("[data-doc]")?.dataset.doc;
    if (doc) { ctx.openDoc(doc); return; }
    const atas = t.closest<HTMLElement>("[data-atas]")?.dataset.atas;
    if (atas) ctx.openDialog(<AtasDialog ctx={ctx} id={Number(atas)} />, true);
  };
  const pct = a.usage.contextUsed != null && a.usage.contextSize ? Math.round((a.usage.contextUsed / a.usage.contextSize) * 100) : null;

  const fa = (lucru: () => Promise<void>, mesaj?: string, apoi?: () => void) => {
    setBusy(true);
    void ctx.act(async () => { try { await lucru(); apoi?.(); } finally { setBusy(false); } }, mesaj);
  };
  const corecteaza = (text: string, apoi?: () => void) => fa(async () => {
    // mesajul spune ce s-a întâmplat, nu ce credea fereastra: serverul poate să nu fi avut ce opri
    if (!inTur) { await api.promptAgent(sid, handle, text); ctx.toast(`Trimis direct lui «${handle}».`); return; }
    const oprit = await api.correctAgent(sid, handle, text);
    ctx.toast(oprit ? `Turul lui «${handle}» a fost oprit; corecția a plecat.` : `«${handle}» nu avea un tur de oprit; mesajul a plecat.`);
  }, undefined, apoi);
  const trimite = () => { const t = corectie.trim(); if (t) corecteaza(t, () => setCorectie("")); };

  return (
    <section className={"fer" + (stare === "asteapta" || stare === "verifica" ? " atentie" : "") + (mare ? " mare" : "")}
      aria-label={`Fereastra agentului ${handle}`}
      style={{ "--c": colorOf(snap, handle), order: mare ? -1 : loc } as React.CSSProperties}>
      <header className="fer-cap">
        <Avatar handle={handle} color={colorOf(snap, handle)} small />
        <button className="lucru-autor" title="Deschide agentul" onClick={() => ctx.openAgent?.(handle)}>{numeAfisat(snap, handle)}</button>
        <span className={"vchip " + ETICHETA[stare][1]}>{ETICHETA[stare][0]}</span>
        {a.turDe && <span className="note">tur din {rel(a.turDe)}</span>}
        <span className="sp" />
        {pct != null && <span className="note" title="Context ocupat">context {pct}%</span>}
        {memorie > 0 && <span className="fer-mem" title="Memoria folosită de agent și de tot ce a pornit">{memorie >= 1024 ? `${(memorie / 1024).toFixed(1)} GB` : `${memorie} MB`}</span>}
        <button className="ibtn" aria-pressed={mare} title={mare ? "Micșorează" : "Mărește fereastra"}
          aria-label={mare ? `Micșorează fereastra ${handle}` : `Mărește fereastra ${handle}`} onClick={onMare}>⤢</button>
      </header>
      <div className="fer-sarcina">
        {sarcina ? <button className="fer-link" onClick={() => ctx.openTask?.(sarcina.id)}><b>{sarcina.id}</b> {sarcina.title}</button>
          : <b>{a.task || "Fără sarcină preluată"}</b>}
        {pas && <span className="note">plan {plan.filter((s) => s.status === "completed").length}/{plan.length}: {pas.text}</span>}
      </div>
      {alerta && <div className="fer-alerta" role="status"><Icon name="alert" className="s14" /> {alerta}</div>}
      {/* column-reverse: rămâne lipit de linia cea mai nouă fără cod de derulare */}
      <div className="fer-corp" tabIndex={0} aria-label={`Activitatea lui ${handle}`} onClick={deschide}>
        <div>
          {linii.map((l) => (
            <div key={l.cheie} className={"fer-linie " + l.fel}>
              <time>{l.at ? new Date(l.at).toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" }) : ""}</time>
              {l.mesaj ? (
                <span className="fer-mesaj">
                  <button className="jump" data-jump={l.mesaj.n} title="Sari la mesaj în chat">#{l.mesaj.n}</button> în chat:
                  {/* salturile și copierea codului le prinde pagina (mdClick pe rădăcină) */}
                  <span className="mdtext" dangerouslySetInnerHTML={{ __html: html(l.mesaj.text) }} />
                </span>
              ) : <span>{l.text}{l.diff && <details><summary>modificarea</summary><pre className="diff-preview">{l.diff}</pre></details>}</span>}
            </div>
          ))}
          {inTur && live?.ganduri && !faraGandire && <div className="fer-linie gand viu"><time>acum</time><span>{live.ganduri.slice(-1200)}</span></div>}
          {inTur && live?.text && <div className="fer-linie text viu"><time>acum</time><span>{live.text.slice(-1600)}</span></div>}
          {!linii.length && !live && <div className="lucru-gol">Nimic de arătat încă.</div>}
        </div>
      </div>
      {perms.map((p) => (
        <div key={p.id} className="fer-alerta fer-perm">
          <span className="fer-cere">Cere voie: <b>{p.title}</b>{p.detail && <code className="cmd">{p.detail}</code>}</span>
          <button className="btn sm ok" onClick={() => ctx.act(() => api.decidePermission(sid, p.id, "allow_once"), "Permis o dată ✓")}>Permite o dată</button>
          <button className="btn sm bad" onClick={() => ctx.act(() => api.decidePermission(sid, p.id, "reject_once"), "Refuzat.")}>Refuză</button>
        </div>
      ))}
      <footer className="fer-jos">
        <div className="fer-rapide">
          {inTur && <button className="btn sm" disabled={busy} title="Oprește turul curent"
            onClick={() => fa(() => api.cancelAgent(sid, handle), "Anulare cerută.")}><Icon name="stop" className="s14" />Stop</button>}
          {RAPIDE.map(([eticheta, text]) => (inTur && !busy
            // în plin tur, butonul îl oprește: a doua apăsare confirmă
            ? <ButonConfirmat key={eticheta} className="btn sm" eticheta="Oprești turul?" title={"Oprește turul și trimite: " + text}
              onConfirm={() => corecteaza(text)}>{eticheta}</ButonConfirmat>
            : <button key={eticheta} className="btn sm" disabled={busy} title={"Trimite: " + text}
              onClick={() => corecteaza(text)}>{eticheta}</button>
          ))}
          {ctx.snap.consilier !== handle && <button className="btn sm" title="Cere consilierului o părere despre munca lui"
            onClick={() => ctx.openDialog(<SfatDialog ctx={ctx} despre={handle} />)}>Cere sfat</button>}
        </div>
        <div className="fer-scrie">
          <input className="inp" aria-label={`Corecție pentru ${handle}`} placeholder={inTur ? "Ce să corecteze…" : "Ce să facă…"}
            value={corectie} disabled={busy} onChange={(e) => setCorectie(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); trimite(); } }} />
          <button className="btn pri" disabled={busy || !corectie.trim()} onClick={trimite}>{inTur ? "Oprește și corectează" : "Trimite direct"}</button>
          {inTur && <button className="btn" disabled={busy || !corectie.trim()} title="Lasă turul să se termine, apoi trimite"
            onClick={() => fa(() => api.promptAgent(sid, handle, corectie.trim()), "Pus în coadă, după turul curent.", () => setCorectie(""))}>După tur</button>}
        </div>
      </footer>
    </section>
  );
}

/** Câte o fereastră pentru fiecare agent pornit; restul echipei pe un rând dedesubt. */
export function Ferestre({ ctx, detalii, faraGandire }: { ctx: ViewProps; detalii: Detalii; faraGandire: boolean }) {
  const { snap, sid } = ctx;
  const radacina = React.useRef<HTMLDivElement>(null);
  const [mare, setMare] = React.useState<string | null>(null);
  React.useEffect(() => { setMare(null); }, [sid]);
  const dezactivat = (h: string) => snap.participants.find((p) => p.handle === h)?.status === "eliminat";
  const vii = snap.agents.filter((a) => eViu(a) && !dezactivat(a.handle));
  const opriti = snap.agents.filter((a) => !eViu(a) && !dezactivat(a.handle));
  const terminal = snap.participants.filter((p) => p.kind === "agent" && p.status !== "eliminat" && !snap.agents.some((a) => a.handle === p.handle));
  const live = useLive(ctx, vii.some(eInTur), radacina);
  // cine te așteaptă stă primul, apoi cine lucrează
  const loc = (a: AgentInstance) => (snap.permissions.some((p) => p.handle === a.handle) || a.status.startsWith("asteapta") ? 0 : eInTur(a) ? 1 : 2);

  return (
    <div ref={radacina} className="ferestre-zona">
      <div className="ferestre">
        {/* așezarea se face din CSS: mutarea în pagină ar scoate cursorul din câmpul în care scrii */}
        {vii.map((a) => (
          <Fereastra key={sid + "/" + a.handle} loc={loc(a)} ctx={ctx} a={a} d={detalii[a.handle] || {}} live={live[a.handle]} faraGandire={faraGandire}
            mare={mare === a.handle} onMare={() => setMare(mare === a.handle ? null : a.handle)} />
        ))}
      </div>
      {!vii.length && <div className="lucru-gol">Niciun agent pornit de aplicație. Invită unul cu «+» de lângă echipă.</div>}
      {(opriti.length > 0 || terminal.length > 0) && (
        <div className="fer-restul" aria-label="Fără fereastră">
          {opriti.map((a) => (
            <span key={a.handle} className="fer-absent">
              <button className="lucru-autor" onClick={() => ctx.openAgent?.(a.handle)}>{a.handle}</button>
              <span className="note">{a.status === "oprit" ? "oprit" : a.status === "mort" ? "proces mort" : "eroare"}</span>
              <button className="btn sm" onClick={() => ctx.act(() => ctx.api.restartAgentContinue(sid, a.handle), "Agentul se repornește.")}>Repornește</button>
            </span>
          ))}
          {terminal.map((p) => (
            <span key={p.handle} className="fer-absent">
              <button className="lucru-autor" onClick={() => ctx.openAgent?.(p.handle)}>{p.handle}</button>
              <span className="note">în terminal{p.lastSeen ? ` · văzut ${rel(p.lastSeen)}` : ""}</span>
              <ButonConfirmat className="btn sm" title="Cere-i să verifice canalul (a doua apăsare confirmă)"
                onConfirm={() => ctx.act(() => ctx.api.nudge(sid, p.handle), "Notificat.")}>Notifică</ButonConfirmat>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** «Oprește tot»: anulează turul fiecărui agent care lucrează (nu oprește agenții). */
export function OpresteTot({ ctx }: { ctx: ViewProps }) {
  const inTur = ctx.snap.agents.filter(eInTur);
  if (!inTur.length) return null;
  return (
    <ButonConfirmat className="btn sm bad" title="Anulează turul fiecărui agent care lucrează (a doua apăsare confirmă)"
      onConfirm={() => ctx.act(async () => { for (const a of inTur) await ctx.api.cancelAgent(ctx.sid, a.handle); }, "Anulare cerută tuturor.")}>
      <Icon name="stop" className="s14" />Oprește tot</ButonConfirmat>
  );
}
