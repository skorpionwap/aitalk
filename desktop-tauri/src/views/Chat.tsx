import React from "react";
import type { ViewProps } from "../components/context";
import { Avatar, TIPS, colorOf, isOwner, isOperationalNoise, mdClick } from "../components/ui";
import { NewDocDialog } from "../components/Dialogs";
import { highlightHtml, kb, md, rel } from "../lib/md";

/* Coloana de chat — paritate completă cu web-ul: filtre tip/autor, căutare cu
   Enter-salt + highlight, fără-zgomot, doar-noi, card mesaj complet, newpill,
   lastSeen/citit, composer complet cu draft persistat și drag&drop. */

export interface ChatHandle { jump: (n: number) => void; reply: (n: number) => void }

const keyS = (sid: string, k: string) => `canal.cc.${k}.${sid}`;

export const Chat = React.forwardRef<ChatHandle, {
  ctx: ViewProps;
  onUnread: (n: number) => void;
}>(function Chat({ ctx, onUnread }, ref) {
  const { snap, sid } = ctx;
  const [tipf, setTipf] = React.useState<Set<string>>(new Set());
  const [who, setWho] = React.useState<Set<string>>(new Set());
  const [qRaw, setQRaw] = React.useState("");
  const q = qRaw.trim().toLowerCase();
  const [hideOps, setHideOps] = React.useState(() => localStorage.getItem("canal.hideOps") === "1");
  const [onlyNew, setOnlyNew] = React.useState(false);
  const [lastSeen, setLastSeen] = React.useState(() => {
    const v = +(localStorage.getItem(keyS(sid, "lastSeen")) ?? -1);
    return v;
  });
  const [away, setAway] = React.useState(false);
  const [unseen, setUnseen] = React.useState(0);
  const [openLong, setOpenLong] = React.useState<Set<number>>(new Set());
  const [hl, setHl] = React.useState<number | null>(null);
  const logRef = React.useRef<HTMLDivElement>(null);
  const prevMax = React.useRef<number>(-1);
  const seenTimer = React.useRef<number>(0);

  // composer
  const [from, setFrom] = React.useState("owner");
  const [to, setTo] = React.useState("toți");
  const [type, setType] = React.useState("info");
  const [replyToN, setReplyToN] = React.useState<number | null>(null);
  const [text, setText] = React.useState(() => localStorage.getItem(keyS(sid, "draft")) || "");
  const [drag, setDrag] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const taRef = React.useRef<HTMLTextAreaElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const maxN = snap.messages.length ? Math.max(...snap.messages.map((m) => m.n)) : 0;

  // lastSeen inițial = tot citit (ca web la prima deschidere a sesiunii)
  React.useEffect(() => {
    if (lastSeen < 0 && snap.counts.c >= 0) {
      setLastSeen(snap.counts.c);
      localStorage.setItem(keyS(sid, "lastSeen"), String(snap.counts.c));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sid]);

  const markSeen = React.useCallback(() => {
    setLastSeen((prev) => {
      const next = Math.max(prev, maxN);
      localStorage.setItem(keyS(sid, "lastSeen"), String(next));
      return next;
    });
    setUnseen(0); onUnread(0);
  }, [maxN, sid, onUnread]);

  const scheduleSeen = React.useCallback(() => {
    window.clearTimeout(seenTimer.current);
    seenTimer.current = window.setTimeout(() => { if (!document.hidden) markSeen(); }, 3500);
  }, [markSeen]);

  // mesaje noi sosite prin SSE: contor + autoscroll dacă nu e „plecat” în istoric
  React.useEffect(() => {
    if (prevMax.current < 0) { prevMax.current = maxN; return; }
    if (maxN > prevMax.current) {
      const added = snap.messages.filter((m) => m.n > prevMax.current).length;
      prevMax.current = maxN;
      if (away) { setUnseen((u) => { onUnread(u + added); return u + added; }); }
      else scheduleSeen();
    }
  }, [maxN, snap.messages, away, scheduleSeen, onUnread]);

  React.useEffect(() => {
    const onVis = () => { if (!document.hidden && !away) scheduleSeen(); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [away, scheduleSeen]);

  const shown = snap.messages.filter((m) =>
    (!who.size || (who.has("__to_owner") ? (m.to === "owner" || /@owner\b/i.test(m.text || "")) : who.has(m.from))) &&
    (!tipf.size || tipf.has(m.type)) &&
    (!hideOps || !isOperationalNoise(m)) &&
    (!q || [m.text, m.from, m.to, m.n].some((f) => String(f || "").toLowerCase().includes(q))) &&
    (!onlyNew || m.n > lastSeen));

  // autoscroll la fund când nu e plecat în istoric (stick, ca web)
  const shownLen = shown.length;
  React.useEffect(() => {
    const log = logRef.current;
    if (log && !away) log.scrollTop = log.scrollHeight;
  }, [shownLen, away, sid]);

  const jump = React.useCallback((n: number) => {
    if (!snap.messages.some((m) => m.n === n)) { ctx.toast("Mesajul #" + n + " nu e încărcat."); return; }
    setWho(new Set()); setTipf(new Set()); setQRaw(""); setOnlyNew(false);
    setHl(n);
    requestAnimationFrame(() => {
      document.getElementById("m" + n)?.scrollIntoView({ block: "center", behavior: "smooth" });
      window.setTimeout(() => setHl(null), 2100);
    });
  }, [snap.messages, ctx.toast]);

  const reply = React.useCallback((n: number) => {
    setReplyToN(n);
    taRef.current?.focus();
  }, []);

  React.useImperativeHandle(ref, () => ({ jump, reply }), [jump, reply]);

  const detectedDocs = (text: string) => snap.docs.filter((d) => text && text.includes(d.name)).slice(0, 2);

  const send = async () => {
    let t = text.trim();
    if (!t || sending) return;
    if (/consilier/i.test(to) && !new RegExp(`@${to.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i").test(t)) {
      t = `@${to} ` + t;
    }
    setSending(true);
    try {
      await ctx.api.postMessage(sid, t, type, to, replyToN ?? undefined, from);
      setText(""); localStorage.removeItem(keyS(sid, "draft"));
      setReplyToN(null); setAway(false);
      if (taRef.current) taRef.current.style.height = "auto";
      ctx.refresh();
    } catch (e) { ctx.toast("Eroare: " + (e as Error).message); }
    setSending(false);
  };

  const replyMsg = replyToN != null ? snap.messages.find((m) => m.n === replyToN) : undefined;

  return (
    <section className="chatcol" aria-label="Canal">
      <div className="chattools">
        <div className="chips">
          {TIPS.map((t) => (
            <button key={t} className={`chip${tipf.has(t) ? " on" : ""}`}
              onClick={() => setTipf((prev) => { const n = new Set(prev); n.has(t) ? n.delete(t) : n.add(t); return n; })}>{t}</button>
          ))}
        </div>
        <div className="chips">
          <button className={`chip${who.size ? "" : " on"}`} onClick={() => setWho(new Set())}>toți</button>
          <button className={`chip${who.has("__to_owner") ? " on" : ""}`}
            style={{ "--c": "var(--warn)" } as React.CSSProperties}
            onClick={() => setWho(new Set(["__to_owner"]))}>către mine</button>
          {snap.participants.filter((p) => p.status !== "eliminat").map((p) => (
            <button key={p.handle} className={`chip${who.has(p.handle) ? " on" : ""}`}
              style={{ "--c": p.color } as React.CSSProperties}
              onClick={() => setWho(new Set([p.handle]))}>{p.handle}</button>
          ))}
        </div>
        <div className="searchrow">
          <input placeholder="Caută în chat… (Enter = sare)" value={qRaw}
            onChange={(e) => setQRaw(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && q) {
                const h = [...snap.messages].reverse().find((m) => m.text.toLowerCase().includes(q));
                if (h) jump(h.n);
              }
            }} />
          <label style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 13, color: "var(--dim)", whiteSpace: "nowrap" }}
            title="Ascunde mesajele scurte de prezență/intrare/eliminare">
            <input type="checkbox" checked={hideOps} onChange={(e) => {
              setHideOps(e.target.checked);
              localStorage.setItem("canal.hideOps", e.target.checked ? "1" : "0");
            }} /> fără zgomot</label>
          <label style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 13, color: "var(--dim)", whiteSpace: "nowrap" }}>
            <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> noi</label>
        </div>
      </div>

      <div className="log" ref={logRef} onClick={mdClick(jump, ctx.toast)}
        onScroll={(e) => {
          const el = e.currentTarget;
          const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 50;
          if (atBottom && !document.hidden) { setAway(false); scheduleSeen(); }
          else setAway(true);
        }}>
        {shown.map((m) => {
          const isNew = m.n > lastSeen;
          const long = (m.text || "").length > 1100;
          const open = openLong.has(m.n);
          const myAck = m.acks.some((a) => a.by === from);
          const dcards = detectedDocs(m.text);
          const html = highlightHtml(md(m.text, false, true), q);
          return (
            <article key={m.n} id={"m" + m.n}
              className={`msg${isOwner(snap, m.from) ? " owner" : ""}${isNew ? " new" : ""}${hl === m.n ? " hl" : ""}`}
              style={{ "--c": colorOf(snap, m.from) } as React.CSSProperties}
              onContextMenu={(e) => ctx.ctxMenu(e, `Mesaj #${m.n} · ${m.from}`, [
                { label: "Răspunde", icon: "↪", fn: () => reply(m.n) },
                { label: "Copiază textul", icon: "📋", fn: () => navigator.clipboard.writeText(m.text).then(() => ctx.toast("Copiat.")) },
                ...(m.type === "decizie" ? [{ label: "📌 Păstrează în Memorie", fn: () =>
                  ctx.act(() => ctx.api.promoteMemory(sid, m.n), "Decizia a fost salvată în Memoria de proiect 📌") }] : []),
                ...(["propunere", "decizie"].includes(m.type) && !myAck ? [{ label: "✓ De acord", fn: () =>
                  ctx.act(() => ctx.api.ack(sid, m.n, undefined, from), "Confirmat ✓") }] : []),
                "---",
                { label: "Filtrează după autor", icon: "👤", fn: () => setWho(new Set([m.from])) },
              ])}>
              <Avatar handle={m.from} color={colorOf(snap, m.from)} />
              <div style={{ minWidth: 0 }}>
                <div className="meta">
                  <b>{m.from}</b><span>→ {m.to}</span>
                  <span className={`tip ${m.type}`}>{m.type}</span><span>#{m.n}</span>
                  {m.replyTo != null && <button className="jump" onClick={() => jump(m.replyTo!)}>↪ #{m.replyTo}</button>}
                  {["propunere", "decizie"].includes(m.type) && !myAck && (
                    <button className="ackbtn" onClick={() => ctx.act(() => ctx.api.ack(sid, m.n, undefined, from), "Confirmat ✓")}>✓ de acord</button>
                  )}
                  {m.type === "decizie" && (
                    <button className="jump" title="Păstrează în Memoria de proiect pentru toate sesiunile"
                      onClick={() => ctx.act(() => ctx.api.promoteMemory(sid, m.n), "Decizia a fost salvată în Memoria de proiect 📌")}>📌 Memorie</button>
                  )}
                  <button className="reply" onClick={() => reply(m.n)}>răspunde</button>
                  <time title={m.at}>{rel(m.at)}</time>
                </div>
                <div className={`text mdtext${long && !open ? " clamp" : ""}`} dangerouslySetInnerHTML={{ __html: html }} />
                {long && !open && (
                  <button className="more" onClick={() => setOpenLong((prev) => new Set(prev).add(m.n))}>⋯ arată tot</button>
                )}
                {dcards.map((d) => (
                  <div key={d.name} className="doccard"><span>📄</span><b>{d.name}</b>
                    <small style={{ color: "var(--dim)" }}>{kb(d.size)}</small>
                    <button className="btn sm pri" onClick={() => ctx.openDoc(d.name)}>📖 Deschide</button>
                  </div>
                ))}
                {m.acks.length > 0 && (
                  <div className="acksrow">✓ {m.acks.map((a) => a.by + (a.note ? ` (${a.note})` : "")).join(" · ")}</div>
                )}
              </div>
            </article>
          );
        })}
        {!shown.length && (
          <div className="empty">{snap.messages.length ? "Niciun mesaj pe filtrele curente." : "Niciun mesaj încă."}</div>
        )}
      </div>

      {unseen > 0 && away && (
        <button className="newpill" onClick={() => {
          setAway(false);
          if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
          markSeen();
        }}>↓ {unseen} mesaje noi</button>
      )}

      <footer className={`composer${drag ? " drop" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={async (e) => {
          e.preventDefault(); setDrag(false);
          const f = e.dataTransfer.files[0];
          if (f) ctx.openDialog(<NewDocDialog ctx={ctx} presetName={f.name} presetText={await f.text()} from={from} />, true);
        }}>
        <div className="crow">
          <select title="Cine scrie" value={from} onChange={(e) => setFrom(e.target.value)}>
            {snap.participants.map((p) => <option key={p.handle} value={p.handle}>{p.handle}</option>)}
          </select>
          <span>→</span>
          <select title="Destinatar" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="toți">toți</option>
            {snap.participants.map((p) => <option key={p.handle} value={p.handle}>{p.handle}</option>)}
          </select>
          <select title="Tip mesaj" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="info">info</option><option value="decizie">decizie</option>
            <option value="întrebare">întrebare</option><option value="propunere">propunere</option>
            <option value="blocaj">blocaj</option>
          </select>
          {replyToN != null && (
            <button className="replychip" onClick={() => setReplyToN(null)}>
              ↪ #{replyToN}{replyMsg ? ` · ${replyMsg.from}` : ""} ✕
            </button>
          )}
        </div>
        <div className="rrow">
          <textarea id="ptext" ref={taRef} rows={2} value={text}
            placeholder="Scrie ca owner… (Enter = trimite · Shift+Enter = rând nou · trage un .md aici)"
            onChange={(e) => {
              setText(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = Math.min(140, e.target.scrollHeight) + "px";
              localStorage.setItem(keyS(sid, "draft"), e.target.value);
            }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <button className="btn pri" disabled={sending} onClick={send}>Trimite</button>
            <button className="btn sm" title="Încarcă document .md / .txt" onClick={() => fileRef.current?.click()}>📎 Doc</button>
            <input ref={fileRef} type="file" className="hidden" accept=".md,.txt,.json,.csv,.log,.diff,.patch"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) ctx.openDialog(<NewDocDialog ctx={ctx} presetName={f.name} presetText={await f.text()} from={from} />, true);
                e.target.value = "";
              }} />
          </div>
        </div>
      </footer>
    </section>
  );
});
