import React from "react";
import { fereastraTrecuta } from "../lib/cota";
import type { ViewProps } from "../components/context";
import { Avatar, Icon, ST, VCLS, VL, attKey, colorOf, mdClick, numeAfisat, pendingAttention, progress } from "../components/ui";
import {
  EditGoalDialog, FreezeDialog, InviteTextDialog, ProceedByDocDialog, RemoveParticipantDialog,
} from "../components/Dialogs";
import { kb, md, rel } from "../lib/md";
import { elicitationContent } from "../api/http";

/* ⚡ Acum — anatomia din prototipul aprobat: „Cere atenția ta” ca details.panel
   cu .acard (perm/elic/întrebare/blocaj/recenzie/sarcină blocată), „Progres & rulări”
   cu .seg + .legend + .doct, „Echipă live” cu .prow. Logica de atenție, dismiss,
   permisiuni și elicitation ACP rămâne exact cea existentă (inline, nu modal). */

function Snippet({ text, max = 340 }: { text: string; max?: number }) {
  const cut = text.length > max ? text.slice(0, max) + "…" : text;
  return <div className="atxt mdtext clamp-sm" dangerouslySetInnerHTML={{ __html: md(cut, false, true) }} />;
}

export function PermissionCards({ ctx }: { ctx: ViewProps }) {
  const { snap, sid } = ctx;
  const [elicValues, setElicValues] = React.useState<Record<string, Record<string, string>>>({});
  if (!snap.permissions.length && !snap.elicitations.length) return null;
  return (
    <div>
      {snap.permissions.map((p) => (
        <div key={p.id} className="acard perm">
          <div className="acard-h">
            <Avatar handle={p.handle} color={colorOf(snap, p.handle)} small />
            <b className="actor" style={{ "--c": colorOf(snap, p.handle) } as React.CSSProperties}>{p.handle}</b>
            <span className="vchip warn"><Icon name="shield" className="s14" />permisiune ACP</span>
            <b>{p.title}</b>
            <time>{rel(p.at)}</time>
          </div>
          {p.detail && <div className="atxt" style={{ marginTop: 4 }}><code className="cmd">{p.detail}</code></div>}
          <div className="acard-act">
            <button className="btn ok" onClick={() => ctx.act(
              () => ctx.api.decidePermission(sid, p.id, "allow_once"), "Permis o dată ✓")}><Icon name="check" className="s14" /> Permite o dată</button>
            <button className="btn bad" onClick={() => ctx.act(
              () => ctx.api.decidePermission(sid, p.id, "reject_once"), "Refuzat.")}><Icon name="x" className="s14" /> Refuză</button>
            <span className="note">fără decizie în timeout: refuz implicit</span>
          </div>
        </div>
      ))}
      {snap.elicitations.map((el) => (
        <div key={el.id} className="acard elic">
          <div className="acard-h">
            <Avatar handle={el.handle} color={colorOf(snap, el.handle)} small />
            <b className="actor" style={{ "--c": colorOf(snap, el.handle) } as React.CSSProperties}>{el.handle}</b>
            <span className="vchip aub"><Icon name="lock" className="s14" />elicitation</span>
            <time>{rel(el.at)}</time>
          </div>
          <div className="atxt" style={{ marginTop: 4 }}>{el.message}</div>
          {el.mode === "url" && el.url && (
            <div style={{ marginTop: 6 }}><code className="cmd">{el.url}</code></div>
          )}
          {el.fields.map((f) => (
            <div key={f.name} className="frow" style={{ margin: "6px 0 0" }}>
              <label style={{ width: "auto", maxWidth: 260 }}>{f.label}{f.required ? " *" : ""}</label>
              {f.type === "select" ? (
                <select value={elicValues[el.id]?.[f.name] ?? (f.defaultValue != null ? String(f.defaultValue) : "")}
                  onChange={(e) => setElicValues((v) => ({ ...v, [el.id]: { ...v[el.id], [f.name]: e.target.value } }))}>
                  <option value="">— alege —</option>
                  {(f.options || []).map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
                </select>
              ) : f.type === "boolean" ? (
                <input type="checkbox" checked={(elicValues[el.id]?.[f.name] ?? String(f.defaultValue ?? "false")) === "true"}
                  onChange={(e) => setElicValues((v) => ({ ...v, [el.id]: { ...v[el.id], [f.name]: String(e.target.checked) } }))} />
              ) : (
                <input type={f.type === "number" || f.type === "integer" ? "number" : "text"}
                  style={f.type === "number" || f.type === "integer" ? { width: 120, flex: "none" } : { flex: 1 }}
                  className="inp" value={elicValues[el.id]?.[f.name] ?? (f.defaultValue != null ? String(f.defaultValue) : "")}
                  onChange={(e) => setElicValues((v) => ({ ...v, [el.id]: { ...v[el.id], [f.name]: e.target.value } }))} />
              )}
            </div>
          ))}
          <div className="acard-act">
            <button className="btn ok" onClick={() => {
              // URL: deschidem întâi (sincron, în gestul de click), consimțământul
              // pleacă doar dacă fereastra chiar s-a deschis și e https
              let win: Window | null = null;
              if (el.mode === "url" && el.url) {
                if (!/^https:\/\//i.test(el.url)) { ctx.toast("URL de elicitation ne-https — nu-l deschid."); return; }
                win = window.open(el.url, "_blank", "noopener,noreferrer");
                if (!win) { ctx.toast("Popup blocat — consimțământul NU a fost trimis."); return; }
              }
              ctx.act(async () => {
                const continut = el.mode === "url" ? {} : elicitationContent(el.fields, elicValues[el.id] || {});
                await ctx.api.answerElicitation(sid, el.id, continut, "accept");
              }, "Răspuns trimis ✓");
            }}>{el.mode === "url" ? "✓ Deschide URL-ul" : "✓ Trimite răspunsul"}</button>
            <button className="btn bad" onClick={() => ctx.act(
              () => ctx.api.answerElicitation(sid, el.id, {}, "decline"), "Refuzat.")}><Icon name="x" className="s14" /> Refuză</button>
            <button className="btn" onClick={() => ctx.act(
              () => ctx.api.answerElicitation(sid, el.id, {}, "cancel"), "Anulat.")}>Anulează</button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function AcumView({ ctx, parte }: { ctx: ViewProps; parte?: "atentie" | "rest" }) {
  // fără «parte» = pagina întreagă; în «Lucru»: cererile sus, restul sub echipă
  const tot = !parte;
  const { snap, sid } = ctx;
  const att = pendingAttention(snap, ctx.dismissed);
  const pr = progress(snap.tasks);
  const docsSorted = [...snap.docs].sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
  const nowT = Date.now();
  const [goalExpanded, setGoalExpanded] = React.useState(false);
  const gLong = (snap.session.goal || "").length > 220;

  const team = snap.participants.filter((p) => p.kind !== "owner").map((p) => {
    const mine = snap.tasks.filter((t) => t.lane === p.handle);
    const cur = mine.find((t) => t.state === "in_lucru" || t.state === "blocaj");
    const unread = snap.messages.filter((m) => m.n > (p.lastReadN || 0) && m.from !== p.handle).length;
    const ageMin = p.lastSeen ? (nowT - new Date(p.lastSeen).getTime()) / 60000 : 999;
    const status = p.status || "activ";
    const dotCls = status === "eliminat" ? "off" : ageMin < 5 ? "onl" : ageMin < 15 ? "idle" : "dim";
    // Lot 7: fapte despre activitate din nucleu (tur în curs, unealta curentă, ultimul semn)
    const ag = snap.agents.find((a) => a.handle === p.handle);
    return { p, mine, cur, unread, status, dotCls, ageMin, pct: progress(mine).pct,
      turDe: ag?.turDe || "", unealta: ag?.unealta || "", ultimContact: ag?.ultimContact || "",
      usage: ag?.usage || null, cota: ag?.cota || null };
  });

  const dismiss = (k: string) => ctx.setDismissed(new Set(ctx.dismissed).add(k));

  return (
    <div className="view on" data-v="acum" onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      {/* Reorganizare (brainstorming #2): 1. te așteaptă · 2. cine lucrează · 3. cât e gata · 4. documente */}
      {tot && <PermissionCards ctx={ctx} />}

      {/* ── Cere atenția ta ── */}
      {parte !== "rest" && <details className="panel atentie" open>
        <summary>
          <span className="lbl"><span style={{ color: "var(--warn)", display: "grid" }}><Icon name="inbox" className="s14" /></span>Cere atenția ta</span>
          <span className={`vchip ${att.total ? "warn" : "ok"}`}>{att.total ? att.total + " lucruri" : "ești la zi ✓"}</span>
          <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
            {att.total > 0 && <button className="btn" title="Curăță toate elementele afișate acum (acordurile rămân)"
              onClick={(e) => { e.preventDefault(); ctx.setDismissed(new Set([...ctx.dismissed, ...att.allKeys])); }}><Icon name="check" className="s14" /> Curăță tot</button>}
            {att.hiddenCount > 0 && <button className="btn" title="Afișează din nou elementele curățate" aria-label={`Afișează din nou elementele curățate (${att.hiddenCount})`}
              onClick={(e) => { e.preventDefault(); ctx.setDismissed(new Set()); }}>↺ ({att.hiddenCount})</button>}
          </span>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody">
          {!tot && <PermissionCards ctx={ctx} />}
          {att.plansPending.map((pl) => (
            <div key={pl.doc} className="acard">
              <div className="acard-h">
                <Avatar handle={pl.author} color={colorOf(snap, pl.author)} small />
                <b className="actor" style={{ "--c": colorOf(snap, pl.author) } as React.CSSProperties}>{pl.author}</b>
                <span className={`vchip ${pl.status === "modificari_cerute" ? "warn" : ""}`}>
                  <Icon name="file" className="s14" /> PLAN v{pl.version} · {pl.status === "modificari_cerute" ? "modificări cerute" : "așteaptă review"}</span>
                <code className="cmd">{pl.doc}</code>
                {pl.openComments > 0 && <span className="vchip warn">{pl.openComments} comentarii</span>}
                <time>{rel(pl.updatedAt)}</time>
              </div>
              <div className="atxt" style={{ marginTop: 4 }}><b>{pl.title}</b></div>
              <div className="acard-act">
                <button className="btn" onClick={() => { ctx.openDoc(pl.doc); ctx.goTab("documente"); }}><Icon name="file" className="s14" /> Revizuiește în Documente</button>
                <button className="btn pri" onClick={() => ctx.openDialog(<ProceedByDocDialog ctx={ctx} docName={pl.doc} />)}><Icon name="play" className="s14" /> Proceed</button>
                <button className="btn ghost" title="Ascunde" onClick={() => dismiss(attKey("plan", pl.doc + "@" + pl.version))}><Icon name="x" className="s14" /></button>
              </div>
            </div>
          ))}

          {att.pendingApprovals.map((ap) => (
            <div key={ap.id} className="acard perm">
              <div className="acard-h">
                <Avatar handle={ap.by} color={colorOf(snap, ap.by)} small />
                <b className="actor" style={{ "--c": colorOf(snap, ap.by) } as React.CSSProperties}>{ap.by}</b>
                <span className="vchip warn"><Icon name="lock" className="s14" /> ACORD #{ap.id} · {ap.actionKind}</span>
                <code className="cmd">{ap.scope}</code>
                <time>{rel(ap.at)}</time>
              </div>
              {ap.reason && <div className="atxt" style={{ marginTop: 4 }}>{ap.reason}</div>}
              <div className="acard-act">
                <button className="btn ok" onClick={() => ctx.act(() => ctx.api.decideApproval(sid, ap.id, true), "Acord aprobat ✓")}><Icon name="check" className="s14" /> Aprobă acord</button>
                <button className="btn bad" onClick={() => ctx.act(() => ctx.api.decideApproval(sid, ap.id, false), "Acord refuzat.")}><Icon name="x" className="s14" /> Refuză</button>
                <button className="btn ghost" title="Ascunde" onClick={() => dismiss(attKey("ap", ap.id))}><Icon name="x" className="s14" /></button>
              </div>
            </div>
          ))}

          {att.questions.map((m) => (
            <div key={m.n} className="acard">
              <div className="acard-h">
                <Avatar handle={m.from} color={colorOf(snap, m.from)} small />
                <b className="actor" style={{ "--c": colorOf(snap, m.from) } as React.CSSProperties}>{numeAfisat(snap, m.from)}</b>
                <span className="vchip warn">întrebare · <button className="jump" onClick={() => ctx.jumpMsg(m.n)}>#{m.n}</button></span>
                <time>{rel(m.at)}</time>
              </div>
              <Snippet text={m.text} max={320} />
              <div className="acard-act">
                <button className="btn pri" onClick={() => ctx.replyTo(m.n)}><Icon name="chat" className="s14" /> Răspunde</button>
                <button className="btn" onClick={() => ctx.jumpMsg(m.n)}>Vezi context</button>
                <button className="btn ghost" title="Ascunde" onClick={() => dismiss(attKey("msg", m.n))}><Icon name="x" className="s14" /></button>
              </div>
            </div>
          ))}

          {att.blocks.map((m) => (
            <div key={m.n} className="acard">
              <div className="acard-h">
                <Avatar handle={m.from} color={colorOf(snap, m.from)} small />
                <b className="actor" style={{ "--c": colorOf(snap, m.from) } as React.CSSProperties}>{numeAfisat(snap, m.from)}</b>
                <span className="vchip bad"><Icon name="alert" className="s14" />blocaj · <button className="jump" onClick={() => ctx.jumpMsg(m.n)}>#{m.n}</button></span>
                <time>{rel(m.at)}</time>
              </div>
              <Snippet text={m.text} max={320} />
              <div className="acard-act">
                <button className="btn pri" onClick={() => ctx.replyTo(m.n)}><Icon name="chat" className="s14" /> Deblochează</button>
                <button className="btn ghost" title="Ascunde" onClick={() => dismiss(attKey("msg", m.n))}><Icon name="x" className="s14" /></button>
              </div>
            </div>
          ))}

          {att.durRev.map((r) => (
            <div key={r.id} className="acard">
              <div className="acard-h">
                <Avatar handle={r.by} color={colorOf(snap, r.by)} small />
                <b className="actor" style={{ "--c": colorOf(snap, r.by) } as React.CSSProperties}>{r.by}</b>
                <span className={`vchip ${VCLS[r.verdict]}`}>{VL[r.verdict]}</span>
                <span className="atxt" style={{ fontSize: 13 }}>pe <b>{r.task || r.about}</b></span>
                <time>{rel(r.at)}</time>
              </div>
              <Snippet text={r.text || ""} max={280} />
              <div className="acard-act">
                <button className="btn" onClick={() => ctx.goTab("tablou")}>Vezi în Tablou</button>
                <button className="btn ghost" title="Ascunde" onClick={() => dismiss(attKey("rev", r.id))}><Icon name="x" className="s14" /></button>
              </div>
            </div>
          ))}

          {att.blkTasks.map((t) => (
            <div key={t.id} className="acard">
              <div className="acard-h">
                <span className="vchip bad"><Icon name="alert" className="s14" /> {t.id}</span>
                <span className="atxt" style={{ fontSize: 13 }}><b>{t.title}</b> ({t.lane})</span>
              </div>
              <div className="acard-act">
                <button className="btn" onClick={() => ctx.goTab("tablou")}>Deschide</button>
                <button className="btn ghost" title="Ascunde" onClick={() => dismiss(attKey("blk", t.id + "@" + (t.at || "")))}><Icon name="x" className="s14" /></button>
              </div>
            </div>
          ))}

          {!att.total && <div style={{ color: "var(--dim)", fontSize: 14 }}>Nicio întrebare, propunere neaprobată sau blocaj în așteptare.</div>}
        </div>
      </details>}

      {/* ── Cine lucrează ── */}
      {tot && <details className="panel" open>
        <summary>
          <span className="lbl"><Icon name="users" className="s14" />Echipă live ({team.length})</span>
          <span className="cnt">{team.filter((x) => x.status !== "eliminat").length} activi</span>
          <button className="btn pri" title="Invită un agent nou"
            onClick={(e) => { e.preventDefault(); ctx.openDialog(<InviteTextDialog ctx={ctx} />); }}>+ Invită</button>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody" style={{ paddingTop: 6 }}>
          {team.map((x) => (
            <div key={x.p.handle} className="prow"
              onContextMenu={(e) => ctx.ctxMenu(e, x.p.handle, [
                { label: "Notifică să verifice canalul", icon: "bell", fn: () => ctx.act(() => ctx.api.nudge(sid, x.p.handle), "Notificat.") },
                ...(x.p.kind === "agent" ? [
                  {
                    icon: "star", label: snap.secretar === x.p.handle ? "Scoate secretarul" : "Fă-l secretar",
                    fn: () => ctx.act(() => ctx.api.setSecretar(sid, snap.secretar === x.p.handle ? "" : x.p.handle),
                      snap.secretar === x.p.handle ? "Secretarul a fost scos." : "Secretar desemnat."),
                  },
                  ...(snap.secretar !== x.p.handle ? [{
                    icon: "star", label: "Secretar + restul «chemat»",
                    fn: () => ctx.act(() => ctx.api.setSecretar(sid, x.p.handle, true),
                      "Secretar desemnat; ceilalți agenți au fost trecuți pe «doar când e chemat»."),
                  }] : []),
                ] : []),
                { icon: x.status === "eliminat" ? "play" : "pause", label: x.status === "eliminat" ? "Reactivează" : "Dezactivează", fn: () => ctx.act(
                  () => ctx.api.setParticipantStatus(sid, x.p.handle, x.status === "eliminat" ? "activ" : "eliminat"), "Status actualizat.") },
                "---",
                { label: "Elimină definitiv", icon: "trash", danger: true, fn: () => ctx.openDialog(<RemoveParticipantDialog ctx={ctx} handle={x.p.handle} />) },
              ])}>
              <Avatar handle={x.p.handle} color={x.p.color} />
              <div className="pi" style={{ minWidth: 0 }}>
                <div className="pn">
                  <b style={{ "--c": x.p.color } as React.CSSProperties}>{numeAfisat(snap, x.p.handle)}</b>
                  {snap.secretar === x.p.handle && (
                    <span className="vb ok" title="Secretarul sesiunii: răspunde primul la întrebările simple, notează decizii">⭐ secretar</span>
                  )}
                  {x.status === "eliminat" && <span className="vb bad">eliminat</span>}
                  {x.unread > 0 && <span className="vb warn">{x.unread} necitite</span>}
                  {x.status !== "eliminat" && x.unread > 0 && x.ageMin >= 2 && (
                    <>
                      <span className="vb" title="Client fără hook activ sau inactiv — folosește canal_sync / canal asteapta">⏳ așteaptă sync</span>
                      <button className="btn sm" title="Copiază textul de lipit în terminalul agentului, ca să continue"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard.writeText(
                            `Ai ${x.unread} mesaje necitite în canalul sesiunii. Rulează: canal prinde --sesiune ${sid} --de ${x.p.handle} — apoi continuă ce ai de făcut.`
                          ).then(() => ctx.toast("Text copiat — lipește-l în terminalul agentului."))
                            .catch(() => ctx.toast("Nu pot copia automat."));
                        }}><Icon name="copy" className="s14" /> copiază continuarea</button>
                    </>
                  )}
                  <span title={x.p.role || ""}>{rel(x.p.lastSeen)}{x.p.role ? " · " + x.p.role : ""}</span>
                  {x.turDe && (
                    <span className="vb" title={`Tur pornit ${rel(x.turDe)}${x.unealta ? ` · unealtă: ${x.unealta}` : ""}`}>
                      <Icon name="refresh" className="s14" /> tur în curs · {rel(x.turDe)}{x.unealta ? ` · ${x.unealta.slice(0, 40)}` : ""}</span>
                  )}
                  {x.ultimContact && !x.turDe && (
                    <span className="vb" title={`Ultimul semn: ${x.ultimContact}`}>ultim semn {rel(x.ultimContact)}</span>
                  )}
                  {x.usage?.contextUsed != null && x.usage?.contextSize && !x.cota?.ferestre?.length ? (
                    <span className="vb" title={`Ocupare context: ${x.usage.contextUsed}/${x.usage.contextSize} tokeni. Agentul ăsta nu raportează cota abonamentului prin conexiunea ACP — arăt doar contextul.`}>
                      context {Math.round((x.usage.contextUsed / x.usage.contextSize) * 100)}%</span>
                  ) : null}
                  {(x.cota?.ferestre || []).map((f) => {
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
                </div>
                <div className="rsv" title={x.cur ? `${x.cur.id}: ${x.cur.title}` : ""}>
                  {x.cur
                    ? `${(ST[x.cur.state] || ST.preluata).icon} ${x.cur.id}: ${x.cur.title}`
                    : `${x.mine.filter((t) => t.state === "facut").length}/${x.mine.length} sarcini făcute`}
                </div>
              </div>
              <span className="pr">
                <span className={`dot ${x.dotCls}`} title={x.status} />
                <span className="bar6" title={`${x.pct}% din sarcinile lui`}>
                  <i style={{ width: `${x.mine.length ? x.pct : 0}%`, background: x.p.color }} />
                </span>
                <b style={{ fontSize: 12.5 }}>{x.pct}%</b>
                <button className="btn" title="Notifică să verifice canalul"
                  onClick={() => ctx.act(() => ctx.api.nudge(sid, x.p.handle), "Notificat.")} aria-label="Notifică"><Icon name="bell" className="s14" /></button>
                <button className={`btn${x.status === "eliminat" ? " ok" : ""}`}
                  title={x.status === "eliminat" ? "Reactivează" : "Dezactivează"}
                  onClick={() => ctx.act(() => ctx.api.setParticipantStatus(
                    sid, x.p.handle, x.status === "eliminat" ? "activ" : "eliminat"), "Status actualizat.")}>
                  <Icon name={x.status === "eliminat" ? "play" : "pause"} className="s14" /></button>
                <button className="btn bad" title="Elimină definitiv din sesiune (mesajele rămân)"
                  onClick={() => ctx.openDialog(<RemoveParticipantDialog ctx={ctx} handle={x.p.handle} />)} aria-label="Elimină definitiv"><Icon name="trash" className="s14" /></button>
              </span>
            </div>
          ))}
          {!team.length && <div style={{ color: "var(--dim)" }}>Încă niciun agent.</div>}
        </div>
      </details>}

      {parte !== "atentie" && <>
      {snap.activeRuns.length > 0 && (
        <details className="panel" open>
          <summary>
            <span className="lbl"><Icon name="terminal" className="s14" />Rulează acum ({snap.activeRuns.length})</span>
            <span className="vchip warn">protecție build activă</span>
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody">
            {snap.activeRuns.map((ar, i) => (
              <div key={i} className="item">
                <div className="itmain">
                  <div className="ithead">
                    <span className="vb warn">{ar.what || "build"}</span><b>{ar.who || "extern"}</b>
                    <span>{ar.source}</span>{ar.pid ? <span className="vb">pid {ar.pid}</span> : null}
                    <time>{rel(ar.since)}</time>
                  </div>
                  <div className="ittxt"><code className="cmd">{ar.cmd}</code></div>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}

      {snap.subagents.length > 0 && (
        <details className="panel" open>
          <summary>
            <span className="lbl"><Icon name="branch" className="s14" />Subagenți activi ({snap.subagents.length})</span>
            <span className="cnt">fără worktree · fișiere asociate</span>
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody">
            {snap.subagents.map((sa, i) => (
              <div key={i} className="item">
                <Avatar handle={sa.by} color={colorOf(snap, sa.by)} small />
                <div className="itmain">
                  <div className="ithead"><b>{sa.by}</b> → <b>{sa.name}</b>
                    {sa.task && <span style={{ fontFamily: "var(--mono)", fontSize: 12, color: "var(--a-text)", background: "var(--a-soft)", borderRadius: 5, padding: "1px 6px", fontWeight: 600 }}>{sa.task}</span>}
                    <time>{rel(sa.at)}</time></div>
                  <div className="ittxt">{sa.files.length
                    ? sa.files.map((f) => <code key={f} className="cmd" style={{ marginRight: 4 }}>{f}</code>)
                    : <span style={{ color: "var(--dim)" }}>fără fișiere declarate</span>}</div>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}

      {/* ── Cât e gata · Ultimele documente ── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(330px,1fr))", gap: 12, alignItems: "start" }}>
        <details className="panel" open>
          <summary>
            <span className="lbl"><Icon name="flag" className="s14" />Progres plan &amp; Ultimele rulări teste</span>
            <span className="cnt"><b>{pr.pct}%</b> ({pr.done}/{pr.n} făcute · {pr.wip} în lucru · {pr.blk} blocate)</span>
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody">
            <div className="seg" role="img" aria-label={`Progres sarcini: ${pr.done} făcute, ${pr.wip} în lucru, ${pr.blk} blocate`}>
              {snap.tasks.map((t) => (
                <i key={t.id} title={`${t.id}: ${t.state}`} style={{ flex: 1 }}
                  className={t.state === "facut" ? "d" : t.state === "blocaj" ? "b"
                    : t.state === "in_lucru" || t.state === "reluat" ? "w" : "r"} />
              ))}
            </div>
            <div className="legend">
              <span><i style={{ background: "var(--ok)" }} /><b>{pr.done}</b> făcute</span>
              <span><i style={{ background: "var(--warn)" }} /><b>{pr.wip}</b> în lucru</span>
              <span><i style={{ background: "var(--bad)" }} /><b>{pr.blk}</b> blocate</span>
              <span><i style={{ background: "var(--a)" }} /><b>{Math.max(0, pr.n - pr.done - pr.wip - pr.blk)}</b> noi</span>
            </div>
            <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
              {snap.runs.slice(0, 4).map((r) => (
                <div key={r.id} className="doct">
                  <span className={`vchip ${!r.endedAt ? "warn" : r.exitCode === 0 ? "ok" : "bad"}`}>
                    {!r.endedAt ? "⏳ rulează" : r.exitCode === 0 ? "✔ exit 0" : "✖ exit " + r.exitCode}</span>
                  <code style={{ fontFamily: "var(--mono)", fontSize: 13 }}>{r.command}</code>
                  <span className="sp" />
                  <span style={{ color: "var(--dim2)", fontSize: 12 }}>
                    {r.by} · {r.durationS ? r.durationS.toFixed(1) + "s" : ""} · {rel(r.at)}</span>
                </div>
              ))}
              {!snap.runs.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>Nicio rulare prin `canal serial` încă.</div>}
            </div>
          </div>
        </details>

        <details className="panel" open>
          <summary>
            <span className="lbl"><Icon name="file" className="s14" />Ultimele documente</span>
            <button className="btn" onClick={(e) => { e.preventDefault(); ctx.goTab("docs"); }}>Toate ({snap.docs.length}) →</button>
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody">
            {docsSorted.slice(0, 5).map((d) => (
              <div key={d.name} className="doct"
                onContextMenu={(e) => ctx.ctxMenu(e, d.name, [
                  { label: "Deschide în Documente", icon: "file", fn: () => { ctx.openDoc(d.name); ctx.goTab("documente"); } },
                  { label: "Copiază numele", icon: "copy", fn: () => navigator.clipboard.writeText(d.name).then(() => ctx.toast("Copiat.")) },
                ])}>
                <code className="cmd">{d.name}</code>
                {ctx.unreadDocs.has(d.name) && <span className="vchip warn">NOU</span>}
                <span className="sp" />
                <span style={{ color: "var(--dim2)", fontSize: 12 }}>{kb(d.size)} · {rel(d.mtime)}</span>
                <button className="btn pri" onClick={() => ctx.openDoc(d.name)}><Icon name="file" className="s14" /> Citește</button>
              </div>
            ))}
            {!docsSorted.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>Niciun document atașat încă.</div>}
          </div>
        </details>
      </div>

      {/* ── Scopul sesiunii ── */}
      <details className="panel">
        <summary>
          <span className="lbl"><Icon name="flag" className="s14" />Scopul sesiunii</span>
          <span className="cnt">{snap.session.phase || "—"}{snap.freeze ? " · build înghețat" : ""}</span>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody">
          <div className={`atxt${gLong && !goalExpanded ? " mdtext clamp-sm" : ""}`}>{snap.session.goal || "(nespecificat)"}</div>
          <div className="acard-act">
            {gLong && <button className="btn" onClick={() => setGoalExpanded(!goalExpanded)}>
              {goalExpanded ? "▴ Restrânge" : "⋯ Arată tot"}</button>}
            <button className="btn" onClick={() => ctx.openDialog(<EditGoalDialog ctx={ctx} />)}><Icon name="edit" className="s14" /> Editează scop / fază</button>
            <button className={`btn${snap.freeze ? " bad" : ""}`}
              onClick={() => ctx.openDialog(<FreezeDialog ctx={ctx} />)}>
              <Icon name={snap.freeze ? "play" : "pause"} className="s14" /> {snap.freeze ? "Deblochează build" : "Îngheață build"}</button>
          </div>
        </div>
      </details>
      </>}
    </div>
  );
}
