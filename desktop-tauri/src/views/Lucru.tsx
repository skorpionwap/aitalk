import React from "react";
import { ButonConfirmat } from "./Confirma";
import { fereastraTrecuta } from "../lib/cota";
import type { ViewProps } from "../components/context";
import type { AbsenceSummary, AgentInstance, Participant } from "../api/types";
import { Avatar, Icon, ST, STATUS_LABEL, colorOf, numeAfisat, progress } from "../components/ui";
import { EditGoalDialog, FreezeDialog, InviteAgentDialog, InviteTextDialog, RemoveParticipantDialog } from "../components/Dialogs";
import { AcumView, PermissionCards } from "./Acum";
import { AgentManage, AgentsView } from "./Agents";
import { rel } from "../lib/md";
import "../lucru.css";

/* «Acum & Echipa» (propunerea aprobată, #146): echipa stă o singură dată, în stânga; în dreapta,
   fluxul tuturor agenților, configurarea celui ales sau aplicațiile ACP. */

export type LucruMod = "flux" | "config" | "apps";

const FILE: [LucruMod, string][] = [
  ["flux", "Atenție & flux live"], ["config", "Configurare agent"], ["apps", "Aplicații ACP"],
];

type Grup = "asteapta" | "lucreaza" | "liber" | "oprit";
const GRUPURI: [Grup, string][] = [
  ["asteapta", "Te așteaptă"], ["lucreaza", "Lucrează"], ["liber", "Liberi"], ["oprit", "Opriți"],
];

interface Membru { handle: string; p?: Participant; a?: AgentInstance; grup: Grup; stare: string }

const eOprit = (a: AgentInstance) => a.status === "oprit" || a.status === "mort" || a.status === "eroare";

function echipa(ctx: ViewProps): Membru[] {
  const { snap } = ctx;
  const handles = [...new Set([
    ...snap.participants.filter((p) => p.kind !== "owner").map((p) => p.handle),
    ...snap.agents.map((a) => a.handle),
  ])];
  const cer = new Set([...snap.permissions, ...snap.elicitations].map((x) => x.handle));
  return handles.map((handle) => {
    const p = snap.participants.find((x) => x.handle === handle);
    const a = snap.agents.find((x) => x.handle === handle);
    let grup: Grup = "liber";
    let stare = a ? STATUS_LABEL[a.status] : p?.lastSeen ? `în terminal · văzut ${rel(p.lastSeen)}` : "în terminal";
    if (p?.status === "eliminat") { grup = "oprit"; stare = "dezactivat"; }
    else if (a && eOprit(a)) grup = "oprit";
    else if (cer.has(handle) || a?.status.startsWith("asteapta") || a?.status === "autentificare") grup = "asteapta";
    else if (a?.turDe || a?.status === "lucreaza") grup = "lucreaza";
    return { handle, p, a, grup, stare };
  });
}

export function LucruView({ ctx, mod, onMod, agent, onAgent }: {
  ctx: ViewProps; mod: LucruMod; onMod: (m: LucruMod) => void;
  agent: string | null; onAgent: (handle: string | null) => void;
}) {
  const { snap } = ctx;
  const membri = echipa(ctx);
  const ales = membri.find((m) => m.handle === agent) || null;
  const sel = ales || GRUPURI.flatMap(([g]) => membri.filter((m) => m.grup === g))[0] || null;
  const pr = progress(snap.tasks);
  const numar = (g: Grup) => membri.filter((m) => m.grup === g).length;
  // în flux, al doilea clic pe același agent scoate filtrul
  const alege = (handle: string) => onAgent(mod === "flux" && agent === handle ? null : handle);

  return (
    <div className="lucru" data-v="lucru">
      {mod !== "flux" && <Cereri ctx={ctx} />}

      <div className="vhead">
        <h1><Icon name="bolt" className="s20" />Acum &amp; Echipa</h1>
        <span className="sub">
          {numar("lucreaza")} lucrează · {numar("asteapta")} te așteaptă · {numar("liber")} liberi · {pr.done} din {pr.n} sarcini gata
        </span>
        <span className="sp" />
        <div className="seg-tabs" role="tablist" aria-label="Acum și Echipa">
          {FILE.map(([id, eticheta]) => (
            <button key={id} role="tab" aria-selected={mod === id} className={mod === id ? "on" : ""}
              onClick={() => onMod(id)}>{eticheta}</button>
          ))}
        </div>
        <button className="btn sm" onClick={() => ctx.openDialog(<EditGoalDialog ctx={ctx} />)}>
          <Icon name="edit" className="s14" />Scop &amp; fază</button>
        <button className={"btn sm " + (snap.freeze ? "bad" : "warn")} onClick={() => ctx.openDialog(<FreezeDialog ctx={ctx} />)}>
          <Icon name="lock" className="s14" />{snap.freeze ? "Deblochează build" : "Îngheață build"}</button>
      </div>

      <div className="lucru-doua">
        <div className="lucru-lista">
          {GRUPURI.map(([g, titlu]) => numar(g) > 0 && (
            <React.Fragment key={g}>
              <div className="lucru-grup lbl">{titlu} ({numar(g)})</div>
              {membri.filter((m) => m.grup === g).map((m) => {
                const sarcina = snap.tasks.find((t) => t.lane === m.handle
                  && (t.state === "in_lucru" || t.state === "blocaj" || t.state === "reluat"));
                return (
                  <button key={m.handle} className={`lucru-rand ${g}`}
                    aria-current={(mod === "flux" ? ales : sel)?.handle === m.handle}
                    onClick={() => alege(m.handle)}>
                    <Avatar handle={m.handle} color={colorOf(snap, m.handle)} small />
                    <span className="lucru-cine">
                      <b>{numeAfisat(snap, m.handle)}</b>
                      <span>{m.stare}</span>
                      <span>{sarcina ? `${sarcina.id} · ${sarcina.title}` : "fără sarcină în lucru"}</span>
                    </span>
                  </button>
                );
              })}
            </React.Fragment>
          ))}
          {!membri.length && <div className="lucru-gol">Încă niciun agent în sesiune.</div>}
          <button className="btn pri lucru-invita" onClick={() => ctx.openDialog(<InviteAgentDialog ctx={ctx} />)}>
            <Icon name="plus" className="s14" />Invită în echipă</button>
          <button className="btn lucru-invita" onClick={() => ctx.openDialog(<InviteTextDialog ctx={ctx} />)}>
            <Icon name="terminal" className="s14" />Invitație pentru terminal</button>
        </div>

        <div className="lucru-dreapta">
          {mod === "flux" && (
            <>
              <DeCandAiPlecatCard ctx={ctx} />
              <AcumView ctx={ctx} parte="atentie" />
              <Activitate ctx={ctx} cine={ales?.handle || ""} onCine={(h) => onAgent(h || null)} />
              <AcumView ctx={ctx} parte="rest" />
            </>
          )}
          {mod === "config" && (sel
            ? <Detaliu key={sel.handle} ctx={ctx} m={sel} />
            : <div className="lucru-gol">Invită un agent ca să-l configurezi.</div>)}
          {mod === "apps" && <AgentsView ctx={ctx} doarAplicatii />}
        </div>
      </div>
    </div>
  );
}

/** T3 (#192) — cardul «De când ai plecat»: apare o singură dată după o absență peste pragul
 *  din setări (`canal.absentaPragMin`, implicit 15 min); fiecare rând sare la sursă; la închidere
 *  nu revine până la următoarea absență. */
function DeCandAiPlecatCard({ ctx }: { ctx: ViewProps }) {
  const { sid } = ctx;
  const [summary, setSummary] = React.useState<AbsenceSummary | null>(null);
  const [deLaCheie, setDeLaCheie] = React.useState<string>("");

  React.useEffect(() => {
    let activ = true;
    const keyUltim = `canal.absentaUltim.${sid}`;
    const keyInchis = `canal.absentaInchis.${sid}`;
    const pragMin = Math.max(1, Number(localStorage.getItem("canal.absentaPragMin") || "15") || 15);
    const ultim = localStorage.getItem(keyUltim);
    const inchis = localStorage.getItem(keyInchis);

    if (!ultim) {
      localStorage.setItem(keyUltim, new Date().toISOString());
      return;
    }
    const tsUltim = Date.parse(ultim);
    if (Number.isNaN(tsUltim) || (Date.now() - tsUltim) < pragMin * 60_000 || inchis === ultim) {
      // cât owner-ul e prezent și activ (sub prag), actualizăm momentul ultimei prezențe
      const marcheazaPrezent = () => {
        if (document.visibilityState === "hidden") return;
        localStorage.setItem(keyUltim, new Date().toISOString());
      };
      const timer = window.setInterval(marcheazaPrezent, 60_000);
      window.addEventListener("pointerdown", marcheazaPrezent, { passive: true });
      window.addEventListener("keydown", marcheazaPrezent, { passive: true });
      return () => {
        window.clearInterval(timer);
        window.removeEventListener("pointerdown", marcheazaPrezent);
        window.removeEventListener("keydown", marcheazaPrezent);
      };
    }
    if (typeof ctx.api.getAbsenceSummary !== "function") return;
    ctx.api.getAbsenceSummary(sid, ultim)
      .then((res) => {
        if (!activ || !res) return;
        const total = res.decizii.length + res.sarciniTerminate.length + res.blocaje.length
          + res.permisiuni.length + res.livrariEsuate.length;
        if (total > 0) {
          setDeLaCheie(ultim);
          setSummary(res);
        }
      })
      .catch(() => { /* ruta backend poate lipsi temporar */ });
    return () => { activ = false; };
  }, [ctx.api, sid]);

  if (!summary) return null;

  const inchide = () => {
    if (deLaCheie) localStorage.setItem(`canal.absentaInchis.${sid}`, deLaCheie);
    localStorage.setItem(`canal.absentaUltim.${sid}`, new Date().toISOString());
    setSummary(null);
  };

  return (
    <section data-testid="de-cand-ai-plecat" aria-label="De când ai plecat"
      className="acard" style={{ marginBottom: 10, borderColor: "color-mix(in srgb,var(--a) 45%,var(--line))" }}>
      <div className="acard-h">
        <b>De când ai plecat</b>
        <span style={{ fontSize: 12, color: "var(--dim2)" }}>din {rel(summary.deLa)}</span>
        <button type="button" className="btn sm" data-testid="de-cand-ai-plecat-inchide"
          style={{ marginLeft: "auto" }} onClick={inchide}>✕ Închide</button>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
        {summary.decizii.map((d) => (
          <button key={`dec-${d.n}`} type="button" data-testid={`absenta-decizie-${d.n}`}
            className="btn ghost sm" style={{ justifyContent: "flex-start", textAlign: "left" }}
            onClick={() => ctx.jumpMsg(d.n)}>
            <span className="vb ok">decizie</span> #{d.n} ({d.de}): {d.text.slice(0, 120)}
          </button>
        ))}
        {summary.sarciniTerminate.map((t) => (
          <button key={`task-${t.id}`} type="button" data-testid={`absenta-sarcina-${t.id}`}
            className="btn ghost sm" style={{ justifyContent: "flex-start", textAlign: "left" }}
            onClick={() => ctx.goTab("tablou")}>
            <span className="vb ok">făcut</span> <b>{t.id}</b> {t.titlu}
            {t.dovada && <span style={{ color: "var(--dim2)" }}> — dovadă: {t.dovada.slice(0, 90)}</span>}
          </button>
        ))}
        {summary.blocaje.map((b, i) => (
          <button key={`blk-${b.n ?? b.task ?? i}`} type="button"
            data-testid={`absenta-blocaj-${b.n ?? b.task ?? i}`}
            className="btn ghost sm" style={{ justifyContent: "flex-start", textAlign: "left" }}
            onClick={() => (b.n ? ctx.jumpMsg(b.n) : ctx.goTab("tablou"))}>
            <span className="vb bad">blocaj</span> {b.n ? `#${b.n} ` : ""}({b.de}): {b.text.slice(0, 120)}
          </button>
        ))}
        {summary.permisiuni.map((p) => (
          <button key={`perm-${p.id}`} type="button" data-testid={`absenta-permisiune-${p.id}`}
            className="btn ghost sm" style={{ justifyContent: "flex-start", textAlign: "left" }}
            onClick={() => ctx.goTab("lucru")}>
            <span className="vb warn">permisiune{p.stare ? ` · ${p.stare}` : ""}</span> {p.handle}: {p.titlu}
          </button>
        ))}
        {summary.livrariEsuate.map((l) => (
          <button key={`liv-${l.n}-${l.handle}`} type="button" data-testid={`absenta-livrare-${l.n}-${l.handle}`}
            className="btn ghost sm" style={{ justifyContent: "flex-start", textAlign: "left" }}
            onClick={() => ctx.jumpMsg(l.n)}>
            <span className="vb bad">livrare eșuată</span> #{l.n} → {l.handle}
            {l.motiv ? ` (${l.motiv})` : ""}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Cererile agenților pe un singur rând: prima permisiune se decide direct, restul la «Toate». */
function Cereri({ ctx }: { ctx: ViewProps }) {
  const { snap, sid } = ctx;
  const [toate, setToate] = React.useState(false);
  const total = snap.permissions.length + snap.elicitations.length;
  if (!total) return null;
  const p = snap.permissions[0];
  const el = snap.elicitations[0];
  return (
    <>
      <div className="lucru-cerere" role="region" aria-label="Cereri de la agenți">
        <Icon name="shield" className="s14" />
        <b>{(p || el).handle} {p ? "cere voie" : "cere un răspuns"}</b>
        {p ? <code className="cmd" title={p.detail || p.title}>{p.detail || p.title}</code>
          : <span className="lucru-text" title={el.message}>{el.message}</span>}
        {p && (
          <>
            <button className="btn ok" title="Fără decizie în timp: refuz implicit" onClick={() => ctx.act(
              () => ctx.api.decidePermission(sid, p.id, "allow_once"), "Permis o dată ✓")}>Permite o dată</button>
            <button className="btn bad" onClick={() => ctx.act(
              () => ctx.api.decidePermission(sid, p.id, "reject_once"), "Refuzat.")}>Refuză</button>
          </>
        )}
        {(total > 1 || !p) && (
          <button className="btn" aria-expanded={toate} onClick={() => setToate(!toate)}>
            {toate ? "Strânge" : p ? `Toate (${total})` : total > 1 ? `Răspunde (${total})` : "Răspunde"}</button>
        )}
      </div>
      {toate && <PermissionCards ctx={ctx} />}
    </>
  );
}

type Fel = "gandire" | "actiune" | "plan" | "mesaj";
interface Linie { cheie: string; at: string; cine: string; fel: Fel; eticheta: string; text: string; diff?: string; viu?: boolean }

const FELURI: [Fel | "", string][] = [["", "Tot"], ["gandire", "Gândire"], ["actiune", "Unelte & diff"], ["plan", "Planuri"], ["mesaj", "Mesaje"]];

/** Textele lungi (comenzi, gândire) stau strânse; se desfac la cerere, în cutia lor cu derulare. */
function TextActivitate({ fel, text, diff }: { fel: Fel; text: string; diff?: string }) {
  const [tot, setTot] = React.useState(false);
  const comanda = fel === "actiune";
  const lung = text.length > (comanda ? 70 : 220) || text.split("\n").length > (comanda ? 1 : 3);
  return (
    <div className={fel === "gandire" ? "lucru-corp gand" : "lucru-corp"}>
      <div className={(comanda ? "cmd-linie" : "text-scurt") + (tot ? " tot" : "")}>{text}</div>
      {lung && (
        <button className="arata" aria-expanded={tot} onClick={() => setTot(!tot)}>{tot ? "Restrânge" : "Arată tot"}</button>
      )}
      {diff && <details><summary>modificarea</summary><pre className="diff-preview">{diff}</pre></details>}
    </div>
  );
}

/** O singură activitate pentru toți agenții, cea mai nouă sus: gândire, plan, unelte cu
 *  modificările lor, evenimente ACP și mesajele din canal. */
function Activitate({ ctx, cine, onCine }: {
  ctx: ViewProps; cine: string; onCine: (handle: string) => void;
}) {
  const { snap, sid } = ctx;
  const [detalii, setDetalii] = React.useState<Record<string, Partial<AgentInstance>>>({});
  const [fel, setFel] = React.useState<Fel | "">("");
  const [cate, setCate] = React.useState(40);

  React.useEffect(() => {
    let viu = true;
    Promise.all(snap.agents.map((a) => ctx.api.agentDetail(sid, a.handle)
      .then((d) => [a.handle, d] as const).catch(() => [a.handle, {}] as const)))
      .then((perechi) => { if (viu) setDetalii(Object.fromEntries(perechi)); });
    return () => { viu = false; };
  }, [ctx.api, sid, snap]);

  const linii: Linie[] = [];
  for (const a of snap.agents) {
    const d = detalii[a.handle];
    const gand = d?.thought || a.thought;
    if (a.turDe && !eOprit(a)) {
      linii.push({ cheie: "acum-" + a.handle, at: a.turDe, cine: a.handle, viu: true,
        fel: gand ? "gandire" : "actiune", eticheta: gand ? "gândește acum" : "în lucru",
        text: gand || a.unealta || "tur în curs" });
    }
    const plan = d?.plan?.length ? d.plan : a.plan;
    const pas = plan?.find((s) => s.status === "in_progress");
    if (pas && a.turDe) {
      linii.push({ cheie: "plan-" + a.handle, at: a.turDe, cine: a.handle, viu: true, fel: "plan",
        eticheta: `plan ${plan.filter((s) => s.status === "completed").length}/${plan.length}`, text: pas.text });
    }
    for (const t of d?.toolCalls?.length ? d.toolCalls : a.toolCalls || []) {
      linii.push({ cheie: `u-${a.handle}-${t.id}`, at: t.at, cine: a.handle, fel: "actiune",
        eticheta: t.status === "failed" ? "eșuat" : t.status === "in_progress" ? "rulează" : "unealtă",
        text: t.location ? `${t.title} — ${t.location}` : t.title,
        diff: t.diff ? `${t.diff.path}  +${t.diff.added} −${t.diff.removed}\n${t.diff.preview}` : undefined });
    }
    for (const e of d?.events?.length ? d.events : a.events || []) {
      linii.push({ cheie: `e-${a.handle}-${e.id}`, at: e.at, cine: a.handle,
        fel: e.type === "gandire" ? "gandire" : "actiune",
        eticheta: e.type === "gandire" ? "gândire" : e.type.replace(/_/g, " "), text: e.text });
    }
  }
  for (const m of snap.messages.filter((x) => snap.participants.some((p) => p.handle === x.from && p.kind !== "owner")).slice(-30)) {
    linii.push({ cheie: "m" + m.n, at: m.at, cine: m.from, fel: "mesaj", eticheta: `mesaj #${m.n}`,
      text: m.text.split("\n")[0].slice(0, 200) });
  }

  const autori = [...new Set(linii.map((l) => l.cine))].sort();
  const alese = linii.filter((l) => (!cine || l.cine === cine) && (!fel || l.fel === fel))
    .sort((x, y) => Number(!!y.viu) - Number(!!x.viu) || String(y.at).localeCompare(String(x.at)));

  return (
    <section className="lucru-activitate" aria-label="Activitatea echipei">
      <div className="lucru-activitate-cap">
        <h2><span className="puls" />Flux live — toți agenții</h2>
        <span className="sp" />
        <div className="chips" role="group" aria-label="Agentul arătat">
          <button className={`chip${cine ? "" : " on"}`} aria-pressed={!cine} onClick={() => onCine("")}>Toți</button>
          {[...new Set([...autori, ...(cine ? [cine] : [])])].map((h) => (
            <button key={h} className={`chip${cine === h ? " on" : ""}`} aria-pressed={cine === h}
              onClick={() => onCine(h)}>{numeAfisat(snap, h)}</button>
          ))}
        </div>
        <div className="chips" role="group" aria-label="Felul activității">
          {FELURI.map(([id, eticheta]) => (
            <button key={id} className={`chip${fel === id ? " on" : ""}`} aria-pressed={fel === id}
              onClick={() => setFel(id)}>{eticheta}</button>
          ))}
        </div>
      </div>
      {alese.slice(0, cate).map((l) => (
        <div key={l.cheie} className={"lucru-linie lucru-card " + l.fel + (l.viu ? " viu" : "")}
          style={{ "--c": colorOf(snap, l.cine) } as React.CSSProperties}>
          <div className="lucru-card-cap">
            <Avatar handle={l.cine} color={colorOf(snap, l.cine)} small />
            <b className="lucru-autor">{numeAfisat(snap, l.cine)}</b>
            <span className="vb">{l.eticheta}</span>
            <time className="lucru-cand">{rel(l.at)}</time>
          </div>
          <TextActivitate fel={l.fel} text={l.text} diff={l.diff} />
        </div>
      ))}
      {!alese.length && <div className="lucru-gol">Nicio activitate pe ce ai ales.</div>}
      {alese.length > cate && (
        <button className="btn lucru-invita" onClick={() => setCate(cate + 40)}>Arată mai multe ({alese.length - cate})</button>
      )}
    </section>
  );
}

function Detaliu({ ctx, m }: { ctx: ViewProps; m: Membru }) {
  const { snap, sid } = ctx;
  const { handle, p, a } = m;
  const dezactivat = p?.status === "eliminat";
  const viu = !!a && !eOprit(a);
  const necitite = p ? snap.messages.filter((x) => x.n > (p.lastReadN || 0) && x.from !== handle).length : 0;
  const context = a?.usage.contextUsed != null && a.usage.contextSize
    ? Math.round((a.usage.contextUsed / a.usage.contextSize) * 100) : null;

  return (
    <div className="lucru-detaliu" role="region" aria-label={`Detalii ${handle}`}>
      <div className="lucru-cap">
        <Avatar handle={handle} color={colorOf(snap, handle)} />
        <div style={{ minWidth: 0 }}>
          <b>{numeAfisat(snap, handle)}</b> <span className={"vb " + (m.grup === "asteapta" ? "warn" : m.grup === "lucreaza" ? "ok" : "")}>{m.stare}</span>
          <div className="lucru-fapte">
            {[a?.appName, a?.model, p?.role, context != null ? `context ${context}%` : "",
              necitite ? `${necitite} necitite` : ""].filter(Boolean).join(" · ")}
          </div>
          {(a?.cota?.ferestre || []).map((f) => (
            <span key={f.id} className={"vb " + (!fereastraTrecuta(f.reset) && f.procent != null && f.procent >= 80 ? "warn" : "")}>
              {f.eticheta}: {fereastraTrecuta(f.reset) ? "reînnoită" : f.procent == null ? "?" : Math.round(f.procent) + "%"}
            </span>
          ))}
        </div>
      </div>

      <div className="lucru-actiuni">
        <button className="btn" title="Notifică să verifice canalul"
          onClick={() => ctx.act(() => ctx.api.nudge(sid, handle), "Notificat.")}><Icon name="bell" className="s14" />Notifică</button>
        {!a && necitite > 0 && !dezactivat && (
          <button className="btn" title="Text de lipit în terminalul agentului, ca să continue"
            onClick={() => navigator.clipboard.writeText(
              `Ai ${necitite} mesaje necitite în canalul sesiunii. Rulează: canal prinde --sesiune ${sid} --de ${handle} — apoi continuă ce ai de făcut.`)
              .then(() => ctx.toast("Text copiat — lipește-l în terminalul agentului."))
              .catch(() => ctx.toast("Nu pot copia automat."))}><Icon name="copy" className="s14" />Copiază continuarea</button>
        )}
        {p?.kind === "agent" && (
          <>
            <button className="btn" onClick={() => ctx.act(
              () => ctx.api.setSecretar(sid, snap.secretar === handle ? "" : handle),
              snap.secretar === handle ? "Secretarul a fost scos." : "Secretar desemnat.")}>
              <Icon name="star" className="s14" />{snap.secretar === handle ? "Scoate secretarul" : "Fă-l secretar"}</button>
            {snap.secretar !== handle && (
              <button className="btn" title="Desemnează secretar și trece ceilalți agenți ACP pe «doar când e chemat»"
                onClick={() => ctx.act(
                  () => ctx.api.setSecretar(sid, handle, true),
                  "Secretar desemnat; ceilalți agenți au fost trecuți pe «doar când e chemat».")}>
                <Icon name="star" className="s14" />Secretar + restul «chemat»</button>
            )}
          </>
        )}
        {viu && (
          <>
            <button className="btn" onClick={() => ctx.act(() => ctx.api.cancelAgent(sid, handle), "Anulare cerută.")}>
              <Icon name="stop" className="s14" />Anulează turul</button>
            <ButonConfirmat className="btn bad" onConfirm={() => ctx.act(() => ctx.api.stopAgent(sid, handle), `«${handle}» oprit (procesul s-a încheiat).`)}>
              <Icon name="power" className="s14" />Oprește</ButonConfirmat>
          </>
        )}
        {a && !viu && (
          <button className="btn pri" onClick={() => ctx.act(() => ctx.api.restartAgentContinue(sid, handle),
            "Agentul se repornește și își reia conversația; dacă nu poate, pornește una nouă și te anunță în chat.")}><Icon name="refresh" className="s14" />Repornește</button>
        )}
        {p && (
          <>
            <button className="btn" onClick={() => ctx.act(
              () => ctx.api.setParticipantStatus(sid, handle, dezactivat ? "activ" : "eliminat"), "Status actualizat.")}>
              <Icon name={dezactivat ? "play" : "pause"} className="s14" />{dezactivat ? "Reactivează" : "Dezactivează"}</button>
            <button className="btn bad" onClick={() => ctx.openDialog(<RemoveParticipantDialog ctx={ctx} handle={handle} />)}>
              <Icon name="trash" className="s14" />Elimină</button>
          </>
        )}
      </div>

      <div className="lbl lucru-subtitlu">Sarcini</div>
      {snap.tasks.filter((t) => t.lane === handle).map((t) => (
        <button key={t.id} className="lucru-linie" onClick={() => ctx.goTab("tablou")}>
          <span className="vb">{t.id}</span><span className="lucru-corp">{t.title}</span>
          <span className="lucru-cand">{(ST[t.state] || ST.preluata).label}</span>
        </button>
      ))}
      {!snap.tasks.some((t) => t.lane === handle) && <div className="lucru-gol">Nicio sarcină.</div>}

      <div className="lbl lucru-subtitlu">Configurare</div>
      {a
        ? <AgentManage ctx={ctx} agent={a} key={a.handle} faraOprire />
        : <div className="lucru-gol">Agent pornit din terminal: nu are setări care pot fi schimbate de aici.</div>}
    </div>
  );
}
