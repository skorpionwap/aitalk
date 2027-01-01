import React from "react";
import { ButonConfirmat } from "./Confirma";
import { AnunturiAgent, TerminaleAgent } from "./TerminaleAgent";
import type { CtxMenuItem, ViewProps } from "../components/context";
import type { AgentInstance, AgentSessionInfo, BilantReport, Participant } from "../api/types";
import { PERMISSION_MODES, budgetFraction, budgetLevel } from "../api/types";
import { Avatar, Icon, ST, STATUS_LABEL, colorOf, numeAfisat } from "../components/ui";
import { InviteAgentDialog, RemoveParticipantDialog, TransferDialog } from "../components/Dialogs";
import { Sertar } from "../components/Sertar";
import { EchipaSalvataBara, SfatDialog } from "../components/Sfat";
import { cotePeProvider, fereastraTrecuta } from "../lib/cota";
import { rel } from "../lib/md";

/* Pagina «Echipa»: fiecare membru pe un rând (agenți porniți de aplicație și participanți din
   terminal), cu faptele lui; sertarul agentului strânge tot ce ține de el. A doua filă: aplicațiile
   ACP descoperite. Dedesubt: cota abonamentelor, costul și bilanțul sesiunii. */

const fmtTok = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M`
  : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(n);

const ACTIV_STATUS = new Set(["liber", "lucreaza", "asteapta-permisiune", "asteapta-raspuns"]);
const TASK_PRIO: Record<string, number> = { in_lucru: 0, blocaj: 1, de_verificat: 2, preluata: 3 };

export function trezireText(a: AgentInstance): string {
  if (a.preset === "ollama") return "doar la mențiune";
  const t = String(a.trezire || "mereu");
  if (t === "chemat") return "doar când e chemat";
  if (t === "dirijat") return "dirijat";
  return "la orice mesaj";
}

function sarcinaActiva(tasks: ViewProps["snap"]["tasks"], handle: string) {
  const cands = tasks.filter((t) => t.lane === handle && t.state in TASK_PRIO);
  cands.sort((x, y) => (TASK_PRIO[x.state] ?? 9) - (TASK_PRIO[y.state] ?? 9));
  return cands[0] || null;
}

function cotaText(a: AgentInstance): string {
  const f = a.cota?.ferestre?.find((x) => x.procent != null) || a.cota?.ferestre?.[0];
  if (!f) return "cotă: neraportată";
  const pct = f.procent != null ? `${f.procent}%` : "—";
  return `cotă: ${pct}${f.reset ? ` (reset ${rel(f.reset)})` : ""}`;
}

/** Ferestrele de cotă ale unui agent, cu ora la care se reiau. */
function CotaAgent({ a }: { a: AgentInstance }) {
  return (
    <>
      {(a.cota?.ferestre || []).map((f) => {
        const trecut = fereastraTrecuta(f.reset);
        const pr = trecut ? null : f.procent;
        const cls = pr == null ? "" : pr >= 95 ? "bad" : pr >= 80 ? "warn" : "ok";
        const cand = f.reset ? new Date(f.reset) : null;
        // altă zi decât azi: ora singură ar înșela, arătăm și ziua
        const resetOra = cand ? (cand.toDateString() === new Date().toDateString() ? "" : cand.toLocaleDateString("ro-RO", { weekday: "short" }) + " ")
          + cand.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
        return (
          <span key={f.id} className={`vb ${cls}`}
            title={`Fereastră „${f.eticheta}”: ${pr == null ? "?" : Math.round(pr) + "% folosit"}${resetOra ? ` · se reia la ${resetOra}` : ""}. Date de la adaptorul agentului.`}>
            ⏳ {f.eticheta}: {trecut ? "reînnoită" : pr == null ? "?" : Math.round(pr) + "%"}{!trecut && resetOra ? ` · se reia ${resetOra}` : ""}
          </span>
        );
      })}
    </>
  );
}

export interface Membru { handle: string; p?: Participant; a?: AgentInstance; stare: string; ton: "ok" | "warn" | "bad" | ""; loc: number; necitite: number }

/** Toți cei din echipă o singură dată: întâi cine te așteaptă, apoi cine lucrează, liberii, opriții. */
export function echipa(snap: ViewProps["snap"]): Membru[] {
  const handles = [...new Set([
    ...snap.participants.filter((p) => p.kind !== "owner").map((p) => p.handle),
    ...snap.agents.map((a) => a.handle),
  ])];
  const cer = new Set([...snap.permissions, ...snap.elicitations].map((x) => x.handle));
  return handles.map((handle): Membru => {
    const p = snap.participants.find((x) => x.handle === handle);
    const a = snap.agents.find((x) => x.handle === handle);
    let ton: Membru["ton"] = "";
    let loc = 2;
    let stare = a ? STATUS_LABEL[a.status] : p?.lastSeen ? `în terminal · văzut ${rel(p.lastSeen)}` : "în terminal";
    if (p?.status === "eliminat") { stare = "dezactivat"; loc = 3; }
    else if (a && (a.status === "oprit" || a.status === "mort" || a.status === "eroare")) { loc = 3; ton = a.status === "oprit" ? "" : "bad"; }
    else if (cer.has(handle) || a?.status.startsWith("asteapta") || a?.status === "autentificare") { loc = 0; ton = "warn"; }
    else if (a?.turDe || a?.status === "lucreaza") { loc = 1; ton = "ok"; }
    const necitite = p ? snap.messages.filter((m) => m.n > (p.lastReadN || 0) && m.from !== handle).length : 0;
    return { handle, p, a, stare, ton, loc, necitite };
  }).sort((x, y) => x.loc - y.loc);
}

const textContinuare = (sid: string, handle: string, n: number) =>
  `Ai ${n} mesaje necitite în canalul sesiunii. Rulează: canal prinde --sesiune ${sid} --de ${handle} — apoi continuă ce ai de făcut.`;

const copiazaContinuarea = (ctx: ViewProps, m: Membru) => navigator.clipboard
  .writeText(textContinuare(ctx.sid, m.handle, m.necitite))
  .then(() => ctx.toast("Text copiat — lipește-l în terminalul agentului."))
  .catch(() => ctx.toast("Nu pot copia automat."));

/** Acțiunile unui membru, aceleași în meniul rândului din tabel și în meniul avatarului de sus. */
export function actiuniMembru(ctx: ViewProps, m: Membru): (CtxMenuItem | "---")[] {
  const { snap, sid } = ctx;
  const { handle, p, a } = m;
  const dezactivat = p?.status === "eliminat";
  const viu = !!a && ACTIV_STATUS.has(a.status);
  return [
    { label: "Gestionează", icon: "sliders", fn: () => ctx.openAgent?.(handle) },
    { label: "Notifică să verifice canalul", icon: "bell", fn: () => ctx.act(() => ctx.api.nudge(sid, handle), "Notificat.") },
    ...(p?.kind === "agent" ? [
      { icon: "star", label: snap.secretar === handle ? "Scoate secretarul" : "Fă-l secretar",
        fn: () => ctx.act(() => ctx.api.setSecretar(sid, snap.secretar === handle ? "" : handle),
          snap.secretar === handle ? "Secretarul a fost scos." : "Secretar desemnat.") },
      ...(snap.secretar !== handle ? [{ icon: "star", label: "Secretar + restul «chemat»",
        fn: () => ctx.act(() => ctx.api.setSecretar(sid, handle, true),
          "Secretar desemnat; ceilalți agenți au fost trecuți pe «doar când e chemat».") }] : []),
      { icon: "users", label: snap.consilier === handle ? "Scoate consilierul" : "Fă-l consilier",
        fn: () => ctx.act(() => ctx.api.setConsilier(sid, snap.consilier === handle ? "" : handle),
          snap.consilier === handle ? "Consilierul a fost scos." : "Consilier ales.") },
      ...(a && snap.consilier !== handle ? [{ icon: "bell", label: "Cere sfat…",
        fn: () => ctx.openDialog(<SfatDialog ctx={ctx} despre={handle} />) }] : []),
    ] : []),
    ...(viu ? [{ label: "Anulează turul curent", icon: "stop", fn: () => ctx.act(() => ctx.api.cancelAgent(sid, handle), "Anulare cerută.") }] : []),
    ...(a ? [{ label: "Transferă contextul", icon: "users", fn: () => ctx.openDialog(<TransferDialog ctx={ctx} from={handle} />) }] : []),
    ...(p ? [{ icon: dezactivat ? "play" : "pause", label: dezactivat ? "Reactivează" : "Dezactivează", fn: () => ctx.act(
      () => ctx.api.setParticipantStatus(sid, handle, dezactivat ? "activ" : "eliminat"), "Status actualizat.") }] : []),
    ...(viu ? [{ label: "Oprește agentul…", icon: "power", danger: true, fn: () => ctx.openAgent?.(handle) }] : []),
    ...(p ? ["---" as const, { label: "Elimină definitiv", icon: "trash", danger: true,
      fn: () => ctx.openDialog(<RemoveParticipantDialog ctx={ctx} handle={handle} />) }] : []),
  ];
}

export type FilaEchipa = "agenti" | "aplicatii";

export function AgentsView({ ctx, fila = "agenti", onFila }: {
  ctx: ViewProps; fila?: FilaEchipa; onFila?: (f: FilaEchipa) => void;
}) {
  const { snap } = ctx;
  const [local, setLocal] = React.useState<FilaEchipa>(fila);
  React.useEffect(() => { setLocal(fila); }, [fila]);
  const tab = onFila ? fila : local;
  const alege = (f: FilaEchipa) => { setLocal(f); onFila?.(f); };
  const membri = echipa(snap);
  const porniti = snap.agents.filter((a) => ACTIV_STATUS.has(a.status)).length;
  const externi = membri.filter((m) => !m.a).length;

  return (
    <div className="view on pagina lat" data-v="agenti">
      <div className="cap">
        <h1>Echipa</h1>
        <span className="sub">{porniti} porniți de aplicație{externi ? ` · ${externi} din terminal` : ""}</span>
        <span className="sp" />
        <div className="seg-tabs" role="tablist" aria-label="Echipa">
          {([["agenti", "Agenți"], ["aplicatii", "Aplicații"]] as const).map(([id, et]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => alege(id)}>{et}</button>
          ))}
        </div>
      </div>
      {tab === "aplicatii" ? <Aplicatii ctx={ctx} /> : (
        <>
          {(snap.consultantUltimContact || snap.participants.some((p) => p.handle === "consilier-web" && p.status !== "eliminat")) && (
            <div data-testid="consultant-web-contact" className="item">
              <div className="itmain">
                <div className="ithead">
                  <b>🌐 Consilier Web (extensie Chrome)</b>
                  <span className={`vb ${snap.consultantUltimContact ? "ok" : "warn"}`}>
                    ultimul contact: {snap.consultantUltimContact ? rel(snap.consultantUltimContact) : "fără contact recent"}
                  </span>
                </div>
              </div>
            </div>
          )}
          <EchipaSalvataBara ctx={ctx} />
          <Tabel ctx={ctx} membri={membri} />
          <Cote ctx={ctx} />
          <Costuri ctx={ctx} />
          <BilantPanel ctx={ctx} />
        </>
      )}
    </div>
  );
}

function Tabel({ ctx, membri }: { ctx: ViewProps; membri: Membru[] }) {
  const { snap } = ctx;
  if (!membri.length) {
    return <div className="empty">Niciun agent în sesiune. Invită unul — primește invitația tipizată ca prim prompt, cu contractul, rolul și modul alese.</div>;
  }
  return (
    <div className="kard tabel-wrap">
      <table className="tabel-echipa">
        <thead><tr><th>Agent</th><th>Stare · sarcină</th><th>Context ocupat</th><th>Buget</th><th>Cost</th><th><span className="sr-only">Acțiuni</span></th></tr></thead>
        <tbody>
          {membri.map((m) => <Rand key={m.handle} ctx={ctx} m={m} secretar={snap.secretar === m.handle} />)}
        </tbody>
      </table>
    </div>
  );
}

function Rand({ ctx, m, secretar }: { ctx: ViewProps; m: Membru; secretar: boolean }) {
  const { snap, sid } = ctx;
  const { handle, p, a } = m;
  const tAct = sarcinaActiva(snap.tasks, handle);
  const contactRaw = a?.ultimContact || a?.turDe || p?.lastSeen;
  const context = a?.usage.contextUsed != null
    ? `context ${fmtTok(a.usage.contextUsed)}${a.usage.contextSize ? `/${fmtTok(a.usage.contextSize)}` : ""} tokeni`
    : "context neraportat";
  const pctCtx = a?.usage.contextUsed != null && a.usage.contextSize
    ? Math.round((a.usage.contextUsed / a.usage.contextSize) * 100) : null;
  const frac = a ? budgetFraction(a) : null;
  const lvl = a ? budgetLevel(a) : "ok";
  const ageMin = p?.lastSeen ? (Date.now() - new Date(p.lastSeen).getTime()) / 60000 : 999;
  const rolText = [a ? [a.appName, a.model].filter(Boolean).join(" · ") : "terminal", p?.role || a?.role || ""].filter(Boolean).join(" · ");
  return (
    <tr className={p?.status === "eliminat" ? "dim" : undefined} data-agent={handle}
      onContextMenu={(e) => ctx.ctxMenu(e, handle, actiuniMembru(ctx, m))}>
      <td className="c-cine">
        <button className="cine" title="Deschide agentul" onClick={() => ctx.openAgent?.(handle)}>
          <Avatar handle={handle} color={colorOf(snap, handle)} />
          <span>
            <b style={{ color: colorOf(snap, handle) }}>{numeAfisat(snap, handle)}</b>
            <small title={rolText}>{rolText}</small>
          </span>
        </button>
      </td>
      <td className="c-stare">
        <div className="etichete">
          <span className={"vchip " + m.ton}>{m.stare}</span>
          {secretar && <span className="vb ok" title="Secretarul sesiunii: răspunde primul la întrebările simple, notează decizii">⭐ secretar</span>}
          {snap.consilier === handle && <span className="vb ok" title="Consilierul sesiunii: agentului acestuia i se cere sfat">🧭 consilier</span>}
          {m.necitite > 0 && <span className="vb warn">{m.necitite} necitite</span>}
          {a?.turDe && (
            <span className="vb" title={`Tur pornit ${rel(a.turDe)}${a.unealta ? ` · unealtă: ${a.unealta}` : ""}`}>
              <Icon name="refresh" className="s14" /> tur în curs · {rel(a.turDe)}{a.unealta ? ` · ${a.unealta.slice(0, 40)}` : ""}</span>
          )}
          {!a?.turDe && a?.ultimContact && <span className="vb" title={`Ultimul semn: ${a.ultimContact}`}>ultim semn {rel(a.ultimContact)}</span>}
          {a && <CotaAgent a={a} />}
          {p?.status !== "eliminat" && m.necitite > 0 && !a && ageMin >= 2 && (
            <>
              <span className="vb" title="Client fără hook activ sau inactiv — folosește canal_sync / canal asteapta">⏳ așteaptă sync</span>
              <button className="btn sm" title="Copiază textul de lipit în terminalul agentului, ca să continue"
                onClick={() => copiazaContinuarea(ctx, m)}><Icon name="copy" className="s14" /> copiază continuarea</button>
            </>
          )}
        </div>
        {a ? (
          <div className="rsv" data-testid={`gata-de-lucru-${handle}`} title="fapte curente (fără stări deduse)">
            {ACTIV_STATUS.has(a.status) ? "conectat" : `neconectat (${STATUS_LABEL[a.status] || a.status})`}
            {" · "}trezire: {trezireText(a)} · {contactRaw ? `ultim contact ${rel(contactRaw)}` : "ultim contact: —"}
            {" · "}sarcină: {tAct ? `${tAct.id} (${tAct.state})` : "niciuna"} · {context} · {cotaText(a)}
          </div>
        ) : (
          <div className="rsv">{tAct ? `sarcină: ${tAct.id} — ${tAct.title}` : "fără sarcină în lucru"}</div>
        )}
        {a && (
          <div className="rsv" title="mod și consum">
            acces: {PERMISSION_MODES.find((x) => x.id === a.permissionMode)?.label || a.permissionMode || "Întreabă"}
            {a.cwd ? ` · ${a.cwd}` : ""}{a.startedAt ? ` · pornit ${rel(a.startedAt)}` : ""}
          </div>
        )}
        {a?.task && <div className="rsv sarcina-agent">{a.task}</div>}
      </td>
      <td className="c-ctx" data-et="Context">
        {pctCtx != null ? (
          <>
            <div className="bara"><i className={lvl === "depasit" ? "bad" : lvl === "atentie" ? "warn" : undefined} style={{ width: `${Math.min(100, pctCtx)}%` }} /></div>
            <small>{pctCtx}% · tokeni în context acum</small>
          </>
        ) : <small>{a ? "context neraportat încă" : "—"}</small>}
      </td>
      <td className="c-buget" data-et="Buget">
        {frac !== null ? (
          <span className={`vchip ${lvl === "ok" ? "ok" : lvl === "atentie" ? "warn" : "bad"}`} title={a?.budgetWarning || undefined}>
            {Math.round(frac * 100)}% din buget
            {/* cu avertisment de la nucleu, explicația stă o singură dată, dedesubt */}
            {!a?.budgetWarning && lvl === "atentie" && " — pragul de 80% depășit"}
            {!a?.budgetWarning && lvl === "depasit" && " — buget depășit (100%+)"}
          </span>
        ) : <small>—</small>}
        {a?.budgetWarning && <div className="rsv buget-nota">⚠ {a.budgetWarning}</div>}
      </td>
      <td className="c-cost mono" data-et="Cost">{a?.usage.costUsd != null ? `$${a.usage.costUsd.toFixed(2)}` : "—"}</td>
      <td className="c-act">
        {a && (a.status === "oprit" || a.status === "mort" || a.status === "eroare") && p?.status !== "eliminat" && (
          <button className="btn sm pri" title="Pornește agentul cu alegerile salvate și îi redă contextul canalului"
            onClick={() => ctx.act(() => ctx.api.restartAgentContinue(sid, handle),
              "Agentul se repornește și își reia conversația; dacă nu poate, pornește una nouă și te anunță în chat.")}>
            <Icon name="refresh" className="s14" />Repornește</button>
        )}
        <button className="btn ghost sm" title="Notifică să verifice canalul" aria-label={`Notifică ${handle}`}
          onClick={() => ctx.act(() => ctx.api.nudge(sid, handle), "Notificat.")}><Icon name="bell" className="s14" /></button>
        <button className="btn sm" aria-label={`Configurație pentru ${handle}`} onClick={() => ctx.openAgent?.(handle)}>Gestionează</button>
        {a && ACTIV_STATUS.has(a.status) && (
          <ButonConfirmat className="btn sm ghost bad" ariaLabel={`Oprește ${handle}`} title="Închide sesiunea ACP și oprește supervizorul (a doua apăsare confirmă)"
            onConfirm={() => ctx.act(() => ctx.api.stopAgent(sid, handle), `«${handle}» oprit (procesul s-a încheiat).`)}>Oprește</ButonConfirmat>
        )}
      </td>
    </tr>
  );
}

/** Cota abonamentelor, pe furnizor. */
function Cote({ ctx }: { ctx: ViewProps }) {
  const cote = cotePeProvider(ctx.snap.agents);
  if (!cote.length) return null;
  return (
    <section className="cote" aria-label="Cota abonamentelor">
      <h2 className="cote-h">Cota abonamentelor</h2>
      <div className="cote-grid">
        {cote.map((p) => (
          <div className="cota-card" key={p.preset}>
            <div className="cota-nume">{p.nume}{p.agenti.length > 0 && <span className="cnt"> · {p.agenti.join(", ")}</span>}</div>
            {p.ferestre.map((f) => {
              const trecut = f.stare === "reinnoita";
              const cand = f.reset ? new Date(f.reset) : null;
              const candTxt = cand ? (cand.toDateString() === new Date().toDateString() ? "" : cand.toLocaleDateString("ro-RO", { weekday: "short" }) + " ")
                + cand.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
              const pr = f.procent;
              const cls = trecut || pr == null ? "" : pr >= 95 ? "bad" : pr >= 80 ? "warn" : "ok";
              return (
                <div className="cota-rand" key={f.id}>
                  <div className="cota-sus"><span>{f.eticheta}</span>
                    <b className={cls}>{trecut ? "reînnoită" : pr == null ? "?" : Math.round(pr) + "%"}</b></div>
                  {!trecut && pr != null && <div className="cota-bara"><i className={cls} style={{ width: Math.min(100, pr) + "%" }} /></div>}
                  <div className="cota-jos">
                    {trecut ? "Fereastra s-a reînnoit; valoarea nouă apare după următorul răspuns al agentului."
                      : candTxt ? `se reia ${candTxt}` : ""}
                    {" · "}văzut {rel(f.vazutLa)}{f.de ? ` de la ${f.de}` : ""}
                  </div>
                </div>
              );
            })}
            {p.mesaj && <div className="cota-msg">{p.mesaj}</div>}
          </div>
        ))}
      </div>
    </section>
  );
}

function Costuri({ ctx }: { ctx: ViewProps }) {
  const { agents } = ctx.snap;
  const total = agents.reduce((s, a) => s + (a.usage.costUsd || 0), 0);
  const peste80 = agents.filter((a) => (budgetFraction(a) ?? 0) >= 0.8).length;
  return (
    <p className="nota-cost">
      <b>Cost total raportat: ${total.toFixed(2)}</b> (cumulat în sesiune) · {peste80} peste pragul de 80%.
      Tokenii afișați sunt ocuparea curentă a ferestrei de context, așa cum o raportează agentul,
      nu consum cumulat. Procentul de buget e calculat de nucleu din ocuparea curentă raportată la
      bugetul din contract. Avertizare automată la 80% și 100% — oprirea rămâne decizia ta.
    </p>
  );
}

/** C5 (#204, #214, #220) — «Bilanț»: unelte, erori, tăceri, surse acoperite/neacoperite. */
function BilantPanel({ ctx }: { ctx: ViewProps }) {
  const [data, setData] = React.useState<BilantReport | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const incarca = () => {
    if (typeof ctx.api.getBilant !== "function") return;
    setBusy(true); setErr("");
    ctx.api.getBilant(ctx.sid)
      .then((r) => setData(r))
      .catch((e) => setErr((e as Error).message))
      .finally(() => setBusy(false));
  };
  return (
    <section data-testid="bilant-panel" aria-label="Bilanț sesiune" className="bilant">
      <div className="pg-sec">
        <h2>Bilanț sesiune (unelte &amp; livrări)</h2>
        <button type="button" className="btn sm" data-testid="bilant-incarca" disabled={busy} onClick={incarca}>
          {busy ? "Se încarcă…" : data ? "↻ Actualizează bilanț" : "Încarcă bilanț"}
        </button>
      </div>
      {err && <div className="vb bad" role="alert">{err}</div>}
      {data && (
        <div className="kard">
          <div className="etichete">
            <span><b>Erori:</b> {data.erori}
              {(data.eroriUnelte != null || data.livrariEsuate != null) && (
                <span className="note"> (unelte: {data.eroriUnelte ?? 0}, livrări eșuate: {data.livrariEsuate ?? 0})</span>
              )}
            </span>
            <span><b>Tăceri din livrări:</b> {data.tacPeLivrari != null ? `${Math.round(data.tacPeLivrari * 100)}%` : "—"}</span>
            <span><b>Caractere/tur:</b> {data.caracterePeTur != null ? Math.round(data.caracterePeTur) : "—"}</span>
          </div>
          {data.unelte.length > 0 && (
            <div className="etichete">
              {data.unelte.map((u) => (
                <span key={u.nume} className="vb">
                  <code className="cmd">{u.nume}</code>: {u.apeluri}
                  {u.rarePrinDesign ? " · rare prin design" : ""}
                </span>
              ))}
            </div>
          )}
          <div className="note">
            <b>Surse acoperite:</b> {data.surseAcoperite.length ? data.surseAcoperite.join(", ") : "niciuna"}
            {data.neacoperit.length > 0 && <> · <b>Neacoperit:</b> {data.neacoperit.join(", ")}</>}
          </div>
        </div>
      )}
    </section>
  );
}

function Aplicatii({ ctx }: { ctx: ViewProps }) {
  const { snap } = ctx;
  const installed = snap.apps.filter((a) => a.installed).length;
  return (
    <section aria-label="Aplicații ACP">
      <div className="pg-sec">
        <h2>Aplicații ACP descoperite ({snap.apps.length})</h2>
        <span className="note">{installed} instalate · {snap.apps.length - installed} lipsă</span>
      </div>
      <div className="aplicatii">
        {snap.apps.map((app) => (
          <div key={app.preset} className="acard">
            <div className="acard-h">
              <b>{app.name}</b>
              <span className={`vchip ${app.installed ? "ok" : "bad"}`}>{app.installed ? "✔ instalat" : "✗ lipsă din PATH"}</span>
              {app.version && <span className="note">adaptor {app.version}</span>}
              <span className="note">{app.probed ? "sondat" : "nesondat"}</span>
            </div>
            <div className="atxt note">{app.description}</div>
            <div className="rsv"><code className="cmd">{app.command}</code></div>
            {app.probed ? (
              <>
                <div className="rsv">
                  {app.models.length
                    ? app.models.map((m) => (
                      <span key={m.id} className={`vb${m.current ? " ok" : ""}`} style={{ marginRight: 4 }}
                        title={m.note || m.id}>{m.label}{m.context ? ` · ${m.context}` : ""}</span>
                    ))
                    : "niciun model anunțat — modelul implicit al uneltei"}
                </div>
                {app.capabilities.length > 0 && <div className="note">Capabilități: {app.capabilities.join(" · ")}</div>}
                {app.slashCommands.length > 0 && <div className="note">Slash: {app.slashCommands.map((c) => "/" + c.name).join(" ")}</div>}
                {app.authMethods.length > 0 && <div className="note">Autentificare: {app.authMethods.join(", ")}</div>}
              </>
            ) : (
              <div className="note">Modele și capabilități necunoscute până la sondare/pornire — nu inventăm liste.</div>
            )}
            <div className="acard-act">
              <button className="btn" disabled={!app.installed}
                title="Pornește procesul doar pentru initialize + descoperire; nu se trimite niciun prompt, nu se consumă modelul"
                onClick={() => ctx.act(() => ctx.api.connectApp(app.preset), `Sondare ${app.name} încheiată.`)}>
                <Icon name="search" className="s14" />Sondează</button>
              <button className="btn pri" disabled={!app.installed}
                onClick={() => ctx.openDialog(<InviteAgentDialog ctx={ctx} preset0={app.preset} />)}>
                <Icon name="plus" className="s14" />Invită cu {app.name}</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export type FilaAgent = "acum" | "config" | "sesiuni" | "terminale";
const FILE_AGENT: [FilaAgent, string][] = [["acum", "Acum"], ["config", "Configurare"], ["sesiuni", "Sesiuni"], ["terminale", "Terminale"]];

/** Sertarul agentului: tot ce ține de el, pe file. */
export function AgentSertar({ ctx, handle, onClose }: { ctx: ViewProps; handle: string; onClose: () => void }) {
  const { snap } = ctx;
  const m = echipa(snap).find((x) => x.handle === handle);
  const [fila, setFila] = React.useState<FilaAgent>("acum");
  React.useEffect(() => { setFila("acum"); }, [handle]);
  if (!m) return null;
  const { a, p } = m;
  return (
    <Sertar eticheta={`Detalii ${handle}`} onClose={onClose} titlu={numeAfisat(snap, handle)}
      icon={<Avatar handle={handle} color={colorOf(snap, handle)} />}
      sub={<>{a ? [a.appName, a.model].filter(Boolean).join(" · ") : "participant din terminal"}{p?.role ? ` · ${p.role}` : ""}{" "}
        <span className={"vchip " + m.ton}>{m.stare}</span></>}>
      {a ? (
        <>
          <AgentControale ctx={ctx} m={m} />
          <div className="seg-tabs" role="tablist" aria-label="Agent">
            {FILE_AGENT.map(([id, et]) => (
              <button key={id} role="tab" aria-selected={fila === id} className={fila === id ? "on" : ""}
                onClick={() => setFila(id)}>{et}</button>
            ))}
          </div>
          {fila === "acum" && <AgentAcum ctx={ctx} m={m} />}
          <AgentManage ctx={ctx} agent={a} fila={fila} key={a.handle} />
        </>
      ) : (
        <>
          <AgentControale ctx={ctx} m={m} />
          <AgentAcum ctx={ctx} m={m} />
          <div className="note">Agent pornit din terminal: nu are setări care pot fi schimbate de aici.</div>
        </>
      )}
    </Sertar>
  );
}

/** Toate butoanele de control ale agentului (acțiuni, oprire, dezactivare, eliminare, rol) — mereu sus, fără scroll. */
function AgentControale({ ctx, m }: { ctx: ViewProps; m: Membru }) {
  const { snap, sid } = ctx;
  const { handle, p, a } = m;
  const viu = !!a && ACTIV_STATUS.has(a.status);
  const oprit = !!a && (a.status === "oprit" || a.status === "mort" || a.status === "eroare");
  const dezactivat = p?.status === "eliminat";
  return (
    <div className="sertar-controale" role="group" aria-label={`Control ${handle}`}>
      <div className="etichete actiuni">
        <button className="btn sm" title="Notifică să verifice canalul"
          onClick={() => ctx.act(() => ctx.api.nudge(sid, handle), "Notificat.")}><Icon name="bell" className="s14" />Notifică</button>
        {!a && m.necitite > 0 && !dezactivat && (
          <button className="btn sm" title="Text de lipit în terminalul agentului, ca să continue"
            onClick={() => copiazaContinuarea(ctx, m)}><Icon name="copy" className="s14" />Copiază continuarea</button>
        )}
        {viu && (
          <button className="btn sm" title="session/cancel pe turul curent"
            onClick={() => ctx.act(() => ctx.api.cancelAgent(sid, handle), "Anulare cerută.")}><Icon name="stop" className="s14" />Anulează turul</button>
        )}
        {oprit && a.status !== "autentificare" && (
          <button className="btn sm pri" title="Pornește agentul cu alegerile salvate și îi redă contextul canalului"
            onClick={() => ctx.act(() => ctx.api.restartAgentContinue(sid, handle),
              "Agentul se repornește și își reia conversația; dacă nu poate, pornește una nouă și te anunță în chat.")}>
            <Icon name="refresh" className="s14" />Repornește</button>
        )}
        {a && <button className="btn sm" onClick={() => ctx.openDialog(<TransferDialog ctx={ctx} from={handle} />)}>⇄ Transferă contextul</button>}
        {viu && (
          <ButonConfirmat className="btn sm bad" title="Închide sesiunea ACP și oprește supervizorul (a doua apăsare confirmă)"
            onConfirm={() => ctx.act(() => ctx.api.stopAgent(sid, handle), `«${handle}» oprit (procesul s-a încheiat).`)}>
            <Icon name="power" className="s14" />Oprește</ButonConfirmat>
        )}
        {p && (
          <>
            <button className="btn sm" onClick={() => ctx.act(
              () => ctx.api.setParticipantStatus(sid, handle, dezactivat ? "activ" : "eliminat"), "Status actualizat.")}>
              <Icon name={dezactivat ? "play" : "pause"} className="s14" />{dezactivat ? "Reactivează" : "Dezactivează"}</button>
            <button className="btn sm bad" title="Elimină definitiv din sesiune (mesajele rămân)"
              onClick={() => ctx.openDialog(<RemoveParticipantDialog ctx={ctx} handle={handle} />)}>
              <Icon name="trash" className="s14" />Elimină definitiv</button>
          </>
        )}
      </div>
      {p?.kind === "agent" && (
        <div className="etichete">
          <button className="btn sm" onClick={() => ctx.act(
            () => ctx.api.setSecretar(sid, snap.secretar === handle ? "" : handle),
            snap.secretar === handle ? "Secretarul a fost scos." : "Secretar desemnat.")}>
            <Icon name="star" className="s14" />{snap.secretar === handle ? "Scoate secretarul" : "Fă-l secretar"}</button>
          {snap.secretar !== handle && (
            <button className="btn sm" title="Desemnează secretar și trece ceilalți agenți ACP pe «doar când e chemat»"
              onClick={() => ctx.act(() => ctx.api.setSecretar(sid, handle, true),
                "Secretar desemnat; ceilalți agenți au fost trecuți pe «doar când e chemat».")}>
              <Icon name="star" className="s14" />Secretar + restul «chemat»</button>
          )}
          <button className="btn sm" onClick={() => ctx.act(
            () => ctx.api.setConsilier(sid, snap.consilier === handle ? "" : handle),
            snap.consilier === handle ? "Consilierul a fost scos." : "Consilier ales.")}>
            <Icon name="users" className="s14" />{snap.consilier === handle ? "Scoate consilierul" : "Fă-l consilier"}</button>
          {a && snap.consilier !== handle && (
            <button className="btn sm" title="Cere consilierului o părere despre munca lui"
              onClick={() => ctx.openDialog(<SfatDialog ctx={ctx} despre={handle} />)}>
              <Icon name="bell" className="s14" />Cere sfat</button>
          )}
        </div>
      )}
    </div>
  );
}

/** Capul filei «Acum»: contextul și sarcinile. */
function AgentAcum({ ctx, m }: { ctx: ViewProps; m: Membru }) {
  const { snap } = ctx;
  const { handle, a } = m;
  const pctCtx = a?.usage.contextUsed != null && a.usage.contextSize
    ? Math.round((a.usage.contextUsed / a.usage.contextSize) * 100) : null;
  const frac = a ? budgetFraction(a) : null;
  return (
    <>
      {a && (
        <section className="kard">
          <div className="kard-rand"><span>Context ocupat</span><span className="mono">{a.usage.contextUsed != null
            ? `${fmtTok(a.usage.contextUsed)}${a.usage.contextSize ? ` / ${fmtTok(a.usage.contextSize)}` : ""}` : "neraportat"}</span></div>
          {pctCtx != null && <div className="bara"><i style={{ width: `${Math.min(100, pctCtx)}%` }} /></div>}
          {frac !== null && (
            <>
              <div className="kard-rand"><span>Buget sesiune</span><b>{Math.round(frac * 100)}%</b></div>
              <div className="bara"><i className={frac >= 1 ? "bad" : frac >= 0.8 ? "warn" : ""} style={{ width: `${Math.min(100, frac * 100)}%` }} /></div>
            </>
          )}
          <div className="kard-rand"><span>Cost</span><span className="mono">{a.usage.costUsd != null ? `$${a.usage.costUsd.toFixed(2)}` : "—"}</span></div>
          {a.budgetWarning && <div className="note rau">⚠ {a.budgetWarning}</div>}
          <div className="etichete"><CotaAgent a={a} /></div>
          {(a.turDe || a.ultimContact) && (
            <div className="etichete">
              {a.turDe && <span className="vb" title={`Tur pornit ${rel(a.turDe)}${a.unealta ? ` · unealtă: ${a.unealta}` : ""}`}>
                <Icon name="refresh" className="s14" /> tur în curs · {rel(a.turDe)}{a.unealta ? ` · ${a.unealta.slice(0, 50)}` : ""}</span>}
              {!a.turDe && a.ultimContact && <span className="vb" title={`Ultimul semn: ${a.ultimContact}`}>ultim semn {rel(a.ultimContact)}</span>}
            </div>
          )}
        </section>
      )}
      {m.necitite > 0 && <div className="note">{m.necitite} mesaje necitite</div>}

      <h3 className="sertar-h">Sarcini</h3>
      {snap.tasks.filter((t) => t.lane === handle).map((t) => (
        <button key={t.id} className="sertar-linie" onClick={() => ctx.goTab("tablou")}>
          <span className="vb">{t.id}</span><span className="t">{t.title}</span>
          <span className="note">{(ST[t.state] || ST.preluata).label}</span>
        </button>
      ))}
      {!snap.tasks.some((t) => t.lane === handle) && <div className="note">Nicio sarcină.</div>}
    </>
  );
}

export function AgentManage({ ctx, agent, fila = "config" }: {
  ctx: ViewProps; agent: AgentInstance; fila?: FilaAgent;
}) {
  const { snap, sid } = ctx;
  const [slash, setSlash] = React.useState("");
  const [detail, setDetail] = React.useState<Partial<AgentInstance> | null>(null);
  const [sessions, setSessions] = React.useState<AgentSessionInfo[] | null>(null);
  const [editOpen, setEditOpen] = React.useState(false);
  const [editPreset, setEditPreset] = React.useState<AgentInstance["preset"]>(agent.preset);
  const [editModel, setEditModel] = React.useState(agent.configDorita?.model || agent.model || "");
  const [editModAcp, setEditModAcp] = React.useState(agent.configDorita?.modAcp || agent.currentAcpMode || "");
  const [editRol, setEditRol] = React.useState(agent.role || "");
  const [editCwd, setEditCwd] = React.useState(agent.cwd || "");
  const [editPerm, setEditPerm] = React.useState<NonNullable<AgentInstance["permissionMode"]>>(agent.permissionMode || "intreaba");
  const [editTrezire, setEditTrezire] = React.useState<NonNullable<AgentInstance["trezire"]>>(agent.trezire || "mereu");

  React.useEffect(() => {
    let live = true;
    ctx.api.listAgentSessions(sid, agent.handle).then((s) => { if (live) setSessions(s); }).catch(() => setSessions([]));
    return () => { live = false; };
  }, [ctx.api, agent.handle, sid, snap.counts.c]);

  // detaliul (unelte, plan, evenimente) se recitește la orice instantaneu nou, nu doar
  // la mesaje noi în chat: activitatea agentului se schimbă fără să se scrie nimic
  React.useEffect(() => {
    let live = true;
    ctx.api.agentDetail(sid, agent.handle).then((d) => { if (live) setDetail(d); }).catch(() => {});
    return () => { live = false; };
  }, [ctx.api, agent.handle, sid, snap]);

  // detaliul completează doar ce snapshotul nu are proaspăt (plan/toolCalls/
  // evenimente/sesiuni) — statusul/modelul/contextul vin din snapshot (E-M17)
  const a: AgentInstance = { ...agent,
    plan: detail?.plan?.length ? detail.plan : agent.plan,
    toolCalls: detail?.toolCalls?.length ? detail.toolCalls : agent.toolCalls,
    events: detail?.events?.length ? detail.events : agent.events,
    authMethods: agent.authMethods?.length ? agent.authMethods : detail?.authMethods,
    capabilities: agent.capabilities?.length ? agent.capabilities : detail?.capabilities };

  const autentificare = a.status === "autentificare" && (a.authMethods?.length || 0) > 0 && (
    <div className="acard elic">
      <div className="acard-h"><b><Icon name="lock" className="s14" /> Autentificare necesară</b></div>
      <div className="atxt note">Login-ul e al uneltei; niciun secret nu trece prin canal/API. Metodele de tip terminal se rulează manual.</div>
      <div className="acard-act">
        {a.authMethods!.map((m) => (
          <button key={m.id} className="btn pri" disabled={m.type === "terminal"}
            title={m.type === "terminal" ? "Metodă terminal — ruleaz-o manual în unealtă" : ""}
            onClick={() => ctx.act(() => ctx.api.authenticateAgent(sid, a.handle, m.id), "Autentificare pornită.")}>
            {m.name}{m.type === "terminal" ? " (terminal)" : ""}</button>
        ))}
      </div>
    </div>
  );

  if (fila === "terminale") {
    return (
      <>
        <TerminaleAgent ctx={ctx} handle={a.handle} initial={detail?.terminals ?? []} />
        {detail && !detail.terminals?.length && <div className="note">Agentul n-a cerut niciun terminal.</div>}
      </>
    );
  }

  if (fila === "sesiuni") {
    return (
      <div>
        <h3 className="sertar-h">Sesiunile ACP ale agentului (mapate pe sesiunea de canal)</h3>
        {(sessions || []).map((s) => (
          <div key={s.acpSessionId} className="kard">
            <div className="etichete">
              <code className="cmd">{s.acpSessionId.slice(0, 16)}…</code>
              {s.active && <span className="vb ok">activă</span>}
              <span className="vb">{s.source}</span>
              {s.title && <span>{s.title}</span>}
              <time className="note">{rel(s.updatedAt)}</time>
            </div>
            <div className="etichete">
              <button className="btn sm" title="session/load — istoricul se reia ca evenimente"
                onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "incarca", s.acpSessionId), "Încărcare cerută.")}>Încarcă</button>
              <button className="btn sm" title="session/resume — fără reluarea istoricului"
                onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "reia", s.acpSessionId), "Reluare cerută.")}>Reia</button>
              <button className="btn sm" title="session/fork"
                onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "bifurca", s.acpSessionId), "Bifurcare cerută.")}>Bifurcă</button>
              <button className="btn sm" title="session/close"
                onClick={() => ctx.act(() => ctx.api.agentSessionAction(sid, a.handle, "inchide", s.acpSessionId), "Închidere cerută.")}>Închide</button>
            </div>
          </div>
        ))}
        {sessions && !sessions.length && <div className="note">Nicio sesiune ACP raportată.</div>}
        <button className="btn sm" onClick={() => ctx.act(
          () => ctx.api.agentSessionAction(sid, a.handle, "noua"), "Sesiune ACP nouă cerută.")}>
          + Sesiune ACP nouă</button>
      </div>
    );
  }

  if (fila === "acum") {
    return (
      <div>
        {a.detalii && <div className="vb warn detalii">⚠ {a.detalii}</div>}
        {autentificare}
        {a.plan.length > 0 && (
          <>
            <h3 className="sertar-h">Planul agentului</h3>
            {a.plan.map((s, i) => (
              <div key={i} className={s.status === "completed" ? "note" : undefined}>
                {s.status === "completed" ? "☑" : s.status === "in_progress" ? "◐" : "☐"} {s.text}
              </div>
            ))}
          </>
        )}
        {a.thought && <div className="gand">💭 {a.thought}</div>}
        <AnunturiAgent events={a.events ?? []} />
        {a.toolCalls.length > 0 && (
          <>
            <h3 className="sertar-h">Tool calls recente</h3>
            {a.toolCalls.slice(-8).map((tc) => (
              <div key={tc.id} className="toolcall">
                <span className={`vb ${tc.status === "completed" ? "ok" : tc.status === "failed" ? "bad" : "warn"}`}>
                  {tc.status === "completed" ? "✔" : tc.status === "failed" ? "✖" : "⏳"}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b>{tc.title}</b> <span className="note">{tc.kind}</span>
                  {tc.location && <> · <code className="cmd">{tc.location}</code></>}
                  {tc.diff && (
                    <div className="diff-preview">
                      <b>{tc.diff.path}</b> <span style={{ color: "var(--ok)" }}>+{tc.diff.added}</span>{" "}
                      <span style={{ color: "var(--bad)" }}>-{tc.diff.removed}</span>
                      {"\n"}{tc.diff.preview}
                    </div>
                  )}
                </div>
                <time className="note">{rel(tc.at)}</time>
              </div>
            ))}
          </>
        )}
        {(a.events?.length || 0) > 0 && (
          <>
            <h3 className="sertar-h">Evenimente recente ale agentului</h3>
            {a.events!.slice(0, 8).map((ev) => (
              <div key={ev.id} className="note">
                <span className="vb">{ev.type}</span> {ev.text} <time>{rel(ev.at)}</time>
              </div>
            ))}
          </>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="etichete">
        <span className="vb">{a.appName}</span>
        {a.model && <span className="vb">model {a.model}</span>}
        {a.acpSessionId && <span className="vb" title={a.acpSessionId}>sesiune ACP {a.acpSessionId.slice(0, 12)}…</span>}
        {(a.capabilities || []).map((c) => <span key={c} className="vb">{c}</span>)}
      </div>
      {a.detalii && <div className="vb warn detalii">⚠ {a.detalii}</div>}
      {autentificare}

      {/* Lot 6: când se trezește agentul — schimbabil live, efectiv de la următorul mesaj */}
      {a.preset === "ollama" ? (
        <div className="etichete">
          <button className="btn sm" title="Scoate modelul din memoria plăcii video; agentul rămâne pornit și îl reîncarcă la următoarea întrebare"
            onClick={() => ctx.act(() => ctx.api.slashAgent(sid, a.handle, "elibereaza"), "Modelul se scoate din memorie.")}>
            <Icon name="trash" className="s14" />Eliberează memoria</button>
          <span className="note">se trezește când e chemat (@{a.handle}); ca secretar, și la mesajele tale către toți</span>
        </div>
      ) : (
        <label className="camp">Trezire:
          <select value={a.trezire ?? "mereu"}
            onChange={(e) => ctx.act(async () => {
              await ctx.api.setAgentTrezire(sid, a.handle, e.target.value as NonNullable<AgentInstance["trezire"]>);
            }, e.target.value === "chemat"
              ? "Agentul se va trezi de acum doar când e chemat."
              : e.target.value === "dirijat"
              ? "Mesajele obișnuite vin grupat; owner-ul, mențiunile și blocajele trec imediat."
              : "Agentul se va trezi la orice mesaj.")}>
            <option value="mereu">la orice mesaj (principal)</option>
            <option value="chemat">doar când e chemat (verificator)</option>
            <option value="dirijat">dirijat (restul grupat)</option>
          </select>
        </label>
      )}

      {(a.status === "mort" || a.status === "eroare" || a.status === "oprit") && (() => {
        const modelOpt = a.configOptions.find((o) => o.id === "model" || /model/i.test(o.label));
        const presetApp = snap.apps.find((x) => x.preset === editPreset);
        const modelChoices = editPreset === a.preset && modelOpt?.options.length
          ? modelOpt.options
          : (presetApp?.models || []).map((m) => ({ value: m.id, label: m.label }));
        const modelUrmator = a.configDorita?.model || a.model || "(implicit)";
        const modUrmator = a.configDorita?.modAcp || a.currentAcpMode;
        const salveazaEdit = async () => {
          await ctx.api.editAgent(sid, a.handle, {
            preset: editPreset,
            model: editModel,
            modAcp: editPreset === a.preset && editModAcp ? editModAcp : undefined,
            rol: editRol,
            cwd: editCwd.trim(),
            modPermisiune: editPerm,
            trezire: editTrezire,
          });
          setEditOpen(false);
        };
        return (
          <div>
            <div className="rsv" data-testid={`la-repornire-${a.handle}`}>
              La repornire: {a.preset} · model {modelUrmator}
              {modUrmator ? ` · mod ${modUrmator}` : ""}
              {a.trezire ? ` · trezire ${a.trezire}` : ""}
            </div>
            <div className="etichete">
              <button className="btn pri sm"
                title="Pornește agentul cu alegerile salvate și îi redă contextul canalului"
                onClick={() => ctx.act(() => ctx.api.restartAgentContinue(sid, a.handle),
                  "Agentul se repornește cu configurația salvată; dacă nu poate relua, pornește o conversație nouă și te anunță în chat.")}>
                <Icon name="refresh" className="s14" /> Repornește</button>
              <button className="btn sm"
                title="Modifică modelul, presetarea sau setările care se aplică la următoarea repornire"
                onClick={() => {
                  if (!editOpen) {
                    setEditPreset(a.preset);
                    setEditModel(a.configDorita?.model || a.model || "");
                    setEditModAcp(a.configDorita?.modAcp || a.currentAcpMode || "");
                    setEditRol(a.role || "");
                    setEditCwd(a.cwd || "");
                    setEditPerm(a.permissionMode || "intreaba");
                    setEditTrezire(a.trezire || "mereu");
                  }
                  setEditOpen(!editOpen);
                }}>Editează</button>
            </div>
            {editOpen && (
              <div className="acard">
                <div className="acard-h"><b>Configurație pentru repornire — {a.handle}</b></div>
                <div className="dbody">
                  <div className="frow2">
                    <label htmlFor={`edit-preset-${a.handle}`}>Aplicație (la repornire)</label>
                    <select id={`edit-preset-${a.handle}`} value={editPreset}
                      onChange={(e) => {
                        const p = e.target.value as AgentInstance["preset"];
                        setEditPreset(p);
                        if (p !== a.preset) {
                          const pa = snap.apps.find((x) => x.preset === p);
                          setEditModel(pa?.models.find((m) => m.current)?.id || pa?.models[0]?.id || "");
                          setEditModAcp("");
                        }
                      }}>
                      {snap.apps.map((app) => (
                        <option key={app.preset} value={app.preset} disabled={!app.installed && app.preset !== a.preset}>
                          {app.name}{app.installed ? "" : " (neinstalat)"}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="frow2">
                    <label htmlFor={`edit-model-${a.handle}`}>Model (la repornire)</label>
                    {modelChoices.length > 0 ? (
                      <select id={`edit-model-${a.handle}`} value={editModel}
                        onChange={(e) => setEditModel(e.target.value)}>
                        <option value="">(implicit al uneltei)</option>
                        {editModel && !modelChoices.some((o) => o.value === editModel) && (
                          <option value={editModel}>{editModel}</option>
                        )}
                        {modelChoices.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    ) : (
                      <input id={`edit-model-${a.handle}`} value={editModel}
                        placeholder="model implicit al uneltei"
                        onChange={(e) => setEditModel(e.target.value)} />
                    )}
                  </div>
                  {editPreset === a.preset && (a.acpModes?.length || 0) > 0 && (
                    <div className="frow2">
                      <label htmlFor={`edit-mod-${a.handle}`}>Mod ACP</label>
                      <select id={`edit-mod-${a.handle}`} value={editModAcp}
                        onChange={(e) => setEditModAcp(e.target.value)}>
                        <option value="">(neschimbat)</option>
                        {a.acpModes!.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                      </select>
                    </div>
                  )}
                  <div className="frow2">
                    <label htmlFor={`edit-rol-${a.handle}`}>Rol</label>
                    <input id={`edit-rol-${a.handle}`} value={editRol} onChange={(e) => setEditRol(e.target.value)} />
                  </div>
                  <div className="frow2">
                    <label htmlFor={`edit-cwd-${a.handle}`}>Folder</label>
                    <input id={`edit-cwd-${a.handle}`} value={editCwd} onChange={(e) => setEditCwd(e.target.value)} />
                  </div>
                  <div className="frow2">
                    <label htmlFor={`edit-perm-${a.handle}`}>Acces</label>
                    <select id={`edit-perm-${a.handle}`} value={editPerm}
                      onChange={(e) => setEditPerm(e.target.value as NonNullable<AgentInstance["permissionMode"]>)}>
                      {PERMISSION_MODES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </div>
                  <div className="frow2">
                    <label htmlFor={`edit-trezire-${a.handle}`}>Trezire</label>
                    <select id={`edit-trezire-${a.handle}`} value={editTrezire}
                      onChange={(e) => setEditTrezire(e.target.value as NonNullable<AgentInstance["trezire"]>)}>
                      <option value="mereu">la orice mesaj</option>
                      <option value="chemat">doar când e chemat</option>
                      <option value="dirijat">dirijat (restul grupat)</option>
                    </select>
                  </div>
                </div>
                <div className="acard-act">
                  <button className="btn" onClick={() => ctx.act(salveazaEdit, "Configurație salvată pentru repornire.")}>Salvează</button>
                  <button className="btn pri" onClick={() => ctx.act(async () => {
                    await salveazaEdit();
                    await ctx.api.restartAgentContinue(sid, a.handle);
                  }, "Configurație salvată; agentul se repornește…")}>Salvează și repornește</button>
                  <button className="btn ghost" onClick={() => setEditOpen(false)}>Anulează</button>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {(a.configOptions.length > 0 || (a.acpModes?.length || 0) > 0) && (() => {
        const oprit = a.status === "oprit" || a.status === "mort" || a.status === "eroare";
        const lucreaza = a.status === "lucreaza" || Boolean(a.turDe);
        const notaTur = lucreaza ? " (se aplică la următorul tur)" : "";
        return (
          <div className="campuri">
            {oprit && (
              <div className="note">Agent oprit — opțiunile live sunt dezactivate; folosește «Editează» de mai sus pentru următoarea pornire.</div>
            )}
            {lucreaza && (
              <div className="note">Agentul lucrează acum — schimbările se pun în coadă și se aplică începând cu următorul tur.</div>
            )}
            {a.configOptions.map((opt) => (
              <label key={opt.id} className="camp">
                {opt.label}:
                {opt.type === "boolean" ? (
                  <input type="checkbox" disabled={oprit} checked={opt.value === true} onChange={(e) => ctx.act(
                    () => ctx.api.setAgentConfig(sid, a.handle, opt.id, e.target.checked),
                    `${opt.label} → ${e.target.checked ? "da" : "nu"}${notaTur}`)} />
                ) : (
                  <select disabled={oprit} value={String(opt.value)} onChange={(e) => ctx.act(
                    () => ctx.api.setAgentConfig(sid, a.handle, opt.id, e.target.value),
                    `${opt.label} → ${e.target.value}${notaTur}`)}>
                    {[...new Set(opt.options.map((o) => o.group || ""))].map((g) => g ? (
                      <optgroup key={g} label={g}>
                        {opt.options.filter((o) => o.group === g).map((o) => (
                          <option key={o.value} value={o.value}>{o.label}</option>))}
                      </optgroup>
                    ) : opt.options.filter((o) => !o.group).map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>)))}
                  </select>
                )}
              </label>
            ))}
            {(a.acpModes?.length || 0) > 0 && (
              <label className="camp">
                Mod ACP:
                <select disabled={oprit} value={a.currentAcpMode || ""} onChange={(e) => ctx.act(
                  () => ctx.api.setAgentAcpMode(sid, a.handle, e.target.value), `Mod ACP → ${e.target.value}${notaTur}`)}>
                  {a.acpModes!.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
            )}
          </div>
        );
      })()}

      <div className="row">
        <label className="note">Comandă slash:</label>
        <input className="inp" placeholder="/compact, /review …" value={slash}
          onChange={(e) => setSlash(e.target.value)} style={{ flex: 1, minWidth: 160 }}
          list={`slash-${a.handle}`} />
        <datalist id={`slash-${a.handle}`}>
          {a.slashCommands.map((c) => <option key={c.name} value={"/" + c.name}>{c.description}</option>)}
        </datalist>
        <button className="btn" disabled={!slash.trim()} onClick={() => {
          const m = slash.trim().replace(/^\//, "").match(/^(\S+)\s*(.*)$/);
          if (!m) return;
          ctx.act(async () => { await ctx.api.slashAgent(sid, a.handle, m[1], m[2]); setSlash(""); },
            `/${m[1]} trimisă.`);
        }}>Rulează</button>
      </div>
      {a.slashCommands.length > 0 && (
        <div className="note">anunțate: {a.slashCommands.map((c) => "/" + c.name).join(" ")}</div>
      )}
    </div>
  );
}
