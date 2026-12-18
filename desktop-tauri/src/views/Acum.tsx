import React from "react";
import type { ViewProps } from "../components/context";
import { Avatar, ST, VCLS, VL, attKey, colorOf, mdClick, pendingAttention, progress } from "../components/ui";
import {
  EditGoalDialog, FreezeDialog, InviteTextDialog, ProceedByDocDialog, RemoveParticipantDialog,
} from "../components/Dialogs";
import { kb, md, rel } from "../lib/md";
import { elicitationContent } from "../api/http";

/* ⚡ Acum — paritate cu web: goalbox, Rulează acum, Subagenți activi, Cere atenția ta
   (planuri/Proceed, acorduri, întrebări, blocaje, recenzii, sarcini blocate,
   ascunde/restaurează/curăță persistat), Documente recente, Echipă live,
   Progres plan & rulări teste. Plus permisiunile/elicitation ACP inline (nu modal). */

function Snippet({ text, max = 340 }: { text: string; max?: number }) {
  const cut = text.length > max ? text.slice(0, max) + "…" : text;
  return <div className="ittxt mdtext clamp-sm" dangerouslySetInnerHTML={{ __html: md(cut, false, true) }} />;
}

export function PermissionCards({ ctx }: { ctx: ViewProps }) {
  const { snap, sid } = ctx;
  const [elicValues, setElicValues] = React.useState<Record<string, Record<string, string>>>({});
  if (!snap.permissions.length && !snap.elicitations.length) return null;
  return (
    <div>
      {snap.permissions.map((p) => (
        <div key={p.id} className="perm-card">
          <div className="ithead" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <Avatar handle={p.handle} color={colorOf(snap, p.handle)} small />
            <b style={{ color: colorOf(snap, p.handle) }}>{p.handle}</b>
            <span className="vb warn">🔐 permisiune ACP</span>
            <b>{p.title}</b><time style={{ marginLeft: "auto", fontSize: 12, color: "var(--dim2)" }}>{rel(p.at)}</time>
          </div>
          {p.detail && <div className="ittxt" style={{ marginTop: 4 }}><code className="cmd">{p.detail}</code></div>}
          <div className="itact" style={{ display: "flex", gap: 5, marginTop: 8 }}>
            <button className="btn sm ok" onClick={() => ctx.act(
              () => ctx.api.decidePermission(sid, p.id, "allow_once"), "Permis o dată ✓")}>✓ Permite o dată</button>
            <button className="btn sm bad" onClick={() => ctx.act(
              () => ctx.api.decidePermission(sid, p.id, "reject_once"), "Refuzat.")}>✕ Refuză</button>
            <span style={{ fontSize: 12.5, color: "var(--dim)" }}>fără decizie în timeout: refuz implicit</span>
          </div>
        </div>
      ))}
      {snap.elicitations.map((el) => (
        <div key={el.id} className="perm-card elic-card">
          <div className="ithead" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <Avatar handle={el.handle} color={colorOf(snap, el.handle)} small />
            <b style={{ color: colorOf(snap, el.handle) }}>{el.handle}</b>
            <span className="vb" style={{ color: "var(--aub)", background: "var(--panel3)" }}>✉ elicitation</span>
            <time style={{ marginLeft: "auto", fontSize: 12, color: "var(--dim2)" }}>{rel(el.at)}</time>
          </div>
          <div className="ittxt" style={{ marginTop: 4 }}>{el.message}</div>
          {el.mode === "url" && el.url && (
            <div style={{ marginTop: 6 }}><code className="cmd">{el.url}</code></div>
          )}
          {el.fields.map((f) => (
            <div key={f.name} className="row" style={{ margin: "6px 0" }}>
              <label style={{ fontSize: 13.5, color: "var(--dim)", minWidth: 160 }}>{f.label}{f.required ? " *" : ""}</label>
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
          <div className="itact" style={{ display: "flex", gap: 5, marginTop: 8 }}>
            <button className="btn sm ok" onClick={() => {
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
            <button className="btn sm bad" onClick={() => ctx.act(
              () => ctx.api.answerElicitation(sid, el.id, {}, "decline"), "Refuzat.")}>✕ Refuză</button>
            <button className="btn sm" onClick={() => ctx.act(
              () => ctx.api.answerElicitation(sid, el.id, {}, "cancel"), "Anulat.")}>Anulează</button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function AcumView({ ctx }: { ctx: ViewProps }) {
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
    return { p, mine, cur, unread, status, dotCls, ageMin, pct: progress(mine).pct };
  });

  const dismiss = (k: string) => ctx.setDismissed(new Set(ctx.dismissed).add(k));

  return (
    <div onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      <div className="goalbox">
        <div className={`gtext${gLong && !goalExpanded ? " clamp" : ""}`}>
          <b style={{ fontSize: 12, textTransform: "uppercase", color: "var(--dim)", letterSpacing: ".06em", display: "block", marginBottom: 2 }}>
            Scopul sesiunii</b>
          {snap.session.goal || "(nespecificat)"}
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          {gLong && <button className="btn sm" onClick={() => setGoalExpanded(!goalExpanded)}>
            {goalExpanded ? "▴ Restrânge" : "⋯ Arată tot"}</button>}
          <button className="btn sm" onClick={() => ctx.openDialog(<EditGoalDialog ctx={ctx} />)}>✏ Editează scop / fază</button>
          <button className={`btn sm${snap.freeze ? " bad" : ""}`}
            onClick={() => ctx.openDialog(<FreezeDialog ctx={ctx} />)}>
            {snap.freeze ? "▶ Deblochează build" : "⏸ Îngheață build"}</button>
        </div>
      </div>

      <PermissionCards ctx={ctx} />

      {snap.activeRuns.length > 0 && (
        <div className="card attn" style={{ marginBottom: 12 }}>
          <h3><span>⚙ Rulează acum ({snap.activeRuns.length})</span><span className="vb warn">protecție build activă</span></h3>
          {snap.activeRuns.map((ar, i) => (
            <div key={i} className="item"><div className="itmain">
              <div className="ithead">
                <span className="vb warn">{ar.what || "build"}</span><b>{ar.who || "extern"}</b>
                <span>{ar.source}</span>{ar.pid ? <span className="vb">pid {ar.pid}</span> : null}
                <time>{rel(ar.since)}</time>
              </div>
              <div className="ittxt"><code className="cmd">{ar.cmd}</code></div>
            </div></div>
          ))}
        </div>
      )}

      {snap.subagents.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3><span>🤖 Subagenți activi ({snap.subagents.length})</span><span className="vb">fără worktree · fișiere asociate</span></h3>
          {snap.subagents.map((sa, i) => (
            <div key={i} className="item">
              <Avatar handle={sa.by} color={colorOf(snap, sa.by)} small />
              <div className="itmain">
                <div className="ithead"><b>{sa.by}</b> → <b>{sa.name}</b>
                  {sa.task && <span className="id" style={{ fontFamily: "var(--mono)", fontSize: 12, color: "var(--a)", background: "var(--a-soft)", borderRadius: 5, padding: "1px 6px" }}>{sa.task}</span>}
                  <time>{rel(sa.at)}</time></div>
                <div className="ittxt">{sa.files.length
                  ? sa.files.map((f) => <code key={f} className="cmd" style={{ marginRight: 4 }}>{f}</code>)
                  : <span style={{ color: "var(--dim)" }}>fără fișiere declarate</span>}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="grid2">
        <div className={`card wide${att.total ? " attn" : ""}`}>
          <h3><span>⚡ Cere atenția ta</span>
            <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span className={`vb ${att.total ? "warn" : "ok"}`}>{att.total ? att.total + " lucruri" : "ești la zi ✓"}</span>
              {att.total > 0 && <button className="btn sm" title="Curăță toate elementele afișate acum (acordurile rămân)"
                onClick={() => ctx.setDismissed(new Set([...ctx.dismissed, ...att.allKeys]))}>🧹 Curăță tot</button>}
              {att.hiddenCount > 0 && <button className="btn sm" title="Afișează din nou elementele curățate"
                onClick={() => ctx.setDismissed(new Set())}>↺ ({att.hiddenCount})</button>}
            </span></h3>

          {att.plansPending.map((pl) => (
            <div key={pl.doc} className="item">
              <Avatar handle={pl.author} color={colorOf(snap, pl.author)} small />
              <div className="itmain">
                <div className="ithead"><b>{pl.author}</b>
                  <span className={`vb ${pl.status === "modificari_cerute" ? "warn" : "new"}`}>
                    📋 PLAN v{pl.version} · {pl.status === "modificari_cerute" ? "modificări cerute" : "așteaptă review"}</span>
                  <code className="cmd">{pl.doc}</code>
                  {pl.openComments > 0 && <span className="vb warn">{pl.openComments} comentarii</span>}
                  <time>{rel(pl.updatedAt)}</time></div>
                <div className="ittxt"><b>{pl.title}</b></div>
                <div className="itact">
                  <button className="btn sm pri" onClick={() => ctx.openDoc(pl.doc)}>📖 Revizuiește în Documente</button>
                  <button className="btn sm proceed" onClick={() => ctx.openDialog(<ProceedByDocDialog ctx={ctx} docName={pl.doc} />)}>🚀 Proceed</button>
                  <button className="btn sm" title="Ascunde" onClick={() => dismiss(attKey("plan", pl.doc + "@" + pl.version))}>✕</button>
                </div>
              </div>
            </div>
          ))}

          {att.pendingApprovals.map((ap) => (
            <div key={ap.id} className="item">
              <Avatar handle={ap.by} color={colorOf(snap, ap.by)} small />
              <div className="itmain">
                <div className="ithead"><b>{ap.by}</b>
                  <span className="vb warn">🔐 ACORD #{ap.id} · {ap.actionKind}</span>
                  <code className="cmd">{ap.scope}</code><time>{rel(ap.at)}</time></div>
                {ap.reason && <div className="ittxt">{ap.reason}</div>}
                <div className="itact">
                  <button className="btn sm ok" onClick={() => ctx.act(() => ctx.api.decideApproval(sid, ap.id, true), "Acord aprobat ✓")}>✓ Aprobă acord</button>
                  <button className="btn sm bad" onClick={() => ctx.act(() => ctx.api.decideApproval(sid, ap.id, false), "Acord refuzat.")}>✕ Refuză</button>
                  <button className="btn sm" title="Ascunde" onClick={() => dismiss(attKey("ap", ap.id))}>✕</button>
                </div>
              </div>
            </div>
          ))}

          {att.questions.map((m) => (
            <div key={m.n} className="item">
              <Avatar handle={m.from} color={colorOf(snap, m.from)} small />
              <div className="itmain">
                <div className="ithead"><b>{m.from}</b><span className="tip întrebare">întrebare</span>
                  <button className="jump" onClick={() => ctx.jumpMsg(m.n)}>#{m.n}</button><time>{rel(m.at)}</time></div>
                <Snippet text={m.text} max={320} />
                <div className="itact">
                  <button className="btn sm pri" onClick={() => ctx.replyTo(m.n)}>💬 Răspunde</button>
                  <button className="btn sm" onClick={() => ctx.jumpMsg(m.n)}>Vezi context</button>
                  <button className="btn sm" title="Ascunde" onClick={() => dismiss(attKey("msg", m.n))}>✕</button>
                </div>
              </div>
            </div>
          ))}

          {att.blocks.map((m) => (
            <div key={m.n} className="item">
              <Avatar handle={m.from} color={colorOf(snap, m.from)} small />
              <div className="itmain">
                <div className="ithead"><b>{m.from}</b><span className="tip blocaj">blocaj</span>
                  <button className="jump" onClick={() => ctx.jumpMsg(m.n)}>#{m.n}</button><time>{rel(m.at)}</time></div>
                <Snippet text={m.text} max={320} />
                <div className="itact">
                  <button className="btn sm pri" onClick={() => ctx.replyTo(m.n)}>💬 Deblochează</button>
                  <button className="btn sm" title="Ascunde" onClick={() => dismiss(attKey("msg", m.n))}>✕</button>
                </div>
              </div>
            </div>
          ))}

          {att.durRev.map((r) => (
            <div key={r.id} className="item">
              <Avatar handle={r.by} color={colorOf(snap, r.by)} small />
              <div className="itmain">
                <div className="ithead"><b>{r.by}</b>
                  <span className={`vb ${VCLS[r.verdict]}`}>{VL[r.verdict]}</span>
                  <span>pe <b>{r.task || r.about}</b></span><time>{rel(r.at)}</time></div>
                <Snippet text={r.text || ""} max={280} />
                <div className="itact">
                  <button className="btn sm" onClick={() => ctx.goTab("tablou")}>Vezi în Tablou</button>
                  <button className="btn sm" title="Ascunde" onClick={() => dismiss(attKey("rev", r.id))}>✕</button>
                </div>
              </div>
            </div>
          ))}

          {att.blkTasks.map((t) => (
            <div key={t.id} className="item">
              <span className="vb bad">⛔ {t.id}</span>
              <div className="itmain"><div className="ittxt"><b>{t.title}</b> ({t.lane})</div></div>
              <button className="btn sm" onClick={() => ctx.goTab("tablou")}>Deschide</button>
              <button className="btn sm" title="Ascunde" onClick={() => dismiss(attKey("blk", t.id + "@" + (t.at || "")))}>✕</button>
            </div>
          ))}

          {!att.total && <div style={{ color: "var(--dim)", fontSize: 14 }}>Nicio întrebare, propunere neaprobată sau blocaj în așteptare.</div>}
        </div>

        <div className="card">
          <h3><span>📄 Documente recente</span>
            <button className="btn sm" onClick={() => ctx.goTab("docs")}>Toate ({snap.docs.length}) →</button></h3>
          {docsSorted.slice(0, 5).map((d) => (
            <div key={d.name} className="item"
              onContextMenu={(e) => ctx.ctxMenu(e, d.name, [
                { label: "Deschide în Documente", icon: "📖", fn: () => ctx.openDoc(d.name) },
                { label: "Copiază numele", icon: "📋", fn: () => navigator.clipboard.writeText(d.name).then(() => ctx.toast("Copiat.")) },
              ])}>
              <div className="itmain">
                <div className="ithead"><code className="cmd">{d.name}</code>
                  {ctx.unreadDocs.has(d.name) && <span className="vb new">NOU</span>}
                  <time>{rel(d.mtime)}</time></div>
                <div style={{ fontSize: 12.5, color: "var(--dim)" }}>{kb(d.size)}</div>
              </div>
              <button className="btn sm pri" onClick={() => ctx.openDoc(d.name)}>📖 Citește</button>
            </div>
          ))}
          {!docsSorted.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>Niciun document atașat încă.</div>}
        </div>

        <div className="card">
          <h3><span>👥 Echipă live ({team.length})</span>
            <button className="btn sm pri" title="Invită un agent nou"
              onClick={() => ctx.openDialog(<InviteTextDialog ctx={ctx} />)}>+ Invită</button></h3>
          {team.map((x) => (
            <div key={x.p.handle} className="agent-row"
              onContextMenu={(e) => ctx.ctxMenu(e, x.p.handle, [
                { label: "🔔 Notifică să verifice canalul", fn: () => ctx.act(() => ctx.api.nudge(sid, x.p.handle), "Notificat.") },
                { label: x.status === "eliminat" ? "▶ Reactivează" : "⏸ Dezactivează", fn: () => ctx.act(
                  () => ctx.api.setParticipantStatus(sid, x.p.handle, x.status === "eliminat" ? "activ" : "eliminat"), "Status actualizat.") },
                "---",
                { label: "🗑 Elimină definitiv", danger: true, fn: () => ctx.openDialog(<RemoveParticipantDialog ctx={ctx} handle={x.p.handle} />) },
              ])}>
              <span className={`dot ${x.dotCls}`} />
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  <b style={{ color: x.p.color }}>{x.p.handle}</b>
                  {x.status === "eliminat" && <span className="vb bad">eliminat</span>}
                  {x.unread > 0 && <span className="vb warn">{x.unread} necitite</span>}
                  {x.status !== "eliminat" && x.unread > 0 && x.ageMin >= 2 && (
                    <span className="vb" title="Client fără hook activ sau inactiv — folosește canal_sync / canal asteapta">⏳ așteaptă sync</span>
                  )}
                  <small style={{ color: "var(--dim2)", fontSize: 11.5 }}>{rel(x.p.lastSeen)}</small>
                </div>
                <div style={{ fontSize: 12.5, color: "var(--dim)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={x.p.role || ""}>
                  {x.cur
                    ? `${(ST[x.cur.state] || ST.preluata).icon} ${x.cur.id}: ${x.cur.title}`
                    : `${x.mine.filter((t) => t.state === "facut").length}/${x.mine.length} sarcini făcute`}
                  {x.p.role ? " · " + x.p.role : ""}
                </div>
              </div>
              <div style={{ display: "flex", gap: 4, alignItems: "center", flexShrink: 0 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--dim)" }}>{x.pct}%</span>
                <button className="btn sm" title="Notifică să verifice canalul"
                  onClick={() => ctx.act(() => ctx.api.nudge(sid, x.p.handle), "Notificat.")}>🔔</button>
                <button className={`btn sm${x.status === "eliminat" ? " ok" : ""}`}
                  title={x.status === "eliminat" ? "Reactivează" : "Dezactivează"}
                  onClick={() => ctx.act(() => ctx.api.setParticipantStatus(
                    sid, x.p.handle, x.status === "eliminat" ? "activ" : "eliminat"), "Status actualizat.")}>
                  {x.status === "eliminat" ? "▶" : "⏸"}</button>
                <button className="btn sm bad" title="Elimină definitiv din sesiune (mesajele rămân)"
                  onClick={() => ctx.openDialog(<RemoveParticipantDialog ctx={ctx} handle={x.p.handle} />)}>🗑</button>
              </div>
              <div className="bar"><i style={{ width: `${x.mine.length ? x.pct : 0}%`, background: x.p.color }} /></div>
            </div>
          ))}
          {!team.length && <div style={{ color: "var(--dim)" }}>Încă niciun agent.</div>}
        </div>

        <div className="card wide">
          <h3><span>📊 Progres plan &amp; Ultimele rulări teste</span>
            <span><b>{pr.pct}%</b> ({pr.done}/{pr.n} făcute · {pr.wip} în lucru · {pr.blk} blocate)</span></h3>
          <div className="seg">
            {snap.tasks.map((t) => (
              <i key={t.id} title={`${t.id}: ${t.state}`} style={{ flex: 1 }}
                className={t.state === "facut" ? "d" : t.state === "blocaj" ? "b"
                  : t.state === "in_lucru" || t.state === "reluat" ? "w" : "r"} />
            ))}
          </div>
          <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
            {snap.runs.slice(0, 4).map((r) => (
              <div key={r.id} className="item" style={{ padding: "6px 10px" }}>
                <span className={`vb ${!r.endedAt ? "warn" : r.exitCode === 0 ? "ok" : "bad"}`}>
                  {!r.endedAt ? "⏳ rulează" : r.exitCode === 0 ? "✔ exit 0" : "✖ exit " + r.exitCode}</span>
                <div className="itmain"><code style={{ fontFamily: "var(--mono)", fontSize: 13 }}>{r.command}</code></div>
                <span style={{ fontSize: 12.5, color: "var(--dim)" }}>
                  {r.by} · {r.durationS ? r.durationS.toFixed(1) + "s" : ""} · {rel(r.at)}</span>
              </div>
            ))}
            {!snap.runs.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>Nicio rulare prin `canal serial` încă.</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
