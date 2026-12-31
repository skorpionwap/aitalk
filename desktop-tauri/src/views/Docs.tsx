import { citesteCiorna, scrieCiorna, stergeCiorna, useOcupat } from "../lib/ciorne";
import React from "react";
import type { ViewProps } from "../components/context";
import type { DocComment, PlanComment, PlanDetail } from "../api/types";
import { Avatar, Fmt, Icon, SPRITE, colorOf, mdClick } from "../components/ui";
import {
  NewDocDialog, ProceedByDocDialog, ProceedDialog, RequestChangesDialog, ResolveCommentDialog, SelectionCommentDialog,
} from "../components/Dialogs";
import { esc, kb, md, rel, slugSec } from "../lib/md";

/* Comentarii unificate plan + document obișnuit: PlanComment pentru planuri (fluxul
   lor e rezolvare/redeschidere), DocComment pentru documente (deschis→trimis prin
   „📨 Cere review”, un singur mesaj în canal — #48). docOnly marchează ce vine din
   documente, ca cardul să știe ce acțiuni are (ștergere, nu rezolvare). */
type AnyComment = PlanComment & { docOnly?: boolean };

/* 📄 Documente — paritate cu web: listă 265px cu filtru +Doc, secțiuni Planuri/Documente
   cu numărători și badge-uri, reader markdown + TOC 215px cu ancore, docbar
   (Trimite ca Plan, Extinde/Standard, Copiază, Editează+salvează), plan banner
   (stare, versiuni, diff toggle, comentariu general, Trimite review, Proceed),
   graf faze, diff box, comentarii pe secțiuni (fire, rezolvă/redeschide, drafturi),
   highlight citate clicabil, comentariu pe selecție, anti-pierdere text la re-render. */

function planStatusPill(st: string) {
  if (st === "aprobat") return <span className="vb ok">✔ Aprobat · Proceed</span>;
  if (st === "modificari_cerute") return <span className="vb warn">🔄 Modificări cerute</span>;
  if (st === "inlocuit") return <span className="vb">Versiune anterioară</span>;
  if (st === "abandonat") return <span className="vb bad">Abandonat</span>;
  return <span className="vb new"><Icon name="file" className="s14" />În revizie</span>;
}

function docCommentToAny(c: DocComment): AnyComment {
  return { id: c.id, author: c.author, sectionAnchor: c.sectionAnchor, sectionTitle: c.sectionTitle,
    text: c.text, quote: c.quote, status: c.status, at: c.ts, docOnly: true };
}

function DiffBox({ diff }: { diff: NonNullable<PlanDetail["diff"]> }) {
  if (!diff.hasChanges) {
    return <div className="diffbox"><div className="diffhead">
      <b>🔍 Diff v{diff.from} → v{diff.to}</b><span>Nicio diferență de conținut</span></div></div>;
  }
  return (
    <div className="diffbox">
      <div className="diffhead"><b>🔍 Schimbări față de v{diff.from}</b>
        <span><b style={{ color: "var(--ok)" }}>+{diff.added}</b> / <b style={{ color: "var(--bad)" }}>-{diff.removed}</b> linii</span></div>
      <pre className="diffpre">{diff.text.split("\n").map((ln, i) => {
        const cls = ln.startsWith("@@") ? "hunk"
          : ln.startsWith("+") && !ln.startsWith("+++") ? "add"
          : ln.startsWith("-") && !ln.startsWith("---") ? "del" : "";
        return <span key={i} className={`diffline ${cls}`}>{ln}</span>;
      })}</pre>
    </div>
  );
}

export function DocsView({ ctx }: { ctx: ViewProps }) {
  const { snap, sid } = ctx;
  const [filter, setFilter] = React.useState("");
  const [editing, setEditing] = React.useState(false);
  const [editText, setEditText] = React.useState("");
  const [docText, setDocText] = React.useState<string | null>(null);
  const [loadedFor, setLoadedFor] = React.useState<string | null>(null);
  const [, odata] = useOcupat();
  const [editingFor, setEditingFor] = React.useState<string | null>(null);
  const [plan, setPlan] = React.useState<PlanDetail | null>(null);
  const [planVer, setPlanVer] = React.useState<number | undefined>(undefined);
  const [docCms, setDocCms] = React.useState<AnyComment[] | null>(null);
  const [showDiff, setShowDiff] = React.useState(false);
  const [openBoxes, setOpenBoxes] = React.useState<Set<string>>(new Set());
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  const [selPop, setSelPop] = React.useState<{ x: number; y: number; quote: string; anchor: string; title: string } | null>(null);
  const readerRef = React.useRef<HTMLDivElement>(null);
  const readerScroll = React.useRef<Record<string, number>>({});
  const loadToken = React.useRef(0);

  const filtruNorm = filter.trim().toLowerCase();
  const docsSorted = [...snap.docs].sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)))
    .filter((d) => !filtruNorm || d.name.toLowerCase().includes(filtruNorm));
  const planOf = (name: string) => snap.plans.find((p) => p.doc === name);
  const planDocs = docsSorted.filter((d) => Boolean(planOf(d.name)));
  const otherDocs = docsSorted.filter((d) => !planOf(d.name));

  const docName = ctx.docName && snap.docs.some((d) => d.name === ctx.docName)
    ? ctx.docName
    : (planDocs[0] || docsSorted[0])?.name || null;
  const meta = snap.docs.find((d) => d.name === docName);
  const isPlanDoc = docName ? Boolean(planOf(docName)) : false;

  // mulțimea de planuri memoizată pe CONȚINUT: snap.plans e array nou la
  // fiecare snapshot, iar identitatea lui schimba `load` (și efectele care
  // depind de el) la fiecare refresh, deși planurile erau aceleași
  const planNamesKey = snap.plans.map((p) => p.doc).join("\n");
  const planDocNames = React.useMemo(
    () => new Set(planNamesKey ? planNamesKey.split("\n") : []), [planNamesKey]);

  const load = React.useCallback(async (name: string, ver?: number) => {
    const mine = ++loadToken.current;
    try {
      const [text, pl, cms] = await Promise.all([
        ctx.api.readDoc(sid, name),
        planDocNames.has(name) ? ctx.api.planDetail(sid, name, ver).catch(() => null) : Promise.resolve(null),
        planDocNames.has(name) ? Promise.resolve(null) : ctx.api.docComments(sid, name).catch(() => null),
      ]);
      if (mine !== loadToken.current) return;
      setDocText(text); setPlan(pl);
      setDocCms(cms ? cms.map(docCommentToAny) : null);
      setLoadedFor(name);
    } catch (e) {
      if (mine === loadToken.current) {
        setDocText(null); setPlan(null); setDocCms(null); setLoadedFor(null); ctx.toast((e as Error).message);
      }
    }
  }, [sid, ctx.api, ctx.toast, planDocNames]);

  // `load` prin ref: efectul de mai jos resetează starea de editare și are
  // voie să ruleze DOAR la schimbarea documentului/sesiunii; dacă ar depinde
  // de identitatea lui `load`, un snapshot nou ar putea închide editarea.
  // Deps sunt complete formal (docName, sid, markDocSeen stabil din shell).
  const loadRef = React.useRef(load);
  loadRef.current = load;
  const markDocSeen = ctx.markDocSeen;
  React.useEffect(() => {
    setEditing(false); setPlanVer(undefined); setShowDiff(false); setSelPop(null);
    if (docName) {
      markDocSeen(docName); loadRef.current(docName);
      const c = citesteCiorna<{ text: string; baza: string }>(`doc:${sid}:${docName}`);
      if (c) { bazaEditare.current = c.baza; setEditText(c.text); setEditingFor(docName); setEditing(true); }
    }
  }, [docName, sid, markDocSeen]);

  // versiunea de pe disc de la care a pornit editarea
  const bazaEditare = React.useRef("");
  const renuntaLaEditare = () => { stergeCiorna(`doc:${sid}:${docName}`); setEditing(false); };
  // reîncarcă la schimbarea documentului pe disc (mtime/size), fără a pierde drafturi/editarea
  const metaSig = meta ? `${meta.mtimeNs || meta.mtime}:${meta.size}` : "";
  const prevSig = React.useRef<{ doc: string | null; sig: string }>({ doc: null, sig: "" });
  React.useEffect(() => {
    if (editing) return; // versiunea citită rămâne cea de dinainte: la ieșire din editare se reîncarcă
    if (docName && metaSig && prevSig.current.doc === docName && prevSig.current.sig && prevSig.current.sig !== metaSig) {
      load(docName, planVer);
    }
    prevSig.current = { doc: docName, sig: metaSig };
  }, [docName, metaSig, editing, planVer, load]);

  React.useEffect(() => {
    if (docName && loadedFor === docName && readerRef.current) {
      readerRef.current.scrollTop = readerScroll.current[docName] || 0;
    }
  }, [docName, loadedFor]);
  const loaded = docName !== null && loadedFor === docName;
  const src = loaded ? ((plan && plan.content) || docText || "") : "";
  const isMd = docName ? /\.md$/i.test(docName) || (/\.txt$/i.test(docName) && /^(#{1,6}\s|[-*]\s|\*\*|```)/m.test(src)) : false;
  const headings = React.useMemo(() =>
    [...src.replace(/^```[\s\S]*?^```/gm, "").matchAll(/^(#{1,3})\s+(.+)$/gm)]
      .map((m, idx) => ({ lvl: m[1].length, text: m[2], idx })), [src]);

  // secțiuni cu ancore (aceeași slugificare ca web) pentru firele de comentarii
  const sections = React.useMemo(() => {
    const used: Record<string, number> = {};
    return headings.filter((h) => h.lvl <= 3).map((h) => {
      const base = slugSec(h.text);
      const cnt = (used[base] || 0) + 1; used[base] = cnt;
      return { anchor: cnt === 1 ? base : `${base}-${cnt}`, title: h.text, lvl: h.lvl, idx: h.idx };
    });
  }, [headings]);

  // comentarii unificate: planurile din planDetail, documentele din API-ul Lot 3
  const allCms: AnyComment[] = plan ? plan.comments : (docCms || []);
  const commentsBySec = React.useMemo(() => {
    const map = new Map<string, AnyComment[]>();
    for (const cm of allCms) {
      const a = cm.sectionAnchor || "sec-general";
      map.set(a, [...(map.get(a) || []), cm]);
    }
    return map;
  }, [allCms]);

  const latestV = plan?.versions.length ? plan.versions[plan.versions.length - 1].version : plan?.version || 1;
  const canPlanBtn = !isPlanDoc && docName && /\.(md|txt)$/i.test(docName);

  const renderDocItem = (d: (typeof docsSorted)[number]) => {
    const pl = planOf(d.name);
    const badge = pl ? (pl.status === "aprobat" ? <small className="ok">ok v{pl.version}</small>
      : pl.status === "modificari_cerute" ? <small className="warn">modificări v{pl.version}</small>
        : <small>v{pl.version}</small>) : null;
    return (
      <button key={d.name} className={`docitem${d.name === docName ? " on" : ""}`}
        title={`${d.name} · ${kb(d.size)} · ${rel(d.mtime)}${pl && pl.openComments ? ` · ${pl.openComments} comentarii` : ""}`}
        onClick={() => ctx.setDocName(d.name)}
        onContextMenu={(e) => ctx.ctxMenu(e, d.name, [
          { label: "Deschide", icon: "file", fn: () => ctx.setDocName(d.name) },
          { label: "Copiază numele", icon: "copy", fn: () => navigator.clipboard.writeText(d.name).then(() => ctx.toast("Copiat.")) },
          ...(pl ? [{ label: "🚀 Proceed", fn: () => ctx.openDialog(
            <ProceedByDocDialog ctx={ctx} docName={d.name} />) }] : []),
          "---",
          { label: "Șterge…", icon: "trash", danger: true, fn: () => ctx.openDialog(
            <DeleteDocDialog ctx={ctx} docName={d.name}
              planInRevizie={Boolean(pl && (pl.status === "in_revizie" || pl.status === "modificari_cerute"))} />) },
        ])}>
        <Icon name="file" className="s14" />
        <span className="dn">{d.name}</span>
        {ctx.unreadDocs.has(d.name) && <span className="vb new">NOU</span>}
        {pl && pl.openComments ? <small className="warn">{pl.openComments} com.</small> : null}
        {badge}
      </button>
    );
  };

  const commentCard = (cm: AnyComment) => {
    const isRes = cm.status === "rezolvat";
    const isTrimis = cm.docOnly && cm.status === "trimis";
    return (
      <div key={cm.id} className={`plan-cm-card${isRes || isTrimis ? " done" : ""}`} data-cmcard={cm.id}>
        <div className="ithead" style={{ marginBottom: 4 }}>
          <b style={{ color: colorOf(snap, cm.author) }}>{cm.author}</b>
          <span className={`vb ${isRes || isTrimis ? "ok" : "warn"}`}>
            {isRes ? "✓ rezolvat" : isTrimis ? "📨 trimis" : "deschis"}</span>
          <span style={{ fontSize: 11.5, color: "var(--dim)" }}>#{cm.id}</span>
          <time>{rel(cm.at)}</time>
        </div>
        {cm.quote && <div className="plan-quote">„{cm.quote}”</div>}
        <div style={{ wordBreak: "break-word", lineHeight: 1.5 }}><Fmt text={cm.text} /></div>
        {cm.replyText && (
          <div style={{ marginTop: 5, paddingTop: 5, borderTop: "1px dashed var(--line)", fontSize: 12.5, color: "var(--ok)" }}>
            ↳ <b>{cm.resolvedBy || "agent"}</b>: <Fmt text={cm.replyText} />
          </div>
        )}
        <div style={{ marginTop: 6, display: "flex", gap: 6, justifyContent: "flex-end" }}>
          {cm.docOnly
            ? <button className="btn sm bad" title={cm.status === "trimis" ? "A deja plecat în review — nu se mai șterge" : "Șterge comentariul (nu pleacă în canal)"}
                disabled={cm.status === "trimis"}
                onClick={() => ctx.act(async () => {
                  await ctx.api.deleteDocComment(sid, docName!, cm.id);
                  if (docName) load(docName);
                }, "Comentariu șters.")}><Icon name="trash" className="s14" />Șterge</button>
            : (!isRes
              ? <button className="btn sm ok" onClick={() => ctx.openDialog(
                  <ResolveCommentDialog ctx={ctx} commentId={cm.id} onDone={() => docName && load(docName, planVer)} />)}><Icon name="check" className="s14" />Rezolvă</button>
              : <button className="btn sm" onClick={() => ctx.act(async () => {
                  await ctx.api.resolvePlanComment(sid, cm.id, undefined, true);
                  if (docName) load(docName, planVer);
                })}><Icon name="refresh" className="s14" />Redeschide</button>)}
        </div>
      </div>
    );
  };

  const verKey = plan ? `v${plan.version}` : "doc";
  const thread = (anchor: string, title: string, list: AnyComment[]) => {
    const boxKey = `${docName}:${verKey}:${anchor}`;
    const open = openBoxes.has(boxKey);
    return (
      <div key={boxKey} className="plan-thread">
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--dim)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span><Icon name="chat" className="s14" />Review — {title}</span>
          {!open && <button className="btn sm" onClick={() => setOpenBoxes(new Set(openBoxes).add(boxKey))}>+ Adaugă comentariu</button>}
        </div>
        {list.map(commentCard)}
        {open && (
          <div className="plan-cm-box">
            <textarea className="plan-cm-input" placeholder={`Scrie observația pentru „${title}”…`}
              value={drafts[boxKey] || ""}
              onChange={(e) => setDrafts({ ...drafts, [boxKey]: e.target.value })}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  (e.currentTarget.parentElement?.querySelector("[data-sendcm]") as HTMLButtonElement)?.click();
                }
              }} />
            <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
              <button className="btn sm pri" data-sendcm onClick={() => {
                const text = (drafts[boxKey] || "").trim();
                if (!text) return ctx.toast("Scrie un comentariu mai întâi.");
                odata(() => ctx.act(async () => {
                  if (plan) {
                    await ctx.api.planComment(sid, docName!, plan.version, anchor, title, text);
                  } else {
                    await ctx.api.addDocComment(sid, docName!, { anchor, title, text });
                  }
                  setDrafts({ ...drafts, [boxKey]: "" });
                  setOpenBoxes((prev) => { const n = new Set(prev); n.delete(boxKey); return n; });
                  load(docName!, planVer);
                }, plan ? "Comentariu adăugat." : "Comentariu salvat pe document."));
              }}>Trimite comentariul</button>
              <button className="btn sm" onClick={() =>
                setOpenBoxes((prev) => { const n = new Set(prev); n.delete(boxKey); return n; })}>Închide</button>
            </div>
          </div>
        )}
      </div>
    );
  };

  // reader cu fire de comentarii inserate după titlurile de secțiune + highlight citate
  const readerHtml = React.useMemo(() => {
    if (!isMd) return "";
    let html = md(src, true, true);
    // highlight citate (mark.plan-hl) — doar în noduri text, niciodată în atribute HTML
    for (const cm of allCms) {
      const q = (cm.quote || "").trim();
      if (q.length < 2) continue;
      const eq = esc(q);
      const muted = cm.status === "rezolvat" || cm.status === "trimis";
      const markOpen = `<mark class="plan-hl${muted ? " done" : ""}" data-cmid="${cm.id}" title="#${cm.id} (${esc(cm.author)}): ${esc(cm.text)}">`;
      const parts = html.split(/(<[^>]+>)/g);
      let replaced = false;
      let markDepth = 0;
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (part.startsWith("<")) {
          if (/^<mark[\s>]/i.test(part)) markDepth++;
          else if (/^<\/mark>/i.test(part) && markDepth > 0) markDepth--;
          continue;
        }
        if (!replaced && markDepth === 0) {
          const idx = part.indexOf(eq);
          if (idx >= 0) {
            parts[i] = part.slice(0, idx) + markOpen + eq + "</mark>" + part.slice(idx + eq.length);
            replaced = true;
          }
        }
      }
      if (replaced) html = parts.join("");
    }
    return html;
  }, [src, isMd, allCms]);

  const arataCard = (card: HTMLElement) => {
    card.scrollIntoView?.({ behavior: "smooth", block: "center" });
    card.style.outline = "2px solid var(--a)";
    window.setTimeout(() => { card.style.outline = ""; }, 1800);
  };
  const cmCurent = React.useRef(-1);
  React.useEffect(() => { cmCurent.current = -1; }, [docName, planVer]);
  const urmatorulComentariu = () => {
    const carduri = [...(readerRef.current?.querySelectorAll<HTMLElement>("[data-cmcard]") || [])];
    if (!carduri.length) return ctx.toast("Comentariile încă se încarcă.");
    cmCurent.current = (cmCurent.current + 1) % carduri.length;
    arataCard(carduri[cmCurent.current]);
  };

  const onReaderClick = (e: React.MouseEvent) => {
    const mark = (e.target as HTMLElement).closest<HTMLElement>("mark.plan-hl");
    if (mark?.dataset.cmid) {
      const card = readerRef.current?.querySelector(`[data-cmcard="${mark.dataset.cmid}"]`) as HTMLElement | null;
      if (card) arataCard(card);
      return;
    }
    mdClick(ctx.jumpMsg, ctx.toast)(e);
  };

  // Subliniere vizuală, non-persistentă (ca în prototip): încadrează selecția
  // curentă din reader în <mark class="hly">. Se pierde la re-render — e doar vizual.
  const wrapSelection = () => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const mark = document.createElement("mark");
    mark.className = "hly";
    try { mark.appendChild(range.extractContents()); range.insertNode(mark); } catch { return; }
    sel.removeAllRanges();
  };

  const checkSelection = () => {
    const sel = window.getSelection();
    const reader = readerRef.current;
    if (!sel || sel.isCollapsed || !sel.rangeCount || !reader) return setSelPop(null);
    const range = sel.getRangeAt(0);
    if (!reader.contains(range.startContainer) || !reader.contains(range.endContainer)) return setSelPop(null);
    if (range.startContainer.parentElement?.closest(".plan-thread, .diffbox, button")) return setSelPop(null);
    const quote = sel.toString().replace(/\s+/g, " ").trim();
    if (quote.length < 2) return setSelPop(null);
    let anchor = "sec-general", title = "General";
    reader.querySelectorAll("h2[data-sec], h3[data-sec]").forEach((h) => {
      if (h.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING) {
        anchor = (h as HTMLElement).dataset.sec || anchor;
        title = (h as HTMLElement).dataset.stitle || h.textContent?.trim() || title;
      }
    });
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) return setSelPop(null);
    setSelPop({
      x: Math.min(window.innerWidth - 110, Math.max(110, rect.left + rect.width / 2)),
      y: Math.max(46, rect.top), quote: quote.slice(0, 600), anchor, title,
    });
  };

  const toggleBox = React.useCallback((k: string) => setOpenBoxes((prev) => {
    const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n;
  }), []);

  const orphanAndGen = [
    ...(commentsBySec.get("sec-general") || []),
    ...[...commentsBySec.entries()]
      .filter(([a]) => a !== "sec-general" && !sections.some((s) => s.anchor === a))
      .flatMap(([, arr]) => arr),
  ];
  const genBoxKey = `${docName}:${verKey}:sec-general`;
  const phaseNodes = plan ? headings.filter((h) => h.lvl === 2) : [];
  const openDocCount = (docCms || []).filter((c) => c.status === "deschis").length;

  return (
    <div className="doclayout" style={{ height: "100%", ...(ctx.wideRead ? { gridTemplateColumns: "1fr", flex: 1, minHeight: 0 } : {}) }}>
      {/* cititul mare: doar documentul; lista revine la «Standard» sau Esc */}
      <div className="doclist" style={ctx.wideRead ? { display: "none" } : undefined}>
        <div className="dltitle">
          <h1 className="vtitle-s"><Icon name="file" className="s14" />Documente</h1>
          <button className="btn sm pri" onClick={() => ctx.openDialog(<NewDocDialog ctx={ctx} />, true)}>+ Doc</button>
        </div>
        <div className="dlhead">
          <input className="inp" placeholder="Filtrează după nume…" value={filter}
            style={{ flex: 1 }}
            onChange={(e) => setFilter(e.target.value)} />
        </div>
        <div className="docsec">Planuri ({planDocs.length})</div>
        {planDocs.map(renderDocItem)}
        {!planDocs.length && <div style={{ padding: "9px 11px", fontSize: 12, color: "var(--dim)", borderBottom: "1px solid var(--line)" }}>
          Niciun plan depus încă (sau folosește „📋 Trimite ca Plan”).</div>}
        <div className="docsec">Alte documente ({otherDocs.length})</div>
        {otherDocs.map(renderDocItem)}
        {!otherDocs.length && <div className="empty" style={{ margin: 10 }}>Niciun document.</div>}
      </div>

      <div className="docpane" id="docpane">
        {!docName && <div className="empty">Selectează sau încarcă un document din stânga.</div>}
        {docName && editing && (
          <>
            <div className="docbar"><b>Editare: {docName}</b>
              <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                <button className="btn sm pri" disabled={editingFor !== docName} onClick={() => ctx.act(async () => {
                  if (editingFor !== docName) throw new Error("Documentul nu a fost încărcat — nu salvez peste el.");
                  if (bazaEditare.current && metaSig && bazaEditare.current !== metaSig) {
                    bazaEditare.current = metaSig;
                    scrieCiorna(`doc:${sid}:${docName}`, { text: editText, baza: metaSig });
                    throw new Error("Documentul s-a schimbat între timp (l-a rescris altcineva). Apasă din nou «Salvează» ca să-l înlocuiești, sau «Anulează» ca să vezi versiunea nouă.");
                  }
                  await ctx.api.saveDoc(sid, docName, editText, false);
                  stergeCiorna(`doc:${sid}:${docName}`);
                  setEditing(false); setEditingFor(null); load(docName, planVer);
                }, "Document salvat.")}>💾 Salvează</button>
                <button className="btn sm" onClick={renuntaLaEditare}>Anulează</button>
              </span></div>
            <textarea value={editText} onChange={(e) => {
              setEditText(e.target.value);
              scrieCiorna(`doc:${sid}:${docName}`, { text: e.target.value, baza: bazaEditare.current });
            }}
              style={{ flex: 1, width: "100%", border: 0, padding: 14, fontFamily: "var(--mono)", fontSize: 14, lineHeight: 1.55, background: "var(--panel)", outline: "none", resize: "none" }} />
          </>
        )}
        {docName && !editing && (
          <>
            <div className="docbar">
              <b className="fn">{docName}</b>
              {plan && (
                <>
                  {planStatusPill(plan.status)}
                  <select aria-label="Versiune" value={plan.version}
                    onChange={(e) => { const v = +e.target.value; setPlanVer(v); load(docName, v); }}>
                    {plan.versions.map((v) => (
                      <option key={v.version} value={v.version}>
                        v{v.version}{v.version === latestV ? " (curentă)" : ""}{v.status === "aprobat" ? " ✔" : ""}
                      </option>
                    ))}
                  </select>
                  {plan.diff && (
                    <button className={`btn sm${showDiff ? " pri" : ""}`} onClick={() => setShowDiff(!showDiff)}>
                      <Icon name="branch" className="s14" />Diff v{plan.diff.from}→v{plan.diff.to} (+{plan.diff.added}/-{plan.diff.removed})</button>
                  )}
                </>
              )}
              {canPlanBtn && <button className="btn sm" disabled={!loaded} onClick={() => ctx.act(async () => {
                await ctx.api.submitPlan(sid, docName); load(docName);
              }, "Document marcat ca Plan și pus în faza planificare.")}>Trimite ca Plan</button>}
              <span className="sp" />
              {allCms.length > 0 && (
                <button className="btn sm" title="Sari la comentariul următor din document" onClick={urmatorulComentariu}>
                  Următorul comentariu</button>
              )}
              {!isPlanDoc && (
                <>
                  <button className="btn sm" onClick={() => toggleBox(genBoxKey)}>
                    Comentariu general{orphanAndGen.length ? ` (${orphanAndGen.length})` : ""}</button>
                  <button className="btn sm warn" title="Trimite toate comentariile salvate într-un singur mesaj către autor"
                    onClick={() => ctx.openDialog(
                      <DocReviewDialog ctx={ctx} docName={docName} openCount={openDocCount}
                        onDone={() => docName && load(docName)} />)}>
                    Cere review{openDocCount ? ` (${openDocCount})` : ""}</button>
                </>
              )}
              {plan && plan.status !== "aprobat" && plan.status !== "inlocuit" && (
                <button className="btn sm" onClick={() => setOpenBoxes(new Set(openBoxes).add(genBoxKey))}>Comentariu general</button>
              )}
              <button className="btn sm" disabled={!loaded} onClick={async () => {
                try { await navigator.clipboard.writeText(src); ctx.toast("Conținut copiat."); }
                catch { ctx.toast("Nu pot copia automat."); }
              }}>Copiază</button>
              <button className="btn sm" disabled={!loaded}
                title={loaded ? "" : "Documentul se încarcă…"}
                onClick={() => { bazaEditare.current = metaSig; setEditText(docText ?? src); setEditingFor(docName); setEditing(true); }}>Editează</button>
              <button className="btn sm bad"
                title="Șterge documentul și comentariile lui (cere confirmare)"
                onClick={() => {
                  const plInfo = planOf(docName);
                  const inRevizie = Boolean(
                    (plan && (plan.status === "in_revizie" || plan.status === "modificari_cerute"))
                    || (plInfo && (plInfo.status === "in_revizie" || plInfo.status === "modificari_cerute")),
                  );
                  ctx.openDialog(<DeleteDocDialog ctx={ctx} docName={docName} planInRevizie={inRevizie} />);
                }}>Șterge</button>
              <button className="btn sm" onClick={() => ctx.setWideRead(!ctx.wideRead)}>
                {ctx.wideRead ? "⤡ Standard" : "⤢ Extinde"}</button>
              {plan && plan.status !== "aprobat" && plan.status !== "inlocuit" && (
                <>
                  <button className="btn sm warn" title="Trimite toate comentariile salvate către autor"
                    onClick={() => ctx.openDialog(
                      <RequestChangesDialog ctx={ctx} docName={docName} plan={plan} onDone={() => load(docName, planVer)} />)}>
                    Trimite review{plan.openComments ? ` (${plan.openComments})` : ""}</button>
                  <button className="btn sm proceed" onClick={() => ctx.openDialog(
                    <ProceedDialog ctx={ctx} docName={docName} plan={plan} onDone={() => load(docName, planVer)} />)}>
                    <Icon name="check" className="s14" />Proceed</button>
                </>
              )}
              {plan && plan.version < latestV && (
                <button className="btn sm pri" onClick={() => { setPlanVer(latestV); load(docName, latestV); }}>
                  Vezi v{latestV} (curentă)</button>
              )}
            </div>

            <div className={`docsplit${isMd && headings.length > 1 ? "" : " notoc"}`}>
              <div className="reader mdtext" id="reader" ref={readerRef}
                onClick={onReaderClick}
                onMouseUp={() => window.setTimeout(checkSelection, 10)}
                onKeyUp={() => window.setTimeout(checkSelection, 10)}
                onScroll={(e) => {
                  setSelPop(null);
                  if (docName) readerScroll.current[docName] = e.currentTarget.scrollTop;
                }}>
                <p className="doc-meta">
                  {plan && <>autor <b>{plan.author}</b> · {plan.openComments} deschise · {plan.resolvedComments} rezolvate</>}
                  {plan && meta ? " · " : ""}{meta ? `${kb(meta.size)} · ${rel(meta.mtime)}` : ""}
                  {plan?.approvedAt && <span className="ok"> · aprobat de {plan.approvedBy || "owner"} · {rel(plan.approvedAt)}
                    {plan.approvedNote ? ` — „${plan.approvedNote}”` : ""}</span>}
                </p>
                {phaseNodes.length > 0 && (
                  <div className="phase-graph" title="Graf de faze al planului">
                    <span className="lbl">Faze:</span>
                    {phaseNodes.map((h, i) => (
                      <React.Fragment key={h.idx}>
                        {i > 0 && <span className="phase-arr">→</span>}
                        <button className="phase-node" onClick={() =>
                          document.getElementById("hd-" + h.idx)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                          <b>{i + 1}.</b> {h.text}</button>
                      </React.Fragment>
                    ))}
                  </div>
                )}
                {plan && showDiff && plan.diff && <DiffBox diff={plan.diff} />}
                {(orphanAndGen.length > 0 || openBoxes.has(genBoxKey)) &&
                  thread("sec-general", plan ? "Comentarii generale / secțiuni modificate" : "Comentarii generale", orphanAndGen)}
                {isMd
                  ? <ReaderBody html={readerHtml} sections={sections} showThreads
                      verKey={verKey} commentsBySec={commentsBySec} openBoxes={openBoxes}
                      toggleBox={toggleBox}
                      thread={thread} docName={docName} />
                  : <pre><button className="copypre" data-copypre title="Copiază">📋</button><code>{src}</code></pre>}
                {docText === null && !plan && <div className="empty">Se încarcă…</div>}
              </div>
              {isMd && headings.length > 1 && (
                <aside className="toc"><h4>Cuprins</h4>
                  {headings.map((h) => (
                    <a key={h.idx} href={"#hd-" + h.idx} className={`h${h.lvl}`}
                      onClick={(e) => {
                        e.preventDefault();
                        document.getElementById("hd-" + h.idx)?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}>{h.text}</a>
                  ))}
                </aside>
              )}
            </div>
          </>
        )}
      </div>

      {/* în <body>, ca poziția fixă să fie față de fereastră, nu față de panoul cu container queries */}
      {selPop && docName && createPortal((
        <div className="selpop on" role="toolbar" aria-label="Operațiuni pe selecție"
          style={{ left: selPop.x, top: selPop.y, transform: "translate(-50%,-100%)" }}
          onMouseDown={(e) => e.preventDefault()}>
          <button onClick={() => { wrapSelection(); setSelPop(null); }}>
            <Icon name="edit" className="s14" />Subliniază</button>
          <button onClick={() => {
            const s = selPop; setSelPop(null);
            ctx.openDialog(
              <SelectionCommentDialog ctx={ctx} docName={docName} plan={plan}
                anchor={s.anchor} sectionTitle={s.title} quote={s.quote} from="owner"
                onDone={() => load(docName, planVer)} />);
          }}><Icon name="chat" className="s14" />Comentează</button>
          <button onClick={() => {
            const q = selPop.quote; setSelPop(null);
            navigator.clipboard.writeText(q)
              .then(() => ctx.toast("Copiat."))
              .catch(() => ctx.toast("Nu pot copia automat."));
          }}><Icon name="copy" className="s14" />Copiază</button>
          <button onClick={() => {
            const q = selPop.quote; setSelPop(null);
            window.dispatchEvent(new CustomEvent("canal-compose", {
              detail: { text: `Despre: „${q}” — ce părere au ceilalți?` },
            }));
            ctx.toast("Citat în compozitor.");
          }}><Icon name="bot" className="s14" />Întreabă agenții</button>
        </div>
      ), document.body)}
    </div>
  );
}

/** Corpul reader-ului: HTML markdown + butoane „💬 Comentează” și fire după titlurile h2/h3.
 *  Inserarea se face prin portaluri DOM după randare, ca în web (decoratePlanReader),
 *  dar firele sunt componente React montate în containere stabile.
 *  Lot 3: butoanele și firele merg pe ORICE document md (nu doar planuri); verKey
 *  desparte cheile de draft/box între planuri (pe versiune) și documente simple. */
function ReaderBody({ html, sections, showThreads, verKey, commentsBySec, openBoxes, toggleBox, thread, docName }: {
  html: string;
  sections: { anchor: string; title: string; lvl: number; idx: number }[];
  showThreads: boolean;
  verKey: string;
  commentsBySec: Map<string, AnyComment[]>;
  openBoxes: Set<string>;
  toggleBox: (k: string) => void;
  thread: (anchor: string, title: string, list: AnyComment[]) => React.ReactNode;
  docName: string;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [, force] = React.useReducer((x: number) => x + 1, 0);

  React.useEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.querySelectorAll(".sec-cm-btn").forEach((b) => b.remove());
    root.querySelectorAll(".thread-slot").forEach((s) => s.remove());
    if (showThreads) {
      root.querySelectorAll<HTMLElement>("h2[data-sec], h3[data-sec]").forEach((h) => {
        const anchor = h.dataset.sec || "";
        const list = commentsBySec.get(anchor) || [];
        const boxKey = `${docName}:${verKey}:${anchor}`;
        const btn = document.createElement("button");
        btn.className = "sec-cm-btn" + (list.length ? " has" : "");
        btn.innerHTML = `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${SPRITE.chat}</svg>`;
        btn.append(list.length ? String(list.length) : "Comentează");
        btn.title = `Comentează pe secțiunea „${h.dataset.stitle || ""}”`;
        btn.onclick = () => toggleBox(boxKey);
        h.classList.add("sec-hd");
        h.appendChild(btn);
        if (list.length || openBoxes.has(boxKey)) {
          const slot = document.createElement("div");
          slot.className = "thread-slot";
          slot.dataset.anchor = anchor;
          h.after(slot);
        }
      });
    }
    force();
  }, [html, showThreads, verKey, commentsBySec, openBoxes, toggleBox, docName]);

  // montează firele React în sloturile DOM create mai sus
  const slots = ref.current ? [...ref.current.querySelectorAll<HTMLElement>(".thread-slot")] : [];
  return (
    <>
      <div ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
      {slots.map((slot) => {
        const anchor = slot.dataset.anchor || "";
        const sec = sections.find((s) => s.anchor === anchor);
        return <ThreadPortal key={anchor} slot={slot}>
          {thread(anchor, sec?.title || anchor, commentsBySec.get(anchor) || [])}
        </ThreadPortal>;
      })}
    </>
  );
}

import { createPortal } from "react-dom";
function ThreadPortal({ slot, children }: { slot: HTMLElement; children: React.ReactNode }) {
  return createPortal(children, slot);
}

/** Lot 3: dialogul „📨 Cere review” pe documente obișnuite — un singur mesaj cu toate
 *  comentariile deschise (contractul din #97); comentariile rămân pe document, marcate „trimis”. */
function DocReviewDialog({ ctx, docName, openCount, onDone }: {
  ctx: ViewProps; docName: string; openCount: number; onDone: () => void;
}) {
  const [nota, setNota] = React.useState("");
  return (
    <div>
      <h3>📨 Cere review — <code className="cmd">{docName}</code></h3>
      <p className="ddesc">Se trimite <b>un singur mesaj</b> în canal cu toate cele{" "}
        <b>{openCount}</b> comentarii deschise; comentariile rămân pe document marcate „trimis”.
        {openCount === 0 && " Acum nu e niciun comentariu deschis — adaugă cel puțin un comentariu înainte să ceri review."}</p>
      <div className="dbody">
        <div className="frow2">
          <label>Nota pentru autor (opțional)</label>
          <textarea rows={2} value={nota} autoFocus disabled={openCount === 0}
            placeholder="ex.: uită-te la secțiunea 2 și spune-mi dacă ordinea e bună"
            onChange={(e) => setNota(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); (e.currentTarget.closest(".dlg")?.querySelector("[data-sendrev]") as HTMLButtonElement | null)?.click(); }
            }} />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" data-sendrev disabled={openCount === 0} title={openCount === 0 ? "Niciun comentariu deschis" : ""} onClick={() => ctx.act(async () => {
          const r = await ctx.api.requestDocReview(ctx.sid, docName, "owner", nota.trim() || undefined);
          ctx.closeDialog(); onDone();
          ctx.toast(`Review trimis: ${r.trimise} comentarii într-un singur mesaj (#${r.n}).`);
        })}>📨 Trimite review</button>
      </div>
    </div>
  );
}

function DeleteDocDialog({ ctx, docName, planInRevizie }: {
  ctx: ViewProps; docName: string; planInRevizie: boolean;
}) {
  const [confirmPlan, setConfirmPlan] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  return (
    <div>
      <h3>🗑 Șterge documentul — <code className="cmd">{docName}</code></h3>
      <p className="ddesc">
        Fișierul <code className="cmd">{docName}</code> și comentariile lui vor fi mutate în coșul sesiunii (.sters).
        {planInRevizie && " Acest document este un plan în revizie: versiunile lui vor deveni «abandonat» și nu va mai putea primi «Proceed»."}
      </p>
      {planInRevizie && (
        <div className="dbody">
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13.5, cursor: "pointer" }}>
            <input type="checkbox" checked={confirmPlan} disabled={deleting}
              onChange={(e) => setConfirmPlan(e.target.checked)} />
            <span>Confirm separat ștergerea planului în revizie (va deveni abandonat, fără Proceed posibil).</span>
          </label>
        </div>
      )}
      <div className="dfoot">
        <button className="btn ghost" disabled={deleting} onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn bad" disabled={deleting || (planInRevizie && !confirmPlan)}
          onClick={() => {
            setDeleting(true);
            ctx.act(async () => {
              try {
                await ctx.api.deleteDoc(ctx.sid, docName, planInRevizie);
                ctx.closeDialog();
                if (ctx.docName === docName) ctx.setDocName(null);
                ctx.toast(`Documentul «${docName}» a fost șters.`);
              } finally {
                setDeleting(false);
              }
            });
          }}>
          {deleting ? "Se șterge…" : planInRevizie ? "Șterge planul" : "Șterge definitiv"}
        </button>
      </div>
    </div>
  );
}

// re-export pentru alte view-uri care au nevoie de avatar în liste de documente
export { Avatar };
