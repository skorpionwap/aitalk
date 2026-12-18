import React from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createApi, MockApi, type CanalApi, type Snapshot } from "./api";
import { CORE_PORT } from "./api/port";
import { NoSessionsError } from "./api/http";
import type { CtxMenuItem, TabId, ViewProps } from "./components/context";
import { pendingAttention } from "./components/ui";
import {
  DeleteSessionDialog, EditGoalDialog, FolderPicker, InviteAgentDialog, InviteTextDialog,
  NewSessionDialog, NewTaskDialog, StopPortalDialog,
} from "./components/Dialogs";
import { Chat, type ChatHandle } from "./views/Chat";
import { AcumView } from "./views/Acum";
import { AgentsView } from "./views/Agents";
import { DocsView } from "./views/Docs";
import { BoardView } from "./views/Board";
import { BrainstormView } from "./views/Brainstorm";
import { ActivitateView, ConsumView, SetariView } from "./views/Rest";
import { setMentionNames } from "./lib/md";
import { createRefreshScheduler, GenerationGuard } from "./lib/refresh";

/* Shell desktop peste modelul web chat|lucru (gândirea lui Mircea):
   header identic web + controale panouri, splitter drag 24–60% persistat,
   mod citire 25%, panouri colapsabile cu scurtături, inspector extensibil,
   status bar subțire, meniuri contextuale, overflow în headere,
   paletă Ctrl+K cu navigare săgeți+Enter, focus vizibil, tooltip-uri cu scurtături.
   Persistențe localStorage ca web: temă, sesiune, split, hideOps, lastSeen,
   seenDocs, seenBoard, dismissed, draft + layout panouri. */

const TABS: { id: TabId; label: string; key: string }[] = [
  { id: "acum", label: "⚡ Acum", key: "1" },
  { id: "agenti", label: "🤖 Agenți ACP", key: "2" },
  { id: "docs", label: "📄 Documente", key: "3" },
  { id: "tablou", label: "🗂 Tablou & Recenzii", key: "4" },
  { id: "brainstorm", label: "🧠 Brainstorming", key: "5" },
  { id: "activitate", label: "📡 Activitate", key: "6" },
  { id: "consum", label: "📊 Context & bugete", key: "7" },
  { id: "control", label: "⚙ Setări", key: "8" },
];

const keyS = (sid: string, k: string) => `canal.cc.${k}.${sid}`;
const params = new URLSearchParams(location.search);

interface Layout { tab: TabId; chatHidden: boolean; workHidden: boolean; inspector: boolean }
const loadLayout = (): Layout => {
  try {
    const raw = JSON.parse(localStorage.getItem("canal.layout") || "{}");
    return {
      tab: params.get("tab") as TabId || raw.tab || "acum",
      chatHidden: Boolean(raw.chatHidden), workHidden: Boolean(raw.workHidden),
      inspector: Boolean(raw.inspector),
    };
  } catch { return { tab: "acum", chatHidden: false, workHidden: false, inspector: false }; }
};

export default function App() {
  const [{ api, forcedMock: initialForcedMock }] = React.useState(createApi);
  const [forcedMock, setForcedMock] = React.useState(initialForcedMock);
  const [activeApi, setActiveApi] = React.useState<CanalApi>(api);
  // În Tauri, CANAL_MOCK=1 vine prin comanda startup_flags (fără eval din
  // Rust): primul refresh așteaptă răspunsul, ca să nu încărcăm o dată real
  // și o dată mock. În browser/mock forțat nu e nimic de așteptat.
  const [bootReady, setBootReady] = React.useState(
    () => initialForcedMock || !isTauri());
  React.useEffect(() => {
    if (bootReady) return;
    let alive = true;
    // timeout: un invoke blocat nu are voie să țină UI-ul pe „se conectează”
    Promise.race([
      invoke<{ mock: boolean }>("startup_flags"),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
    ])
      .then((flags) => {
        if (alive && flags?.mock) {
          setActiveApi(new MockApi());
          setForcedMock(true);
        }
      })
      .catch(() => { /* fără flags: rămânem pe nucleul real */ })
      .finally(() => { if (alive) setBootReady(true); });
    return () => { alive = false; };
  }, [bootReady]);
  const [snap, setSnap] = React.useState<Snapshot | null>(null);
  const [sid, setSid] = React.useState<string>(
    () => params.get("sesiune") || localStorage.getItem("canal.s") || "");
  const [live, setLive] = React.useState(false);
  const [error, setError] = React.useState("");
  const [stopped, setStopped] = React.useState(false);
  const [noSessions, setNoSessions] = React.useState(false);
  const [theme, setTheme] = React.useState(
    () => params.get("theme") || localStorage.getItem("canal.theme") || "light");
  const [layout, setLayout] = React.useState<Layout>(loadLayout);
  const [split, setSplit] = React.useState(() => localStorage.getItem("canal.splitW") || "33%");
  const [wideRead, setWideRead] = React.useState(false);
  const [dialog, setDialog] = React.useState<{ node: React.ReactNode; wide?: boolean } | null>(null);
  const [toastState, setToastState] = React.useState<{ msg: string; label?: string; fn?: () => void } | null>(null);
  const [ctxMenuState, setCtxMenuState] = React.useState<{
    x: number; y: number; title: string; items: (CtxMenuItem | "---")[];
  } | null>(null);
  const [overflow, setOverflow] = React.useState(false);
  const [cmdk, setCmdk] = React.useState(false);
  const [inspector, setInspector] = React.useState<React.ReactNode | null>(null);
  const [docName, setDocNameState] = React.useState<string | null>(() => params.get("doc"));
  const [dismissed, setDismissedState] = React.useState<Set<string>>(new Set());
  const [unreadDocs, setUnreadDocs] = React.useState<Set<string>>(new Set());
  const [chatUnread, setChatUnread] = React.useState(0);
  const [visited, setVisited] = React.useState<Set<TabId>>(new Set([layout.tab]));
  const [inspW, setInspW] = React.useState(() =>
    Number(localStorage.getItem("canal.inspW")) || 360);
  const notificate = React.useRef<Set<string>>(new Set());
  const [seenBoardB, setSeenBoardB] = React.useState(-1);
  const chatRef = React.useRef<ChatHandle>(null);
  const toastTimer = React.useRef(0);
  const seenDocsRef = React.useRef<Record<string, number | string>>({});
  const prevDocsRef = React.useRef<Map<string, number | string>>(new Map());
  const initialLoad = React.useRef(true);

  const tab = layout.tab;
  const setLayoutPersist = React.useCallback((next: Layout | ((prev: Layout) => Layout)) => {
    setLayout((prev) => {
      const resolved = typeof next === "function" ? next(prev) : next;
      localStorage.setItem("canal.layout", JSON.stringify(resolved));
      return resolved;
    });
  }, []);
  const goTab = React.useCallback((t: TabId) => {
    setVisited((prev) => new Set(prev).add(t));
    setLayoutPersist((prev) => ({ ...prev, tab: t, workHidden: false }));
  }, [setLayoutPersist]);
  const goTabRef = React.useRef(goTab);
  goTabRef.current = goTab;
  // ref-uri oglindă pentru callback-uri cu identitate stabilă (pct. 18):
  // ctx nu se mai schimbă din cauza callback-urilor, ci doar când se schimbă
  // datele (snapshot/stare) — consumatorii depind de câmpuri, nu de tot ctx-ul
  const sidRef = React.useRef(sid);
  sidRef.current = sid;
  const activeApiRef = React.useRef(activeApi);
  activeApiRef.current = activeApi;
  const snapRef = React.useRef(snap);
  snapRef.current = snap;
  const forcedMockRef = React.useRef(forcedMock);
  forcedMockRef.current = forcedMock;

  React.useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("canal.theme", theme);
  }, [theme]);

  const toast = React.useCallback((msg: string, label?: string, fn?: () => void) => {
    setToastState({ msg, label, fn });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastState(null), label ? 6500 : 3000);
  }, []);

  const genRef = React.useRef(new GenerationGuard());
  // dedupe refresh (pct. 20): același (api, sesiune) aflat în zbor se
  // refolosește — prima pornire nu mai încarcă snapshotul de 2-3 ori
  // (descoperire sesiune + efect sesiune + eveniment SSE inițial, acesta
  // din urmă dedupat și în adaptorul HTTP după amprenta stării)
  const inFlightRef = React.useRef<{ api: CanalApi; sid: string; promise: Promise<void> } | null>(null);
  const loadedRef = React.useRef<{ api: CanalApi; sid: string } | null>(null);
  const refresh = React.useCallback((targetSid?: string, light = false): Promise<void> => {
    const apiNow = activeApiRef.current;
    const wantSid = targetSid || sidRef.current || "";
    const flying = inFlightRef.current;
    if (flying && flying.api === apiNow && flying.sid === wantSid) return flying.promise;
    const gen = genRef.current.next();
    let promise!: Promise<void>;
    promise = (async () => {
      try {
        const s = await apiNow.getSnapshot(wantSid || undefined, { light });
        if (!genRef.current.isCurrent(gen)) return; // snapshot vechi: nu suprascrie unul nou
        loadedRef.current = { api: apiNow, sid: s.session.id };
        setSnap(s);
        setNoSessions(false);
        setError("");
        if (s.session.id !== sidRef.current) setSid(s.session.id);
        setMentionNames(s.participants.map((p) => p.handle));
        // documente noi/actualizate → badge NOU + toast cu acțiune (ca web)
        const seenKey = keyS(s.session.id, "seenDocs");
        if (initialLoad.current) {
          try { seenDocsRef.current = JSON.parse(localStorage.getItem(seenKey) || "{}"); }
          catch { seenDocsRef.current = {}; }
          const unread = new Set<string>();
          for (const d of s.docs) {
            const v = d.mtimeNs ?? d.mtime;
            if (!(d.name in seenDocsRef.current)) seenDocsRef.current[d.name] = v;
            else if (seenDocsRef.current[d.name] !== v) unread.add(d.name);
          }
          localStorage.setItem(seenKey, JSON.stringify(seenDocsRef.current));
          setUnreadDocs(unread);
          initialLoad.current = false;
        } else {
          for (const d of s.docs) {
            const v = d.mtimeNs ?? d.mtime;
            if (prevDocsRef.current.get(d.name) !== v && seenDocsRef.current[d.name] !== v) {
              setUnreadDocs((prev) => new Set(prev).add(d.name));
              toast("📄 Document nou/actualizat: " + d.name, "Deschide", () => {
                setDocNameState(d.name); goTab("docs");
              });
            }
          }
        }
        prevDocsRef.current = new Map(s.docs.map((d) => [d.name, d.mtimeNs ?? d.mtime]));
      } catch (e) {
        if (!genRef.current.isCurrent(gen)) return;
        if (e instanceof NoSessionsError) {
          // nucleul real e viu, doar baza e goală → ecran de prima pornire, nu mock
          setNoSessions(true);
          setError("");
          return;
        }
        if (!forcedMockRef.current && apiNow === api) {
          // nucleul real nu răspunde → mock cu banner vizibil, niciodată date mock ca reale
          setActiveApi(new MockApi());
          setError(`Nucleul local (127.0.0.1:${CORE_PORT}) nu răspunde — afișez date mock de demonstrație.`);
        } else {
          setError((e as Error).message);
        }
      } finally {
        if (inFlightRef.current?.promise === promise) inFlightRef.current = null;
      }
    })();
    inFlightRef.current = { api: apiNow, sid: wantSid, promise };
    return promise;
  }, [api, toast, goTab]);

  const schedulerRef = React.useRef<ReturnType<typeof createRefreshScheduler> | null>(null);
  React.useEffect(() => {
    const sch = createRefreshScheduler(() => refresh(undefined, true));
    schedulerRef.current = sch;
    return () => {
      sch.dispose();
      if (schedulerRef.current === sch) schedulerRef.current = null;
    };
  }, [refresh]);

  // descoperirea sesiunii la prima pornire (fără sesiune persistată);
  // efectul de sesiune de mai jos nu reîncarcă snapshotul deja adus aici
  React.useEffect(() => {
    if (bootReady && !sid) void refresh();
  }, [bootReady, sid, activeApi, refresh]);

  // E-M1: mock-ul nu e permanent — reîncercăm nucleul real periodic
  const onMock = !forcedMock && activeApi !== api;
  React.useEffect(() => {
    if (!onMock) return;
    let alive = true;
    let inFlight = false;
    const t = window.setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await api.getSnapshot(sid || undefined, { light: true });
        if (alive) { setActiveApi(api); setError(""); }
      } catch { /* încă jos: rămânem pe mock cu banner */ }
      finally { inFlight = false; }
    }, 15000);
    return () => { alive = false; window.clearInterval(t); };
  }, [onMock, sid, api]);

  // E-M2: hash URL sau meniu nativ — ascultăm și navigăm
  React.useEffect(() => {
    const onHash = () => {
      const h = location.hash.replace(/^#\/?/, "") as TabId;
      if (TABS.some((t) => t.id === h)) goTab(h);
    };
    window.addEventListener("hashchange", onHash);
    onHash();
    return () => window.removeEventListener("hashchange", onHash);
  }, [goTab]);

  React.useEffect(() => {
    if (!sid || !bootReady) return;
    localStorage.setItem("canal.s", sid);
    // snapshotul adus de descoperirea sesiunii (același api+sesiune) nu se
    // reîncarcă aici — era dublul refresh de la prima pornire (pct. 20)
    const alreadyLoaded = loadedRef.current?.api === activeApi
      && loadedRef.current?.sid === sid;
    if (!alreadyLoaded) initialLoad.current = true;
    notificate.current.clear();
    try { setDismissedState(new Set(JSON.parse(localStorage.getItem(keyS(sid, "dismissedAtt")) || "[]"))); }
    catch { setDismissedState(new Set()); }
    setSeenBoardB(+(localStorage.getItem(keyS(sid, "seenBoardB")) ?? -1));
    setDocNameState(params.get("doc") || localStorage.getItem(keyS(sid, "docName")));
    if (!alreadyLoaded) void refresh(sid);
    const unsub = activeApi.subscribe(sid, () => schedulerRef.current?.schedule(), setLive);
    return unsub;
  }, [sid, activeApi, bootReady, refresh]);

  // Evenimente Rust (navigate, core-restarted/-error) prin @tauri-apps/api —
  // fără window.__TAURI__ (withGlobalTauri e oprit; capabilities minime)
  React.useEffect(() => {
    if (!isTauri()) return;
    const subs: Promise<() => void>[] = [
      listen<string>("navigate", (e) => {
        const h = String(e.payload ?? "") as TabId;
        if (TABS.some((x) => x.id === h)) goTab(h);
      }).catch(() => () => {}),
      listen("core-restarted", () => { toast("Nucleul a repornit."); void refresh(); })
        .catch(() => () => {}),
      listen<string>("core-restart-error", (e) =>
        toast("Repornirea nucleului a eșuat: " + String(e.payload ?? "")))
        .catch(() => () => {}),
    ];
    return () => { subs.forEach((sub) => sub.then((u) => u()).catch(() => {})); };
  }, [goTab, toast, refresh]);

  // Notificări native la permisiuni/elicitation noi (doar în Tauri)
  React.useEffect(() => {
    if (!isTauri()) return;
    for (const perm of snap?.permissions || []) {
      const cheie = `perm-${perm.id}`;
      if (notificate.current.has(cheie)) continue;
      notificate.current.add(cheie);
      invoke("notify", {
        title: "Permisiune ACP de aprobat",
        body: `${perm.handle}: ${perm.title}`,
      }).catch(() => {});
    }
    for (const el of snap?.elicitations || []) {
      const cheie = `elic-${el.id}`;
      if (notificate.current.has(cheie)) continue;
      notificate.current.add(cheie);
      invoke("notify", {
        title: "Agentul cere un răspuns",
        body: `${el.handle}: ${el.message}`,
      }).catch(() => {});
    }
  }, [snap?.permissions, snap?.elicitations]);

  const act = React.useCallback(async (fn: () => Promise<void>, success?: string) => {
    try {
      await fn();
      if (success) toast(success);
      await refresh();
    } catch (e) { toast((e as Error).message); }
  }, [refresh, toast]);

  const setDismissed = React.useCallback((next: Set<string>) => {
    setDismissedState(next);
    const sidNow = sidRef.current;
    if (sidNow) localStorage.setItem(keyS(sidNow, "dismissedAtt"), JSON.stringify([...next]));
  }, []);

  const setDocName = React.useCallback((name: string | null) => {
    setDocNameState(name);
    const sidNow = sidRef.current;
    if (sidNow && name) localStorage.setItem(keyS(sidNow, "docName"), name);
  }, []);

  const markDocSeen = React.useCallback((name: string) => {
    setUnreadDocs((prev) => { const n = new Set(prev); n.delete(name); return n; });
    const sidNow = sidRef.current;
    const d = snapRef.current?.docs.find((x) => x.name === name);
    if (d && sidNow) {
      seenDocsRef.current[name] = d.mtimeNs ?? d.mtime;
      localStorage.setItem(keyS(sidNow, "seenDocs"), JSON.stringify(seenDocsRef.current));
    }
  }, []);

  const openDoc = React.useCallback((name: string) => {
    setDocName(name);
    goTab("docs");
  }, [goTab, setDocName]);

  const jumpMsg = React.useCallback((n: number) => {
    setLayoutPersist((prev) => ({ ...prev, chatHidden: false }));
    requestAnimationFrame(() => chatRef.current?.jump(n));
  }, [setLayoutPersist]);

  const replyTo = React.useCallback((n: number) => {
    setLayoutPersist((prev) => ({ ...prev, chatHidden: false }));
    requestAnimationFrame(() => chatRef.current?.reply(n));
  }, [setLayoutPersist]);

  const openDialog = React.useCallback((node: React.ReactNode, wide?: boolean) => setDialog({ node, wide }), []);
  const closeDialog = React.useCallback(() => setDialog(null), []);
  const ctxMenu = React.useCallback((e: React.MouseEvent, title: string, items: (CtxMenuItem | "---")[]) => {
    e.preventDefault();
    setCtxMenuState({
      x: Math.min(e.clientX, window.innerWidth - 240),
      y: Math.min(e.clientY, window.innerHeight - 40 - items.length * 34),
      title, items,
    });
  }, []);
  const setInspectorCb = React.useCallback((node: React.ReactNode | null) => {
    setInspector(node);
    setLayoutPersist((prev) => ({ ...prev, inspector: Boolean(node) }));
  }, [setLayoutPersist]);
  const refreshCb = React.useCallback(() => { void refresh(); }, [refresh]);

  const ctx: ViewProps | null = React.useMemo(() => snap ? {
    snap, api: activeApi, sid, act, toast, openDoc, goTab,
    jumpMsg, replyTo, openDialog, closeDialog, ctxMenu,
    dismissed, setDismissed, unreadDocs, markDocSeen,
    docName, setDocName, wideRead, setWideRead,
    inspector, setInspector: setInspectorCb,
    refresh: refreshCb,
  } : null, [
    snap, activeApi, sid, act, toast, openDoc, goTab,
    jumpMsg, replyTo, openDialog, closeDialog, ctxMenu,
    dismissed, setDismissed, unreadDocs, markDocSeen,
    docName, setDocName, wideRead, setWideRead, inspector, setInspectorCb, refreshCb,
  ]);

  // badge-uri + titlu (N) ca web
  const att = snap ? pendingAttention(snap, dismissed) : null;
  const attTotal = (att?.total || 0) + (snap?.permissions.length || 0) + (snap?.elicitations.length || 0);
  React.useEffect(() => {
    document.title = (attTotal ? `(${attTotal}) ` : "") + "Canal agenți — " + (snap?.session.name || "");
  }, [attTotal, snap?.session.name]);

  React.useEffect(() => {
    if (!snap) return;
    if (tab === "tablou" || seenBoardB < 0) {
      setSeenBoardB(snap.counts.b);
      if (sid) localStorage.setItem(keyS(sid, "seenBoardB"), String(snap.counts.b));
    }
    // seenBoardB/snap întregi lipsesc intenționat: efectul scrie seenBoardB,
    // depinzând de el ar intra în buclă; declanșatorii reali sunt tab/counts/sid
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, snap?.counts.b, sid]);
  const newBoard = snap && seenBoardB >= 0 ? Math.max(0, snap.counts.b - seenBoardB) : 0;

  const badges: Partial<Record<TabId, { text: string; cls?: string }>> = {};
  if (attTotal) badges.acum = { text: String(attTotal), cls: "warn" };
  const agentsWaiting = (snap?.permissions.length || 0) + (snap?.elicitations.length || 0);
  if (agentsWaiting) badges.agenti = { text: String(agentsWaiting), cls: "bad" };
  if (unreadDocs.size) badges.docs = { text: unreadDocs.size + " noi" };
  if (newBoard) badges.tablou = { text: newBoard + " noi" };
  const budgetWarn = snap?.agents.some((a) => (a.budgetPercent || 0) >= 80);
  if (budgetWarn) badges.consum = { text: "⚠", cls: "warn" };

  // scurtături globale
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); setCmdk(true); return; }
      if (e.key === "F5" || (mod && e.key.toLowerCase() === "r")) { e.preventDefault(); location.reload(); return; }
      if (e.key === "Escape") { setDialog(null); setCtxMenuState(null); setOverflow(false); setCmdk(false); return; }
      const target = e.target as HTMLElement;
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable;
      if (mod && e.key === "1") { e.preventDefault(); setLayoutPersist((prev) => ({ ...prev, chatHidden: !prev.chatHidden })); }
      else if (mod && e.key === "2") { e.preventDefault(); setLayoutPersist((prev) => ({ ...prev, workHidden: !prev.workHidden })); }
      else if (mod && e.key.toLowerCase() === "i") {
        e.preventDefault();
        setLayoutPersist((prev) => ({ ...prev, inspector: !prev.inspector }));
      } else if (!typing && e.altKey && /^[1-8]$/.test(e.key)) {
        e.preventDefault();
        goTab(TABS[+e.key - 1].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTab, setLayoutPersist]);

  // splitter drag 24–60% persistat
  const onSplitterDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const move = (ev: MouseEvent) => {
      const pct = Math.min(60, Math.max(24, (ev.clientX / window.innerWidth) * 100)).toFixed(1) + "%";
      setSplit(pct);
      localStorage.setItem("canal.splitW", pct);
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.style.userSelect = "";
    };
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  if (stopped) {
    return (
      <div className="app" style={{ display: "grid", placeItems: "center", color: "var(--dim)", textAlign: "center" }}>
        <div><h2>Portal oprit</h2>Repornește cu <code>./canal start</code>.</div>
      </div>
    );
  }
  if (noSessions && !snap) {
    return (
      <FirstRun
        onCreate={async (name, goal, proj) => {
          const id = await activeApiRef.current.createSession(name, goal, proj);
          setNoSessions(false);
          setSid(id);
          await refresh(id);
        }}
      />
    );
  }
  if (!snap || !ctx) {
    return (
      <div className="app" style={{ display: "grid", placeItems: "center" }}>
        <div style={{ textAlign: "center", color: "var(--dim)" }}>
          <div className="logo" style={{ margin: "0 auto 10px" }}>◈</div>
          Se conectează la nucleul local…{error && <div style={{ color: "var(--bad)", marginTop: 8 }}>{error}</div>}
        </div>
      </div>
    );
  }

  const sess = snap.session;
  const projName = sess.projectDir ? sess.projectDir.split("/").filter(Boolean).pop() : "proiect";
  const chatW = wideRead && tab === "docs" ? "25%" : split;
  const activeAgents = snap.agents.filter((a) =>
    ["liber", "lucreaza", "asteapta-permisiune", "asteapta-raspuns"].includes(a.status)).length;

  // E-M5: tab-urile vizitate rămân montate (ascunse) — starea locală nu se
  // pierde la navigare; la schimbarea sesiunii se remontează (key=sid)
  const pane = (id: TabId, node: React.ReactNode) => visited.has(id) || tab === id ? (
    <div key={`${sid}:${id}`} style={{ display: tab === id ? "contents" : "none" }}>{node}</div>
  ) : null;
  const workBody = (
    <>
      {pane("acum", <AcumView ctx={ctx} />)}
      {pane("agenti", <AgentsView ctx={ctx} />)}
      {pane("docs", <DocsView ctx={ctx} />)}
      {pane("tablou", <BoardView ctx={ctx} />)}
      {pane("brainstorm", <BrainstormView ctx={ctx} />)}
      {pane("activitate", <ActivitateView ctx={ctx} />)}
      {pane("consum", <ConsumView ctx={ctx} />)}
      {pane("control", <SetariView key={sid} ctx={ctx} onSessionDeleted={() => {
        localStorage.removeItem("canal.s");
        const next = snap.sessions.find((s) => s.id !== sid && !s.closed) || snap.sessions.find((s) => s.id !== sid);
        if (next) setSid(next.id);
      }} />)}
    </>
  );
  // E-M4: dialogul/inspectorul primesc ctx-ul proaspăt la fiecare randare
  const fresh = (node: React.ReactNode) => React.isValidElement(node)
    ? React.cloneElement(node as React.ReactElement<{ ctx?: ViewProps }>, { ctx })
    : node;

  return (
    <div className="app" onClick={() => { setCtxMenuState(null); setOverflow(false); }}>
      <header className="top">
        <div className="brand"><span className="logo">◈</span> Canal agenți</div>
        <select title="Sesiunea activă" value={sid}
          onChange={(e) => setSid(e.target.value)}
          onContextMenu={(e) => ctx.ctxMenu(e, sess.name, [
            { label: "✏ Editează scop / fază", fn: () => setDialog({ node: <EditGoalDialog ctx={ctx} /> }) },
            { label: "✉ Generator invitație", fn: () => setDialog({ node: <InviteTextDialog ctx={ctx} /> }) },
            "---",
            { label: "🗑 Șterge sesiunea", danger: true, fn: () => setDialog({
              node: <DeleteSessionDialog ctx={ctx} sid={sid} name={sess.name} onDeleted={() => {
                const next = snap.sessions.find((s) => s.id !== sid && !s.closed);
                if (next) setSid(next.id);
              }} /> }) },
          ])}>
          {snap.sessions.map((s) => (
            <option key={s.id} value={s.id}>{s.closed ? "[închisă] " : ""}{s.name}</option>
          ))}
        </select>
        <button className="btn sm" title="Creează sesiune nouă"
          onClick={() => setDialog({
            node: <NewSessionDialog ctx={ctx} onCreated={(id) => setSid(id)} />,
          })}>+ Sesiune</button>
        <button className="btn sm bad" title="Șterge sesiunea curentă"
          onClick={() => setDialog({
            node: <DeleteSessionDialog ctx={ctx} sid={sid} name={sess.name} onDeleted={() => {
              const next = snap.sessions.find((s) => s.id !== sid && !s.closed);
              if (next) setSid(next.id);
            }} />,
          })}>🗑</button>
        <button className="goal-btn" title="Clic pentru a vedea / edita scopul complet"
          onClick={() => setDialog({ node: <EditGoalDialog ctx={ctx} /> })}>
          <span>{sess.goal || "(fără scop — clic ca să adaugi)"}</span>
        </button>
        <span className={`pill${sess.phase === "planificare" ? " plan" : ""}`}>fază: {sess.phase}</span>
        <button className="pill" title={sess.projectDir ? `Proiect: ${sess.projectDir} (clic pentru a schimba)` : "Alege folderul de proiect"}
          onClick={() => setDialog({
            node: <FolderPicker ctx={ctx} start={sess.projectDir} onSelect={(p) =>
              act(() => activeApi.updateSession(sid, { projectDir: p }), "Folder proiect actualizat: " + p)} />,
          })}>📁 {projName}</button>
        {snap.freeze && <span className="pill freeze" title={snap.freeze}>⏸ Build-uri înghețate</span>}
        {snap.activeRuns.length > 0 && (
          <span className="pill run" title={snap.activeRuns.map((x) => `${x.source}: ${x.what} — ${x.cmd}`).join("\n")}>
            ⚙ {snap.activeRuns.length} în curs: {snap.activeRuns.map((x) => `${x.what}${x.who ? ` (${x.who})` : ""}`).join(", ")}
          </span>
        )}
        <div className="right">
          <button className="btn sm" title="Ascunde/arată coloana de chat (Ctrl+1)"
            onClick={() => setLayoutPersist((prev) => ({ ...prev, chatHidden: !prev.chatHidden }))}>
            {layout.chatHidden ? "▸ Chat" : "◂ Chat"}</button>
          <button className="btn sm" title="Ascunde/arată masa de lucru (Ctrl+2)"
            onClick={() => setLayoutPersist((prev) => ({ ...prev, workHidden: !prev.workHidden }))}>
            {layout.workHidden ? "Lucru ▸" : "Lucru ▾"}</button>
          <button className="btn sm" title="Inspector extensibil (Ctrl+I)"
            onClick={() => setLayoutPersist((prev) => ({ ...prev, inspector: !prev.inspector }))}>🔎</button>
          <button className="btn sm pri" title="Invită un agent ACP cu model, rol și mod"
            onClick={() => setDialog({ node: <InviteAgentDialog ctx={ctx} /> })}>+ Invită agent</button>
          <button className="btn sm" title="Reîncarcă interfața (F5 / Ctrl+R)"
            onClick={() => location.reload()}>↻</button>
          <span className={`pill ${live ? "live" : "off"}`}>{live ? "live · SSE" : "reconectez…"}</span>
          <button className="btn sm" title="Salt rapid (Ctrl+K)" onClick={() => setCmdk(true)}>⌘K Caută</button>
          <button className="btn sm" title="Temă luminoasă / întunecată"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? "☀" : "☾"}</button>
          <span className="overflow-wrap">
            <button className="btn sm" title="Mai multe acțiuni"
              onClick={(e) => { e.stopPropagation(); setOverflow(!overflow); }}>⋯</button>
            {overflow && (
              <div className="ctxmenu overflow-menu" onClick={(e) => e.stopPropagation()}>
                <button onClick={() => { setOverflow(false); setDialog({ node: <InviteTextDialog ctx={ctx} /> }); }}>
                  ✉ Invitație text (agent extern)</button>
                <button onClick={() => { setOverflow(false); setDialog({ node: <NewTaskDialog ctx={ctx} /> }); }}>
                  🗂 Sarcină nouă</button>
                <button onClick={() => { setOverflow(false); goTab("control"); }}>⚙ Setări &amp; doctor</button>
                <hr />
                <button className="danger" onClick={() => {
                  setOverflow(false);
                  setDialog({ node: <StopPortalDialog ctx={ctx} onStopped={() => setStopped(true)} /> });
                }}>⏻ Oprește portalul</button>
              </div>
            )}
          </span>
          <button className="btn sm" title="Oprește portalul"
            onClick={() => setDialog({ node: <StopPortalDialog ctx={ctx} onStopped={() => setStopped(true)} /> })}>⏻</button>
        </div>
      </header>

      {(forcedMock || snap.source === "mock") && (
        <div className="mock-banner">
          Date mock de demonstrație{error ? ` — ${error}` : " (?mock=1)"} — nu sunt date reale din nucleu.
          {!forcedMock && (
            <button className="btn sm" style={{ marginLeft: 10 }} onClick={async () => {
              try { await api.getSnapshot(sid || undefined, { light: true }); setActiveApi(api); setError(""); }
              catch (e) { setError("Nucleul tot nu răspunde: " + (e as Error).message); }
            }}>↻ Reîncearcă nucleul real</button>
          )}
        </div>
      )}
      {snap.warnings && snap.warnings.length > 0 && snap.source === "real" && (
        <div className="err-banner">⚠ Părți ale instantaneului nu s-au încărcat: {snap.warnings.join(", ")} — valorile afișate pot fi incomplete.</div>
      )}
      {error && snap.source === "real" && <div className="err-banner">{error}</div>}

      <main className={`workspace${layout.chatHidden ? " chat-hidden" : ""}${layout.workHidden ? " work-hidden" : ""}`}
        style={{ "--chat-w": chatW } as React.CSSProperties}>
        <Chat key={sid} ref={chatRef} ctx={ctx} onUnread={setChatUnread} />
        <div className="splitter" title="Trage pentru a redimensiona (24–60%)"
          onMouseDown={onSplitterDown}
          onDoubleClick={() => { setSplit("33%"); localStorage.setItem("canal.splitW", "33%"); }} />
        <section className="workcol">
          <nav className="wtabs">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? "on" : ""}
                title={`${t.label} (Alt+${t.key})`}
                onClick={() => goTab(t.id)}>
                {t.label}
                {badges[t.id] && <span className={`badge ${badges[t.id]!.cls || ""}`}>{badges[t.id]!.text}</span>}
              </button>
            ))}
          </nav>
          <div className={`worksplit${layout.inspector && inspector ? "" : " no-insp"}`}
            style={layout.inspector && inspector
              ? { gridTemplateColumns: `minmax(0,1fr) 6px ${inspW}px` } : undefined}>
            <div className="workbody" style={tab === "docs" ? { overflow: "hidden", display: "flex", flexDirection: "column" } : undefined}>
              {workBody}
            </div>
            {layout.inspector && inspector && (
              <>
                <div className="splitter" role="separator" aria-label="Redimensionează inspectorul"
                  onMouseDown={(e) => {
                    const startX = e.clientX, startW = inspW;
                    const move = (ev: MouseEvent) => {
                      const w = Math.min(720, Math.max(240, startW + startX - ev.clientX));
                      setInspW(w);
                      localStorage.setItem("canal.inspW", String(w));
                    };
                    const up = () => {
                      window.removeEventListener("mousemove", move);
                      window.removeEventListener("mouseup", up);
                    };
                    window.addEventListener("mousemove", move);
                    window.addEventListener("mouseup", up);
                  }} />
                <aside className="inspector" aria-label="Inspector">{fresh(inspector)}</aside>
              </>
            )}
          </div>
        </section>
      </main>

      <footer className="statusbar">
        <span title="Modul de lucru al sesiunii">mod: <b>{sess.mode}</b></span>
        <span title="Agenți ACP activi">🤖 {activeAgents} agenți activi</span>
        <button onClick={() => goTab("acum")} title="Lucruri care cer atenția ta">
          ⚡ {attTotal} în așteptare</button>
        {chatUnread > 0 && <span>💬 {chatUnread} mesaje noi</span>}
        {snap.freeze && <span style={{ color: "var(--bad)", fontWeight: 700 }}>⏸ înghețat</span>}
        <span className="sp" />
        <span>{live ? "● live · SSE" : "○ reconectez…"}</span>
        <span><kbd>Ctrl+K</kbd> caută · <kbd>Alt+1…8</kbd> tab-uri · <kbd>Ctrl+1/2</kbd> panouri · <kbd>Ctrl+I</kbd> inspector</span>
      </footer>

      {dialog && (
        <div className="dlg-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setDialog(null); }}>
          <div className={`dlg${dialog.wide ? " wide" : ""}`} role="dialog">{fresh(dialog.node)}</div>
        </div>
      )}

      {cmdk && <CmdK ctx={ctx} onClose={() => setCmdk(false)} />}

      {ctxMenuState && (
        <div className="ctxmenu" style={{ left: ctxMenuState.x, top: ctxMenuState.y }}
          onClick={(e) => e.stopPropagation()}>
          <div className="ctxhd">{ctxMenuState.title}</div>
          {ctxMenuState.items.map((item, i) => item === "---"
            ? <hr key={i} />
            : (
              <button key={i} className={item.danger ? "danger" : ""}
                onClick={() => { setCtxMenuState(null); item.fn?.(); }}>
                {item.icon && <span>{item.icon}</span>}<span style={{ flex: 1 }}>{item.label}</span>
                {item.hint && <span className="kbd">{item.hint}</span>}
              </button>
            ))}
        </div>
      )}

      <div className={`toast${toastState ? " on" : ""}`}>
        {toastState && <>
          <span>{toastState.msg}</span>
          {toastState.label && (
            <button className="btn sm pri" onClick={() => { setToastState(null); toastState.fn?.(); }}>
              {toastState.label}</button>
          )}
        </>}
      </div>
    </div>
  );
}

/** Paletă Ctrl+K completă: documente, sarcini, mesaje, tab-uri, agenți, acțiuni.
 *  Navigare săgeți + Enter (paleta există și în web; aici e la paritate). */
function CmdK({ ctx, onClose }: { ctx: ViewProps; onClose: () => void }) {
  const [q, setQ] = React.useState("");
  const [sel, setSel] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { inputRef.current?.focus(); }, []);

  const k = q.trim().toLowerCase();
  type Entry = { lbl: string; sub: string; fn: () => void };
  const list: Entry[] = [];
  for (const t of TABS) {
    if (!k || t.label.toLowerCase().includes(k)) {
      list.push({ lbl: t.label, sub: `tab · Alt+${t.key}`, fn: () => ctx.goTab(t.id) });
    }
  }
  for (const doc of ctx.snap.docs) {
    if (!k || doc.name.toLowerCase().includes(k)) {
      list.push({ lbl: "📄 " + doc.name, sub: doc.isPlan ? "plan" : "document", fn: () => ctx.openDoc(doc.name) });
    }
  }
  for (const t of ctx.snap.tasks) {
    if (!k || (t.id + " " + t.title).toLowerCase().includes(k)) {
      list.push({ lbl: `🗂 ${t.id} — ${t.title}`, sub: `${t.lane} · ${t.state}`, fn: () => ctx.goTab("tablou") });
    }
  }
  for (const a of ctx.snap.agents) {
    if (!k || a.handle.toLowerCase().includes(k)) {
      list.push({ lbl: `🤖 ${a.handle}`, sub: `${a.appName} · ${a.status}`, fn: () => ctx.goTab("agenti") });
    }
  }
  for (const m of [...ctx.snap.messages].reverse()) {
    if (list.length > 24) break;
    if (!k || (m.text + " " + m.from + " #" + m.n).toLowerCase().includes(k)) {
      list.push({ lbl: `💬 #${m.n} ${m.from}`, sub: m.text.slice(0, 70), fn: () => ctx.jumpMsg(m.n) });
    }
  }
  const shown = list.slice(0, 15);

  return (
    <div className="dlg-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dlg" role="dialog" aria-label="Caută">
        <input ref={inputRef} value={q} placeholder="Caută document, sarcină, mesaj #n, agent sau tab…"
          style={{ width: "100%", fontSize: 15.5, padding: "9px 12px" }}
          onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(shown.length - 1, s + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
            else if (e.key === "Enter" && shown[sel]) { onClose(); shown[sel].fn(); }
          }} />
        <div style={{ maxHeight: 320, overflowY: "auto", marginTop: 8 }}>
          {shown.map((x, i) => (
            <button key={i} className={`cmdk-item${i === sel ? " sel" : ""}`}
              onMouseEnter={() => setSel(i)}
              onClick={() => { onClose(); x.fn(); }}>
              <b>{x.lbl}</b>
              <span style={{ marginLeft: "auto", fontSize: 12.5, color: "var(--dim)" }}>{x.sub}</span>
            </button>
          ))}
          {!shown.length && <div className="empty">Nimic găsit.</div>}
        </div>
        <div style={{ fontSize: 12.5, color: "var(--dim2)", marginTop: 8 }}>
          <span className="kbd">↑↓</span> navighează · <span className="kbd">Enter</span> deschide · <span className="kbd">Esc</span> închide
        </div>
      </div>
    </div>
  );
}

/** Prima pornire: nucleul e viu, dar baza de date nu are nicio sesiune. */
function FirstRun({ onCreate }: { onCreate: (name: string, goal: string, proj: string) => Promise<void> }) {
  const [name, setName] = React.useState("");
  const [goal, setGoal] = React.useState("");
  const [proj, setProj] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const go = async () => {
    if (!name.trim()) { setErr("Dă un nume sesiunii."); return; }
    setBusy(true); setErr("");
    try { await onCreate(name.trim(), goal.trim(), proj.trim()); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <div className="app" style={{ display: "grid", placeItems: "center" }}>
      <div style={{ width: 460, maxWidth: "92vw" }}>
        <div className="logo" style={{ margin: "0 auto 10px", textAlign: "center" }}>◈</div>
        <h2 style={{ textAlign: "center" }}>Bun venit în Canal Agenți</h2>
        <p style={{ color: "var(--dim)", textAlign: "center", fontSize: 14 }}>
          Nu există încă nicio sesiune. Creează-o pe prima ca să poți invita agenți.
        </p>
        <div className="row"><input placeholder="Nume sesiune" style={{ flex: 1 }} value={name}
          onChange={(e) => setName(e.target.value)} autoFocus
          onKeyDown={(e) => { if (e.key === "Enter") void go(); }} /></div>
        <div className="row"><input placeholder="Folder proiect (opțional)" style={{ flex: 1 }} value={proj}
          onChange={(e) => setProj(e.target.value)} /></div>
        <div className="row"><textarea rows={3} placeholder="Scop (opțional)" style={{ width: "100%" }} value={goal}
          onChange={(e) => setGoal(e.target.value)} /></div>
        {err && <div style={{ color: "var(--bad)", margin: "6px 0" }}>{err}</div>}
        <div className="row"><button className="btn pri" disabled={busy} onClick={() => void go()}>Creează sesiunea</button></div>
      </div>
    </div>
  );
}
