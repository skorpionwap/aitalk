import React from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createApi, MockApi, type CanalApi, type Snapshot } from "./api";
import { CORE_BASE, IN_REMOTE } from "./api/port";
import { notifica, notificariDisponibile } from "./lib/notifica";
import { useTelefon, type PanouMobil } from "./lib/telefon";
import { NavTelefon } from "./components/NavTelefon";
import type { GitRezumat, SessionInfo, SessionSignals } from "./api/types";
import { PanouProiecte, grupeaza } from "./components/PanouProiecte";
import { NoSessionsError, NucleuIndisponibil } from "./api/http";
import { blocheazaScrieri } from "./lib/mockGuard";
import { plural } from "./lib/plural";
import { DialogShell, MeniuContextual } from "./components/Modal";
import { VedereErrorBoundary } from "./components/VedereErrorBoundary";
import type { CtxMenuItem, TabId, ViewProps } from "./components/context";
import { Icon, pendingAttention } from "./components/ui";
import {
  AtribuieProiectDialog, DeleteSessionDialog, EditGoalDialog, FolderPicker, InviteAgentDialog, InviteTextDialog,
  NewSessionDialog, NewTaskDialog, ProiecteManageDialog, StopPortalDialog,
} from "./components/Dialogs";
import { AccesDistantaButon } from "./components/AccesDistantaButon";
import { Chat, type ChatHandle } from "./views/Chat";
import { LucruView, type LucruMod } from "./views/Lucru";
import { BoardView } from "./views/Board";
import { DocsView } from "./views/Docs";
import { DocRapid } from "./views/DocRapid";
import { BrainstormView } from "./views/Brainstorm";
import { ActivitateView, ConsumView, SetariView } from "./views/Rest";
import { GitView } from "./views/Git";
import { setMentionNames } from "./lib/md";
import { pornesteImagini, setContextImagini } from "./lib/imagini";
import { createRefreshScheduler, FlightGate, GenerationGuard } from "./lib/refresh";

/* Shell desktop «Canal agenți» — redesignul aprobat (prototipuri/HANDOFF-implementare.md):
   rail extensibil cu puncte de stare (zero cifre), antet slim 46px, dock dreapta cu
   tab-uri Documente/Inspector (resize 340–760, persistat), chat cu bule owner,
   strip de context, status bar 28px. Identitate Ubuntu păstrată: ◈, #e95420 raționat.
   Persistențe: canal.theme/s/layout/splitW/seenDocs/drafts + noi canal.rail/dock/dockwide/dockw. */


/* Owner #345: proiectul e obiect — sesiunile apar doar grupate per proiect. O singură implementare
   (PanouProiecte.grupeaza), folosită și de meniul de sesiuni din antet. */
export function grupeazaSesiuniPerProiect<T extends { id: string; closed: boolean; projectDir: string }>(
  sessions: T[], numePt: (dir: string) => string,
) {
  return grupeaza(sessions, numePt);
}

/** Rail: fără „Documente" — documentele se deschid din chat sau din butonul Panou. */
const RAIL: { id: TabId; label: string; icon: string; leg: string; cap?: string }[] = [
  { id: "lucru", label: "Acum & Echipa", icon: "bolt", leg: "⚡ Acum & Echipa", cap: "Principal" },
  { id: "tablou", label: "Sarcini", icon: "kanban", leg: "🗂 Sarcini & Recenzii" },
  { id: "git", label: "Modificări", icon: "git", leg: "🔀 Modificări" },
  { id: "documente", label: "Documente", icon: "file", leg: "📄 Documente" },
  { id: "brainstorm", label: "Idei", icon: "bulb", leg: "🧠 Idei (Brainstorming)", cap: "Decizii & observare" },
  { id: "activitate", label: "Istoric", icon: "pulse", leg: "📡 Istoric (Activitate)" },
  { id: "consum", label: "Bugete & context", icon: "pie", leg: "📊 Bugete & context" },
];
const RAIL_TABS: TabId[] = [...RAIL.map((r) => r.id), "control"];
/** Alt+1..8 urmează exact ordinea din rail (Setări e ultima). */
export const ORDINE_ALT: TabId[] = RAIL_TABS;

/** «Acum» și «Echipa» sunt un singur ecran; legăturile spre ele rămân valabile. */
const VECHI: Partial<Record<TabId, LucruMod>> = { acum: "flux", agenti: "config", aplicatii: "apps" };
const tabNou = (t: TabId): TabId => (VECHI[t] ? "lucru" : t);

const keyS = (sid: string, k: string) => `canal.cc.${k}.${sid}`;
const params = new URLSearchParams(location.search);

interface Layout { tab: TabId; chatHidden: boolean; workHidden: boolean; inspector: boolean }
const TAB_IDS: readonly TabId[] = ["lucru", "documente", "aplicatii", "acum", "agenti", "docs", "tablou", "brainstorm",
  "activitate", "consum", "git", "control"];
/** Citește `canal.layout` și normalizează: `tab` necunoscut → «lucru»; chat și zonă de lucru nu pot fi ambele ascunse. */
export const loadLayout = (): Layout => {
  const implicit: Layout = { tab: "lucru", chatHidden: false, workHidden: false, inspector: false };
  try {
    const raw = JSON.parse(localStorage.getItem("canal.layout") || "{}") ?? {};
    const cerut = (params.get("tab") as TabId | null) || raw.tab;
    const tab = typeof cerut === "string" && (TAB_IDS as readonly string[]).includes(cerut) ? tabNou(cerut as TabId) : "lucru";
    const chatHidden = Boolean(raw.chatHidden);
    return { tab, chatHidden, workHidden: chatHidden ? false : Boolean(raw.workHidden), inspector: Boolean(raw.inspector) };
  } catch { return implicit; }
};
/** `canal.splitW`: doar «NNpx» sau «NN%»; orice altceva (valoare coruptă) → implicitul. */
export const SPLIT_IMPLICIT = "340px";
export const citesteSplit = (raw: string | null): string =>
  raw && /^\d+(\.\d+)?(px|%)$/.test(raw) ? raw : SPLIT_IMPLICIT;
/** Lățimea chatului la tragerea splitter-ului: față de marginea din stânga a lui `main` (nu a ferestrei), între 24%
 *  din main și (main − rail − dock − 320 px) pentru zona de lucru; întoarce procente din lățimea lui main. */
export function splitDinMouse(clientX: number, mainLeft: number, mainW: number, railW: number, dockW: number): string {
  const x = clientX - mainLeft - railW; // lățimea chatului = de la capătul railului până la cursor
  const maxPx = Math.max(240, mainW - railW - dockW - 320);
  const px = Math.min(maxPx, Math.max(mainW * 0.24, x, 0));
  return Math.min(60, (px / mainW) * 100).toFixed(1) + "%";
}
/** `canal.vazut`: obiect {sesiune: număr}; intrările invalide se aruncă. */
export const citesteVazut = (raw: string | null): Record<string, number> => {
  try {
    const o = JSON.parse(raw || "{}");
    if (!o || typeof o !== "object" || Array.isArray(o)) return {};
    return Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "number" && Number.isFinite(v))) as Record<string, number>;
  } catch { return {}; }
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
  const [gitRez, setGitRez] = React.useState<GitRezumat | null>(null);
  /* panoul de proiecte: semnale per sesiune (agenți, în așteptare) și ultimul mesaj văzut pe fiecare */
  const [semnale, setSemnale] = React.useState<Record<string, SessionSignals>>({});
  const [vazute, setVazute] = React.useState<Record<string, number>>(
    () => citesteVazut(localStorage.getItem("canal.vazut")));
  const [error, setError] = React.useState("");
  const [stopped, setStopped] = React.useState(false);
  const [noSessions, setNoSessions] = React.useState(false);
  const [theme, setTheme] = React.useState(
    () => params.get("theme") || localStorage.getItem("canal.theme") || "light");
  const [layout, setLayout] = React.useState<Layout>(loadLayout);
  const [split, setSplit] = React.useState(() => citesteSplit(localStorage.getItem("canal.splitW")));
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
  // telefon: un singur panou odată (chat | lucru | meniu), cu bară de jos
  const telefon = useTelefon();
  const [panouMobil, setPanouMobil] = React.useState<PanouMobil>(() => {
    const v = sessionStorage.getItem("canal.mp");
    return v === "lucru" || v === "meniu" ? v : "chat";
  });
  const alegePanou = React.useCallback((p: PanouMobil) => { setPanouMobil(p); sessionStorage.setItem("canal.mp", p); }, []);
  const [visited, setVisited] = React.useState<Set<TabId>>(new Set([layout.tab]));
  const notificate = React.useRef<Set<string>>(new Set());
  const [seenBoardB, setSeenBoardB] = React.useState(-1);
  const chatRef = React.useRef<ChatHandle>(null);
  const toastTimer = React.useRef(0);
  const seenDocsRef = React.useRef<Record<string, number | string>>({});
  const prevDocsRef = React.useRef<Map<string, number | string>>(new Map());
  const initialLoad = React.useRef(true);

  // ── panouri noi: rail + dock (persistențe proprii, prefixul existent) ──
  const [railOpen, setRailOpen] = React.useState(
    () => localStorage.getItem("canal.rail") !== "0");
  const [dockOpen, setDockOpen] = React.useState(
    () => localStorage.getItem("canal.dock") === "1");
  const [dockCat, setDockCat] = React.useState<"docs" | "insp">("docs");
  const [dockW, setDockW] = React.useState(() => {
    const w = parseInt(localStorage.getItem("canal.dockw") || "0", 10);
    return w >= 340 && w <= 760 ? w : 408;
  });
  const [sesMenu, setSesMenu] = React.useState(false);
  /* numele proiectelor înregistrate, pentru antetele de grup din meniul de sesiuni */
  const [proiecteNume, setProiecteNume] = React.useState<Record<string, string>>({});

  const tab = layout.tab;
  // pe pagina Documente panoul lateral n-are voie să arate documentul a doua oară; rămâne doar Inspectorul
  const peDocumente = tab === "documente";
  const dockVizibil = dockOpen && !(peDocumente && dockCat === "docs");
  const setLayoutPersist = React.useCallback((next: Layout | ((prev: Layout) => Layout)) => {
    setLayout((prev) => {
      const resolved = typeof next === "function" ? next(prev) : next;
      localStorage.setItem("canal.layout", JSON.stringify(resolved));
      return resolved;
    });
  }, []);
  // cel puțin una dintre zone rămâne vizibilă: ascunzând-o pe una cât timp cealaltă e ascunsă, o readuc pe cealaltă
  const comutaChat = React.useCallback(() => setLayoutPersist((prev) =>
    prev.chatHidden ? { ...prev, chatHidden: false } : { ...prev, chatHidden: true, workHidden: false }), [setLayoutPersist]);
  const comutaLucru = React.useCallback(() => setLayoutPersist((prev) =>
    prev.workHidden ? { ...prev, workHidden: false } : { ...prev, workHidden: true, chatHidden: false }), [setLayoutPersist]);
  const openDock = React.useCallback((cat?: "docs" | "insp") => {
    if (cat) setDockCat(cat);
    setDockOpen(true);
    localStorage.setItem("canal.dock", "1");
  }, []);
  const toggleDock = React.useCallback(() => {
    setDockOpen((prev) => {
      const next = !prev;
      localStorage.setItem("canal.dock", next ? "1" : "0");
      return next;
    });
  }, []);
  const [lucruMod, setLucruMod] = React.useState<LucruMod>(() => VECHI[params.get("tab") as TabId] || "flux");
  const [agentAles, setAgentAles] = React.useState<string | null>(() => params.get("agent"));
  const goTab = React.useCallback((cerut: TabId) => {
    if (cerut === "docs") { openDock("docs"); return; }
    const mod = VECHI[cerut];
    if (mod) setLucruMod(mod);
    const t = tabNou(cerut);
    // pe pagina mare de documente panoul lateral ar arăta același lucru de două ori
    if (t === "documente") { setDockOpen(false); localStorage.setItem("canal.dock", "0"); }
    setWideRead(false);
    setVisited((prev) => new Set(prev).add(t));
    setLayoutPersist((prev) => ({ ...prev, tab: t, workHidden: false }));
    alegePanou("lucru"); // pe telefon, vederea aleasă se deschide (și se salvează); pe desktop nu are efect
  }, [setLayoutPersist, openDock, alegePanou]);
  const goTabRef = React.useRef(goTab);
  goTabRef.current = goTab;
  // ref-uri oglindă pentru callback-uri cu identitate stabilă (pct. 18):
  const sidRef = React.useRef(sid);
  sidRef.current = sid;
  const activeApiRef = React.useRef(activeApi);
  activeApiRef.current = activeApi;
  setContextImagini(activeApi, sid);
  React.useEffect(() => pornesteImagini(), []);
  const snapRef = React.useRef(snap);
  snapRef.current = snap;
  const forcedMockRef = React.useRef(forcedMock);
  forcedMockRef.current = forcedMock;

  React.useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("canal.theme", theme);
  }, [theme]);

  // clasele de panouri pe <body> (CSS-ul cheamă body.rail-open / dock-open etc.)
  React.useEffect(() => {
    // pe telefon meniul arată mereu etichetele
    document.body.classList.toggle("rail-open", railOpen || telefon);
  }, [railOpen, telefon]);
  React.useEffect(() => {
    document.body.classList.toggle("telefon", telefon);
    for (const p of ["chat", "lucru", "meniu"] as const) document.body.classList.toggle("mp-" + p, telefon && panouMobil === p);
  }, [telefon, panouMobil]);
  // o sesiune aleasă din meniu duce la chat
  const sidAnterior = React.useRef(sid);
  React.useEffect(() => {
    if (sidAnterior.current !== sid) { sidAnterior.current = sid; if (telefon) alegePanou("chat"); }
  }, [sid, telefon, alegePanou]);
  React.useEffect(() => {
    // la cititul mare panoul lateral se strânge: documentul e deja în zona de lucru
    document.body.classList.toggle("dock-open", dockVizibil && !(wideRead && docName));
  }, [dockVizibil, wideRead, docName]);
  React.useEffect(() => {
    document.body.classList.toggle("dock-free", dockOpen && dockW !== 408);
    document.body.style.setProperty("--dock-user", dockW + "px");
  }, [dockOpen, dockW]);
  React.useEffect(() => {
    document.body.classList.toggle("chat-hidden", layout.chatHidden);
    document.body.classList.toggle("work-hidden", layout.workHidden);
  }, [layout.chatHidden, layout.workHidden]);

  // pauza animațiilor când fereastra e ascunsă (memory leak real la streaming)
  React.useEffect(() => {
    const onVis = () => {
      document.documentElement.toggleAttribute("data-document-hidden", document.hidden);
    };
    document.addEventListener("visibilitychange", onVis);
    onVis();
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const toast = React.useCallback((msg: string, label?: string, fn?: () => void) => {
    setToastState({ msg, label, fn });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastState(null), label ? 6500 : 3000);
  }, []);

  const genRef = React.useRef(new GenerationGuard());
  const gateRef = React.useRef(new FlightGate());
  const loadedRef = React.useRef<{ api: CanalApi; sid: string } | null>(null);
  /* eșecurile de REȚEA consecutive (nu răspunsurile HTTP de eroare): abia al treilea comută pe mock */
  const eseciRetea = React.useRef(0);
  const reincearcaTimer = React.useRef(0);
  const refreshRef = React.useRef<(targetSid?: string, light?: boolean, fresh?: boolean) => Promise<void>>(() => Promise.resolve());
  React.useEffect(() => () => window.clearTimeout(reincearcaTimer.current), []);
  /** `fresh`: după o acțiune de scriere nu refolosește un refresh început înainte de ea (ar putea fi mai vechi). */
  const refresh = React.useCallback((targetSid?: string, light = false, fresh = false): Promise<void> => {
    const apiNow = activeApiRef.current;
    const wantSid = targetSid || sidRef.current || "";
    return gateRef.current.run([apiNow, wantSid], async () => {
      const gen = genRef.current.next();
      try {
        const s = await apiNow.getSnapshot(wantSid || undefined, { light });
        if (!genRef.current.isCurrent(gen)) return;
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
                setDocNameState(d.name); openDock("docs");
              });
            }
          }
        }
        prevDocsRef.current = new Map(s.docs.map((d) => [d.name, d.mtimeNs ?? d.mtime]));
        eseciRetea.current = 0;
      } catch (e) {
        if (!genRef.current.isCurrent(gen)) return;
        if (e instanceof NoSessionsError) {
          // baza goală (inclusiv după ștergerea ultimei sesiuni): FirstRun,
          // nu snapshotul sesiunii șterse
          eseciRetea.current = 0;
          setNoSessions(true);
          setSnap(null);
          loadedRef.current = null;
          setError("");
          return;
        }
        const retea = e instanceof NucleuIndisponibil || e instanceof TypeError;
        // încă n-am văzut nucleul: reîncercăm singuri (altfel ecranul «Se conectează…» nu se mai mișcă)
        const reincearca = () => {
          if (loadedRef.current) return;
          window.clearTimeout(reincearcaTimer.current);
          reincearcaTimer.current = window.setTimeout(() => {
            if (activeApiRef.current === apiNow) void refreshRef.current(wantSid || undefined);
          }, 2000);
        };
        if (retea && !forcedMockRef.current && apiNow === api) {
          eseciRetea.current += 1;
          if (eseciRetea.current >= 3) {
            eseciRetea.current = 0;
            // mock doar de citire: acțiunile de scriere nu pleacă în date de demonstrație
            setActiveApi(blocheazaScrieri(new MockApi()));
            setError(`Nucleul local (${CORE_BASE.replace(/^https?:\/\//, "")}) nu răspunde — afișez date mock de demonstrație.`);
          } else {
            setError((e as Error).message);
            reincearca();
          }
        } else {
          eseciRetea.current = 0;
          setError((e as Error).message);
          reincearca();
        }
      }
    }, fresh);
  }, [api, toast, openDock]);
  refreshRef.current = refresh;

  const schedulerRef = React.useRef<ReturnType<typeof createRefreshScheduler> | null>(null);
  React.useEffect(() => {
    const sch = createRefreshScheduler(() => refresh(undefined, true));
    schedulerRef.current = sch;
    return () => {
      sch.dispose();
      if (schedulerRef.current === sch) schedulerRef.current = null;
    };
  }, [refresh]);

  React.useEffect(() => {
    if (bootReady && !sid) void refresh();
  }, [bootReady, sid, activeApi, refresh]);

  // ramura din bara de jos: o singură comandă git ieftină, la 10 s și la revenirea în fereastră
  React.useEffect(() => {
    if (!bootReady || !sid) { setGitRez(null); return; }
    let viu = true;
    const citeste = () => {
      if (document.hidden) return;
      activeApi.gitRezumat(sid).then((r) => { if (viu) setGitRez(r); }).catch(() => { if (viu) setGitRez(null); });
    };
    citeste();
    const t = window.setInterval(citeste, 10_000);
    window.addEventListener("focus", citeste);
    return () => { viu = false; window.clearInterval(t); window.removeEventListener("focus", citeste); };
  }, [bootReady, sid, activeApi]);

  const onMock = !forcedMock && activeApi !== api;
  /* SSE căzut (live=false): refresh ușor la 15 s, doar cât ține starea aceea */
  React.useEffect(() => {
    if (!bootReady || !sid || live || onMock) return;
    const t = window.setInterval(() => { if (!document.hidden) void refresh(undefined, true); }, 15000);
    return () => window.clearInterval(t);
  }, [bootReady, sid, live, onMock, refresh]);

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
      } catch (e) {
        if (e instanceof NoSessionsError) {
          // nucleul a pornit târziu, cu baza goală: nu rămânem pe mock,
          // trecem pe API-ul real și refresh-ul arată FirstRun
          if (alive) { setActiveApi(api); setError(""); setNoSessions(true); setSnap(null); }
        }
        /* altfel încă jos: rămânem pe mock cu banner */
      }
      finally { inFlight = false; }
    }, 15000);
    return () => { alive = false; window.clearInterval(t); };
  }, [onMock, sid, api]);

  React.useEffect(() => {
    const onHash = () => {
      const h = location.hash.replace(/^#\/?/, "") as TabId;
      if (RAIL_TABS.includes(tabNou(h)) || h === "docs") goTab(h);
    };
    window.addEventListener("hashchange", onHash);
    onHash();
    return () => window.removeEventListener("hashchange", onHash);
  }, [goTab]);

  React.useEffect(() => {
    if (!sid || !bootReady) return;
    localStorage.setItem("canal.s", sid);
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

  React.useEffect(() => {
    if (!isTauri()) return;
    const subs: Promise<() => void>[] = [
      listen<string>("navigate", (e) => {
        const h = String(e.payload ?? "") as TabId;
        if (RAIL_TABS.includes(tabNou(h)) || h === "docs") goTab(h);
      }).catch(() => () => {}),
      listen("core-restarted", () => { toast("Nucleul a repornit."); void refresh(); })
        .catch(() => () => {}),
      listen<string>("core-restart-error", (e) =>
        toast("Repornirea nucleului a eșuat: " + String(e.payload ?? "")))
        .catch(() => () => {}),
    ];
    return () => { subs.forEach((sub) => sub.then((u) => u()).catch(() => {})); };
  }, [goTab, toast, refresh]);

  React.useEffect(() => {
    if (!notificariDisponibile()) return;
    for (const perm of snap?.permissions || []) {
      const cheie = `perm-${perm.id}`;
      if (notificate.current.has(cheie)) continue;
      notificate.current.add(cheie);
      notifica("Permisiune ACP de aprobat", `${perm.handle}: ${perm.title}`);
    }
    for (const el of snap?.elicitations || []) {
      const cheie = `elic-${el.id}`;
      if (notificate.current.has(cheie)) continue;
      notificate.current.add(cheie);
      notifica("Agentul cere un răspuns", `${el.handle}: ${el.message}`);
    }
  }, [snap?.permissions, snap?.elicitations]);

  const act = React.useCallback(async (fn: () => Promise<void>, success?: string) => {
    try {
      await fn();
      if (success) toast(success);
      await refresh(undefined, false, true);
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
    openDock("docs");
  }, [openDock, setDocName]);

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
    // poziția exactă (măsurată, în viewport) o stabilește MeniuContextual
    setCtxMenuState({ x: e.clientX, y: e.clientY, title, items });
  }, []);
  const setInspectorCb = React.useCallback((node: React.ReactNode | null) => {
    setInspector(node);
    if (node) openDock("insp");
    setLayoutPersist((prev) => ({ ...prev, inspector: Boolean(node) }));
  }, [setLayoutPersist, openDock]);
  const refreshCb = React.useCallback(() => { void refresh(); }, [refresh]);

  const openAgent = React.useCallback((handle: string) => {
    setAgentAles(handle); setLucruMod("config"); goTab("lucru");
  }, [goTab]);

  /* ctx există doar când snapshot-ul e al sesiunii curente: altfel Chat s-ar monta cu mesajele sesiunii vechi */
  const snapCurent = snap && snap.session.id === sid ? snap : null;
  // ștergerea unei sesiuni (dialogul își cere singur confirmarea); folosită de meniul rândului și de butonul lui
  const dialogStergeSesiune = (s: SessionInfo) => setDialog({
    node: <DeleteSessionDialog ctx={ctx!} sid={s.id} name={s.name} onDeleted={() => {
      if (s.id !== sid) { void refreshCb(); return; }
      const next = snap!.sessions.find((x) => x.id !== s.id && !x.closed) || snap!.sessions.find((x) => x.id !== s.id);
      if (next) setSid(next.id);
      else { setSnap(null); setSid(""); setNoSessions(true); }
    }} /> });
  const ctx: ViewProps | null = React.useMemo(() => snapCurent ? {
    snap: snapCurent, api: activeApi, sid, act, toast, openDoc, goTab, openAgent,
    jumpMsg, replyTo, openDialog, closeDialog, ctxMenu,
    dismissed, setDismissed, unreadDocs, markDocSeen,
    docName, setDocName, wideRead, setWideRead,
    inspector, setInspector: setInspectorCb,
    refresh: refreshCb,
  } : null, [
    snapCurent, activeApi, sid, act, toast, openDoc, goTab, openAgent,
    jumpMsg, replyTo, openDialog, closeDialog, ctxMenu,
    dismissed, setDismissed, unreadDocs, markDocSeen,
    docName, setDocName, wideRead, setWideRead, inspector, setInspectorCb, refreshCb,
  ]);
  /* numele proiectelor pentru panoul din rail și pentru meniul de sesiuni: la pornire, la schimbarea listei de
     sesiuni și la deschiderea meniului */
  const nrSesiuni = snap?.sessions.length ?? 0;
  React.useEffect(() => {
    if (!bootReady) return;
    let viu = true;
    activeApi.proiecte().then((ps) => {
      if (viu) setProiecteNume(Object.fromEntries(ps.map((p) => [p.dir, p.nume])));
    }).catch((e) => { if (viu) toast("Lista proiectelor nu s-a încărcat: " + (e as Error).message); });
    return () => { viu = false; };
  }, [bootReady, activeApi, nrSesiuni, sesMenu, toast]);

  /* semnalele celorlalte sesiuni: o dată la 10 s, ca bara de Git */
  const semnaleEsuat = React.useRef(false);
  React.useEffect(() => {
    if (!bootReady) return;
    let viu = true;
    const citeste = () => {
      if (document.hidden) return;
      activeApi.sessionSignals().then((r) => { semnaleEsuat.current = false; if (viu) setSemnale(r); })
        .catch((e) => {
          // un singur mesaj per serie de eșecuri (sondajul rulează la 10 s)
          if (viu && !semnaleEsuat.current) toast("Semnalele celorlalte sesiuni nu s-au încărcat: " + (e as Error).message);
          semnaleEsuat.current = true;
        });
    };
    citeste();
    const t = window.setInterval(citeste, 10_000);
    window.addEventListener("focus", citeste);
    return () => { viu = false; window.clearInterval(t); window.removeEventListener("focus", citeste); };
  }, [bootReady, activeApi, nrSesiuni, toast]);

  /* ce ai văzut: sesiunea activă își avansează singură cursorul; la prima întâlnire o sesiune nu se numără necitită */
  React.useEffect(() => {
    setVazute((v) => {
      let n = v;
      // sesiunile care nu mai există (șterse) nu rămân pe vecie în localStorage
      if (snap?.sessions) {
        const ids = new Set(snap.sessions.map((x) => x.id));
        const curat = Object.fromEntries(Object.entries(n).filter(([id]) => ids.has(id)));
        if (Object.keys(curat).length !== Object.keys(n).length) n = curat;
      }
      const pune = (id: string, m: number) => { if (n[id] !== m) n = { ...n, [id]: m }; };
      if (sid && snap?.session.id === sid) pune(sid, Math.max(v[sid] ?? 0, snap.session.messages));
      for (const [id, s] of Object.entries(semnale)) if (n[id] === undefined) pune(id, s.messages);
      if (n !== v) localStorage.setItem("canal.vazut", JSON.stringify(n));
      return n;
    });
  }, [sid, snap?.session.id, snap?.session.messages, snap?.sessions, semnale]);

  /* sesiune nouă, opțional direct într-un proiect (din «+» de pe rândul proiectului) */
  const sesiuneNoua = (dir = "") => {
    if (!ctx) return;
    setDialog({ node: <NewSessionDialog ctx={ctx}
      initial={dir ? { name: "", pb: "implementare", proj: dir, goal: "" } : undefined}
      onCreated={(id, invita) => {
        setSid(id);
        // ctx rămâne null («Se conectează…») până sosește snapshot-ul sesiunii noi; dialogul se montează abia atunci,
        // cu ctx-ul REAL al sesiunii noi (fresh() îl înlocuiește), nu cu un ctx fabricat din cel vechi
        if (invita) setDialog({ node: <InviteAgentDialog ctx={ctx} /> });
      }} /> });
  };

  const att = snap ? pendingAttention(snap, dismissed) : null;
  const attTotal = (att?.total || 0) + (snap?.permissions.length || 0) + (snap?.elicitations.length || 0);
  React.useEffect(() => {
    document.title = (attTotal ? `(${attTotal}) ` : "") + "AITalk — " + (snap?.session.name || "");
  }, [attTotal, snap?.session.name]);

  // Lot 7: notificări selective — întrebări/blocaje către owner și agenți oprit/prăbușit.
  // Prima încărcare marchează văzut fără notificare (ce era deja acolo te așteaptă în ⚡ Acum).
  // numerele mesajelor se repetă între sesiuni: cheile și „prima încărcare” sunt pe sesiune
  const sesiuniVazute = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!snap || !notificariDisponibile()) return;
    const atent = att ?? pendingAttention(snap, dismissed);
    const s = snap.session.id;
    // un agent care și-a revenit poate fi anunțat din nou la următoarea cădere
    for (const a of snap.agents) {
      if (a.status === "mort" || a.status === "eroare") continue;
      notificate.current.delete(`agent-${s}-${a.handle}-mort`);
      notificate.current.delete(`agent-${s}-${a.handle}-eroare`);
    }
    if (!sesiuniVazute.current.has(s)) {
      sesiuniVazute.current.add(s);
      for (const q of atent.questions) notificate.current.add(`msg-${s}-${q.n}`);
      for (const b of atent.blocks) notificate.current.add(`msg-${s}-${b.n}`);
      for (const a of snap.agents) {
        if (a.status === "mort" || a.status === "eroare") notificate.current.add(`agent-${s}-${a.handle}-${a.status}`);
      }
      return;
    }
    for (const q of atent.questions) {
      const cheie = `msg-${s}-${q.n}`;
      if (notificate.current.has(cheie)) continue;
      notificate.current.add(cheie);
      notifica("Întrebare nouă în canal", `${q.from}: ${(q.text || "").replace(/\s+/g, " ").slice(0, 120)}`);
    }
    for (const b of atent.blocks) {
      const cheie = `msg-${s}-${b.n}`;
      if (notificate.current.has(cheie)) continue;
      notificate.current.add(cheie);
      notifica("Blocaj raportat", `${b.from}: ${(b.text || "").replace(/\s+/g, " ").slice(0, 120)}`);
    }
    for (const a of snap.agents) {
      if (a.status !== "mort" && a.status !== "eroare") continue;
      const cheie = `agent-${s}-${a.handle}-${a.status}`;
      if (notificate.current.has(cheie)) continue;
      notificate.current.add(cheie);
      notifica(a.status === "mort" ? "Agent oprit" : "Agent în eroare", `${a.handle} — vezi ecranul „Agenți ACP”.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, dismissed]);

  React.useEffect(() => {
    if (!snap) return;
    if (tab === "tablou" || seenBoardB < 0) {
      setSeenBoardB(snap.counts.b);
      if (sid) localStorage.setItem(keyS(sid, "seenBoardB"), String(snap.counts.b));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, snap?.counts.b, sid]);
  const budgetWarn = snap?.agents.some((a) => (a.budgetPercent || 0) >= 80);
  const agentsWaiting = (snap?.permissions.length || 0) + (snap?.elicitations.length || 0);
  // puncte de stare pe rail (zero cifre)
  const dots: Partial<Record<TabId, string>> = {};
  if (agentsWaiting) dots.lucru = "bad";
  else if (attTotal) dots.lucru = "";
  if (budgetWarn) dots.consum = "warn";
  // contoarele din meniu, ca în prototip (restrâns, rămân doar punctele)
  const cifre: Partial<Record<TabId, string>> = {};
  if (agentsWaiting || attTotal) cifre.lucru = String(agentsWaiting || attTotal);
  if (snap?.tasks.length) cifre.tablou = `${snap.tasks.filter((t) => t.state === "facut").length}/${snap.tasks.length}`;
  if (unreadDocs.size) cifre.documente = String(unreadDocs.size);
  if (budgetWarn) cifre.consum = "!";
  // Modificări: câte fișiere sunt schimbate acum (același număr ca ±N din bara de jos)
  if (gitRez?.git && gitRez.modificate) cifre.git = String(gitRez.modificate);

  /* meniurile se închid la pierderea focusului ferestrei și la orice apăsare în afara lor, chiar dacă elementul
     apăsat oprește propagarea clicului */
  const meniuDeschis = Boolean(ctxMenuState || overflow || sesMenu);
  React.useEffect(() => {
    if (!meniuDeschis) return;
    const inchide = () => { setCtxMenuState(null); setOverflow(false); setSesMenu(false); };
    const jos = (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.(".ctxmenu,.sesmenu,.overflow-wrap")) return;
      inchide();
    };
    window.addEventListener("blur", inchide);
    document.addEventListener("pointerdown", jos, true);
    return () => { window.removeEventListener("blur", inchide); document.removeEventListener("pointerdown", jos, true); };
  }, [meniuDeschis]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const target = e.target as HTMLElement;
      const typingEl = ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable;
      // cu un dialog deschis, paleta ar apărea sub el (dar și-ar lua focusul)
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); if (!dialog) setCmdk(true); return; }
      if (e.key === "F5" || (mod && e.key.toLowerCase() === "r")) { e.preventDefault(); location.reload(); return; }
      if (e.key === "Escape") {
        // întâi se închide ce e deasupra; apoi cititul mare; dock-ul abia la urmă
        if (dialog || ctxMenuState || overflow || cmdk || sesMenu) {
          setDialog(null); setCtxMenuState(null); setOverflow(false); setCmdk(false); setSesMenu(false);
        } else if (wideRead) {
          setWideRead(false);
        } else if (!typingEl) {
          // Esc dintr-un câmp de text nu închide panoul lateral
          setDockOpen(false); localStorage.setItem("canal.dock", "0");
        }
        return;
      }
      const typing = typingEl;
      if (mod && e.key === "1") { e.preventDefault(); comutaChat(); }
      else if (mod && e.key === "2") { e.preventDefault(); comutaLucru(); }
      else if (mod && e.key.toLowerCase() === "i") {
        e.preventDefault(); openDock("insp");
      } else if (!typing && e.altKey && /^[1-8]$/.test(e.key)) {
        e.preventDefault();
        goTab(ORDINE_ALT[+e.key - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTab, setLayoutPersist, openDock, dialog, ctxMenuState, overflow, cmdk, sesMenu]);

  const onSplitterDown = (e: React.MouseEvent) => {
    e.preventDefault();
    const move = (ev: MouseEvent) => {
      const main = document.querySelector<HTMLElement>("main.main");
      const r = main?.getBoundingClientRect();
      const stanga = r?.left ?? 0;
      const latime = r?.width ?? window.innerWidth;
      const rail = document.querySelector<HTMLElement>("main.main > .rail")?.getBoundingClientRect().width ?? 0;
      const dockEl = document.body.classList.contains("dock-open") && window.innerWidth > 1280
        ? document.querySelector<HTMLElement>("main.main > .dock")?.getBoundingClientRect().width ?? 0 : 0;
      const valoare = splitDinMouse(ev.clientX, stanga, latime, rail, dockEl);
      setSplit(valoare);
      localStorage.setItem("canal.splitW", valoare);
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.style.userSelect = "";
    };
    document.body.style.userSelect = "none";
    document.body.classList.add("dock-resizing");
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const setDockWidthLive = (px: number) => {
    const w = Math.min(760, Math.max(340, px));
    setDockW(w);
    localStorage.setItem("canal.dockw", String(w));
  };
  const onDockResDown = (e: React.MouseEvent) => {
    e.preventDefault();
    document.body.classList.add("dock-resizing");
    document.body.style.userSelect = "none";
    const move = (ev: MouseEvent) => setDockWidthLive(window.innerWidth - ev.clientX);
    const up = () => {
      document.body.classList.remove("dock-resizing");
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  if (stopped) {
    return (
      <div className="stopped on">
        <div>
          <div className="mark" style={{ width: 40, height: 40, fontSize: 18, borderRadius: 12, margin: "0 auto 14px" }}>◈</div>
          <h2 style={{ margin: "0 0 6px", fontSize: 18, fontWeight: 600 }}>Portal oprit</h2>
          <p style={{ margin: "0 0 16px", color: "var(--dim)", fontSize: 14 }}>
            Nucleul local e oprit și agenții ACP deconectați. Sesiunile rămân pe disc.<br />
            Repornește cu <span className="cmd">./canal start</span>.
          </p>
          <button className="btn" onClick={() => location.reload()}>
            <Icon name="refresh" className="s14" />Reîncarcă interfața
          </button>
        </div>
      </div>
    );
  }
  if (noSessions) {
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
  const activeAgents = snap.agents.filter((a) =>
    ["liber", "lucreaza", "asteapta-permisiune", "asteapta-raspuns"].includes(a.status)).length;

  const pane = (id: TabId, node: React.ReactNode) => visited.has(id) || tab === id ? (
    <div key={`${sid}:${id}`} style={{ display: tab === id ? "contents" : "none" }}>
      <VedereErrorBoundary nume={RAIL.find((r) => r.id === id)?.label || (id === "control" ? "Setări" : id)}>{node}</VedereErrorBoundary>
    </div>
  ) : null;
  const workBody = (
    <>
      {pane("lucru", <LucruView ctx={ctx} mod={lucruMod} onMod={setLucruMod} agent={agentAles} onAgent={setAgentAles} />)}
      {pane("documente", <DocsView ctx={ctx} />)}
      {pane("tablou", <BoardView ctx={ctx} />)}
      {pane("brainstorm", <BrainstormView ctx={ctx} />)}
      {pane("activitate", <ActivitateView ctx={ctx} />)}
      {pane("consum", <ConsumView ctx={ctx} />)}
      {pane("git", <GitView ctx={ctx} />)}
      {pane("control", <SetariView key={sid} ctx={ctx} onSessionDeleted={() => {
        localStorage.removeItem("canal.s");
        const next = snap.sessions.find((s) => s.id !== sid && !s.closed) || snap.sessions.find((s) => s.id !== sid);
        if (next) setSid(next.id);
        else { setSnap(null); setSid(""); setNoSessions(true); }
      }} />)}
    </>
  );
  const fresh = (node: React.ReactNode) => React.isValidElement(node)
    ? React.cloneElement(node as React.ReactElement<{ ctx?: ViewProps }>, { ctx })
    : node;


  return (
    <div className="app" onClick={() => { setCtxMenuState(null); setOverflow(false); setSesMenu(false); }}>
      {/* ── antet slim 46px ── */}
      <header className="bar">
        <div className="brand"><span className="mark">◈</span><b>AITalk<i>portal ACP</i></b></div>
        <span className="overflow-wrap">
          <button className="sessbtn" title="Sesiunea activă — clic pentru schimbare, clic-dreapta pentru acțiuni"
            onClick={(e) => { e.stopPropagation(); setSesMenu(!sesMenu); }}
            onContextMenu={(e) => ctx.ctxMenu(e, sess.name, [
              { label: "Editează scop / fază", fn: () => setDialog({ node: <EditGoalDialog ctx={ctx} /> }) },
              { label: "Generator invitație", fn: () => setDialog({ node: <InviteTextDialog ctx={ctx} /> }) },
              "---",
              { label: "Șterge sesiunea", danger: true, fn: () => setDialog({
                node: <DeleteSessionDialog ctx={ctx} sid={sid} name={sess.name} onDeleted={() => {
                  const next = snap.sessions.find((s) => s.id !== sid && !s.closed)
                    || snap.sessions.find((s) => s.id !== sid);
                  if (next) setSid(next.id);
                  else { setSnap(null); setSid(""); setNoSessions(true); }
                }} /> }),
              },
            ])}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{sess.name}</span>
            <Icon name="chd" className="s14" />
          </button>
          {sesMenu && (
            <div className="sesmenu on" style={{ position: "absolute", left: 0, top: "calc(100% + 6px)", minWidth: 320, maxHeight: "70vh", overflowY: "auto" }}
              onClick={(e) => e.stopPropagation()}>
              <div className="shd">Sesiuni per proiect</div>
              {grupeazaSesiuniPerProiect(snap.sessions.filter((x) => !x.archived || x.id === sid), (dir) => proiecteNume[dir] || "").map((g) => (
                <React.Fragment key={g.dir || "fara-proiect"}>
                  <div className="shd" style={{ fontSize: 11, padding: "7px 10px 3px", color: "var(--dim2)", display: "flex", gap: 5, alignItems: "center" }}>
                    <Icon name="folder" className="s14" />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{g.dir ? g.nume : "⚠ Fără proiect"}</span>
                    {g.dir && <span style={{ color: "var(--dim2)", fontSize: 10.5, overflow: "hidden", textOverflow: "ellipsis" }}>{g.dir}</span>}
                  </div>
                  {g.sesiuni.length === 0 && <div className="srow" style={{ color: "var(--dim)", fontSize: 12.5, cursor: "default" }}>fără sesiuni încă</div>}
                  {g.sesiuni.map((s) => s.projectDir ? (
                    <button key={s.id} className={"srow" + (s.id === sid ? " cur" : "")}
                      onClick={() => { setSid(s.id); setSesMenu(false); toast("Sesiune activă: " + s.name); }}>
                      <span style={{ color: s.closed ? "var(--dim2)" : undefined, overflow: "hidden", textOverflow: "ellipsis" }}>{s.name}</span>
                      <span className="ph">{s.closed ? "închisă" : (s as { phase?: string }).phase || ""}</span>
                      {s.id === sid && <Icon name="check" className="s14" />}
                    </button>
                  ) : (
                    <div key={s.id} className={"srow" + (s.id === sid ? " cur" : "")} role="button" tabIndex={0}
                      style={{ cursor: "pointer" }}
                      onClick={() => { setSid(s.id); setSesMenu(false); toast("Sesiune activă: " + s.name); }}>
                      <span style={{ color: s.closed ? "var(--dim2)" : undefined, overflow: "hidden", textOverflow: "ellipsis" }}>{s.name}</span>
                      <button className="vb" style={{ color: "var(--warn)", flex: "none" }}
                        title="Sesiunea nu are proiect — atribuie-i unul"
                        onClick={(e) => { e.stopPropagation(); setSesMenu(false); setDialog({ node: <AtribuieProiectDialog ctx={ctx} sid={s.id} nume={s.name} /> }); }}>
                        atribuie…</button>
                      {s.id === sid && <Icon name="check" className="s14" />}
                    </div>
                  ))}
                </React.Fragment>
              ))}
              <hr />
              <button className="srow new" onClick={() => {
                setSesMenu(false);
                setDialog({ node: <ProiecteManageDialog ctx={ctx} /> });
              }}>
                <Icon name="folder" className="s14" />Gestionează proiectele…
              </button>
              <button className="srow new" onClick={() => { setSesMenu(false); sesiuneNoua(); }}>
                <Icon name="plus" className="s14" />Sesiune nouă…
              </button>
            </div>
          )}
        </span>
        <button className="tag" title={`Scop: ${sess.goal || "(fără scop)"} — clic pentru a schimba scopul sau faza`}
          onClick={() => setDialog({ node: <EditGoalDialog ctx={ctx} /> })}>
          <Icon name="flag" className="s14" />{sess.phase}
        </button>
        <button className="tag" title={sess.projectDir ? `Proiect: ${sess.projectDir} (clic pentru a schimba)` : "Alege folderul de proiect"}
          onClick={() => setDialog({
            node: <FolderPicker ctx={ctx} start={sess.projectDir} onSelect={(p) =>
              act(() => activeApi.updateSession(sid, { projectDir: p }), "Folder proiect actualizat: " + p)} />,
          })}>
          <Icon name="folder" className="s14" />{projName}
        </button>
        {snap.activeRuns.length > 0 && (
          <span className="runpill" title={snap.activeRuns.map((x) => `${x.source}: ${x.what} — ${x.cmd}`).join("\n")}>
            <span className="dotp" />{plural(snap.activeRuns.length, "rulare în curs", "rulări în curs")}
          </span>
        )}
        {snap.freeze && (
          <span className="runpill" style={{ background: "var(--bad-soft)", color: "var(--bad)" }}
            title={snap.freeze}>Build-uri înghețate</span>
        )}
        <div className="bar-r">
          <button className="cauta-pill" title="Salt rapid (Ctrl+K)" aria-label="Căutare și navigare rapidă"
            onClick={() => setCmdk(true)}><Icon name="search" className="s14" /><span>Caută sau sari la…</span><span className="kbd">Ctrl K</span></button>
          <AccesDistantaButon api={activeApi} />
          <button className="btn pri" title="Invită un agent ACP cu model, rol și acces"
            onClick={() => setDialog({ node: <InviteAgentDialog ctx={ctx} /> })}>
            <Icon name="plus" className="s14" />Invită agent
          </button>
          <button className="ibtn" title="Temă luminoasă / întunecată" aria-label="Schimbă tema"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            <Icon name={theme === "dark" ? "sun" : "moon"} />
          </button>
          <span className="overflow-wrap">
            <button className="ibtn" title="Mai multe acțiuni" aria-label="Mai multe acțiuni"
              onClick={(e) => { e.stopPropagation(); setOverflow(!overflow); }}>
              <Icon name="dots" />
            </button>
            {overflow && (
              <div className="ctxmenu on overflow-menu" onClick={(e) => e.stopPropagation()}>
                <button onClick={() => { setOverflow(false); setDialog({ node: <InviteTextDialog ctx={ctx} /> }); }}>
                  <Icon name="chat" className="s15" />Invitație text (agent extern)</button>
                <button onClick={() => { setOverflow(false); setDialog({ node: <NewTaskDialog ctx={ctx} /> }); }}>
                  <Icon name="kanban" className="s15" />Sarcină nouă</button>
                <button onClick={() => { setOverflow(false); setDialog({ node: <DeleteSessionDialog ctx={ctx} sid={sid} name={sess.name} onDeleted={() => {
                  const next = snap.sessions.find((s) => s.id !== sid && !s.closed);
                  if (next) setSid(next.id);
                }} /> }); }}>
                  <Icon name="trash" className="s15" />Șterge sesiunea</button>
                <button onClick={() => { setOverflow(false); setDialog({ node: <DesignNotes onClose={() => setDialog(null)} /> }); }}>
                  <Icon name="info" className="s15" />Note de design</button>
                {!IN_REMOTE && <hr />}
                {!IN_REMOTE && <button className="danger" onClick={() => {
                  setOverflow(false);
                  setDialog({ node: <StopPortalDialog ctx={ctx} onStopped={() => { if (isTauri()) void invoke("quit"); else setStopped(true); }} /> });
                }}><Icon name="power" className="s15" />Oprește portalul</button>}
              </div>
            )}
          </span>
          <span style={{ width: 1, height: 18, background: "var(--line)", margin: "0 2px" }} />
          <button className="ibtn" id="btnPanou" title="Panoul lateral: Documente · Inspector"
            aria-label="Comută panoul lateral" aria-pressed={dockVizibil}
            onClick={() => (peDocumente && !dockVizibil ? openDock("insp") : toggleDock())}><Icon name="pr" /></button>
        </div>
      </header>

      {(forcedMock || snap.source === "mock") && (
        <div className="mock-banner">
          Date mock de demonstrație{error ? ` — ${error}` : " (?mock=1)"} — nu sunt date reale din nucleu.
          {!forcedMock && (
            <button className="btn sm" style={{ marginLeft: 10 }} onClick={async () => {
              try { await api.getSnapshot(sid || undefined, { light: true }); setActiveApi(api); setError(""); }
              catch (e) { setError("Nucleul tot nu răspunde: " + (e as Error).message); }
            }}>Reîncearcă nucleul real</button>
          )}
        </div>
      )}
      {snap.warnings && snap.warnings.length > 0 && snap.source === "real" && (
        <div className="err-banner">⚠ Părți ale instantaneului nu s-au încărcat: {snap.warnings.join(", ")} — valorile afișate pot fi incomplete.</div>
      )}
      {error && snap.source === "real" && <div className="err-banner">{error}</div>}

      <main className="main" style={{ "--chat-w": split } as React.CSSProperties}>
        {/* ── rail extensibil ── */}
        <nav className="rail" aria-label="Vederi">
          <button className="rail-exp" title="Extinde / restrânge railul"
            aria-label="Extinde sau restrânge railul de navigare" aria-pressed={railOpen}
            onClick={() => { setRailOpen(!railOpen); localStorage.setItem("canal.rail", railOpen ? "0" : "1"); }}>
            <Icon name={railOpen ? "chvs-l" : "chvs-r"} />
            <span className="rtxt">{railOpen ? "Restrânge meniul" : "Extinde meniul"}</span>
          </button>
          {/* zona derulabilă: pe ferestre scunde derulează vederile + proiectele, iar «Setări» rămâne vizibil jos */}
          <div className="rail-scroll">
            {RAIL.map((r) => (
              <React.Fragment key={r.id}>
                {r.cap && <span className="rail-cap lbl">{r.cap}</span>}
                <button className="ritem" data-v={r.id} aria-current={tab === r.id}
                  title={`${r.label} (Alt+${ORDINE_ALT.indexOf(r.id) + 1})`}
                  onClick={() => goTab(r.id)}>
                  <Icon name={r.icon} />
                  <span className="rtxt">{r.label}</span>
                  <span className="sr-legacy">{r.leg}</span>
                  {cifre[r.id] && <span className={"rbadge" + (dots[r.id] ? " " + dots[r.id] : "")}>{cifre[r.id]}</span>}
                  {dots[r.id] !== undefined && (
                    <span className={"rdot" + (dots[r.id] ? " " + dots[r.id] : "")}
                      title={r.id === "lucru" ? "Ceva te așteaptă" : "Un agent peste 80% din context"} />
                  )}
                </button>
              </React.Fragment>
            ))}
            {snap && ctx ? (
              <PanouProiecte sessions={snap.sessions} activeSid={sid} signals={semnale} seen={vazute}
                projectName={(dir) => proiecteNume[dir] || ""} railOpen={railOpen}
                onSelect={(id) => { if (id !== sid) { setSid(id); toast("Sesiune activă: " + (snap.sessions.find((s) => s.id === id)?.name ?? id)); } }}
                onExpandRail={() => { setRailOpen(true); localStorage.setItem("canal.rail", "1"); }}
                onNew={(dir) => sesiuneNoua(dir)}
                onProjects={() => setDialog({ node: <ProiecteManageDialog ctx={ctx} /> })}
                onMenu={(e, s) => ctx.ctxMenu(e, s.name, [
                  { label: "Deschide", fn: () => setSid(s.id) },
                  "---",
                  ...(s.archived
                    ? [{ label: "Scoate din arhivă", fn: () => act(() => activeApi.archiveSession(s.id, true), "Sesiunea a revenit în listă.") }]
                    : s.closed
                      ? [{ label: "Arhivează", fn: () => act(() => activeApi.archiveSession(s.id), "Sesiune arhivată.") },
                         { label: "Redeschide", fn: () => act(() => activeApi.updateSession(s.id, { closed: false }), "Sesiune redeschisă.") }]
                      : [{ label: "Închide sesiunea", fn: () => act(() => activeApi.updateSession(s.id, { closed: true }), "Sesiune închisă; agenții ei au fost opriți.") }]),
                  "---",
                  { label: "Șterge sesiunea", danger: true, fn: () => dialogStergeSesiune(s) },
                ])}
                onArchive={(s, undo) => act(async () => {
                  if (!undo && !s.closed) await activeApi.updateSession(s.id, { closed: true });
                  await activeApi.archiveSession(s.id, undo);
                }, undo ? "Sesiunea a revenit în listă." : "Sesiune arhivată.")}
                onDelete={dialogStergeSesiune} />
            ) : <div className="grow" />}
          </div>
          <div className="rail-sep" />
          <button className="ritem" aria-current={tab === "control"} onClick={() => goTab("control")}
            title="Setări (Alt+8)" aria-label="Setări">
            <Icon name="sliders" /><span className="rtxt">Setări</span>
            <span className="sr-legacy">⚙ Setări</span>
          </button>
        </nav>

        {/* ── chat ── */}
        <Chat key={sid} ref={chatRef} ctx={ctx} onUnread={setChatUnread}
          onHide={comutaChat} workHidden={layout.workHidden} onToggleWork={comutaLucru} />
        <div className="split-h" title="Trage pentru a redimensiona (24–60%)"
          onMouseDown={onSplitterDown}
          onDoubleClick={() => { setSplit("340px"); localStorage.setItem("canal.splitW", "340px"); }} />

        {/* ── masa de lucru: strip + vederi ── */}
        <section className="work">
          {layout.chatHidden && (
            // în oglindă cu «Ascunde chatul» din antetul chatului: același colț, pe muchia dintre cele două zone
            <div className="chat-reveal">
              <button className="ibtn" title="Arată chatul (Ctrl+1)" aria-label="Arată chatul"
                onClick={comutaChat}>
                <Icon name="chvs-r" />
              </button>
              {chatUnread > 0 && <span className="sb-n">{plural(chatUnread, "mesaj nou", "mesaje noi")}</span>}
            </div>
          )}
          <div className="views" style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
            <div className="workbody" style={{ flex: 1, minHeight: 0, overflowY: "auto",
              display: tab === "docs" || wideRead ? "flex" : undefined, flexDirection: "column", position: "relative" }}>
              {wideRead && docName ? (
                <>
                  <DocsView key={"mare:" + sid + ":" + docName} ctx={ctx} />
                  {(snap?.permissions.length || 0) + (snap?.elicitations.length || 0) > 0 && (
                    <div style={{ position: "absolute", right: 16, bottom: 16, width: "min(360px, 90%)", zIndex: 40,
                      background: "var(--panel)", border: "2px solid var(--aub)", borderRadius: 12,
                      padding: "10px 12px", boxShadow: "0 10px 30px rgba(0,0,0,.25)" }}>
                      {(snap?.elicitations.length || 0) > 0 && (
                        <button className="btn" style={{ marginBottom: 8 }} onClick={() => goTab("acum")}>
                          {snap!.elicitations.length === 1 ? "Un agent are o întrebare cu formular" : `${snap!.elicitations.length} întrebări cu formular`}: răspunde în „Acum & Echipa”
                        </button>
                      )}
                      {(snap?.permissions || []).map((p) => (
                        <div key={p.id} style={{ marginBottom: 10 }}>
                          <b style={{ fontSize: 13 }}>{p.handle} cere voie</b>
                          <div style={{ fontSize: 12.5, color: "var(--dim)", margin: "3px 0 6px" }}>{p.title}</div>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button className="btn pri" onClick={() => act(() => activeApi.decidePermission(sid, p.id, "allow_once"), "Permis o dată ✓")}>Permite o dată</button>
                            <button className="btn" onClick={() => act(() => activeApi.decidePermission(sid, p.id, "reject_once"), "Refuzat.")}>Refuză</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : workBody}
            </div>
          </div>
        </section>

        {/* ── dock dreapta: Documente | Inspector ── */}
        <aside className="dock" aria-label="Panou documente">
          <div className="dock-in">
            <div className="dock-h">
              <div className="seg-tabs" role="tablist" aria-label="Categorii panou">
                {!peDocumente && (
                  <button className={dockCat === "docs" ? "on" : ""} role="tab"
                    aria-selected={dockCat === "docs"} onClick={() => setDockCat("docs")}>Document rapid</button>
                )}
                <button className={dockCat === "insp" ? "on" : ""} role="tab"
                  aria-selected={dockCat === "insp"} onClick={() => setDockCat("insp")}>Inspector</button>
              </div>
              <span style={{ flex: 1 }} />
              {!peDocumente && dockCat === "docs" && (
                <button className="ibtn" title="Deschide în pagina Documente" aria-label="Deschide în pagina Documente"
                  onClick={() => goTab("documente")}><Icon name="file" className="s15" /></button>
              )}
              <button className="ibtn" title="Închide panoul" aria-label="Închide panoul lateral"
                onClick={() => toggleDock()}><Icon name="x" className="s15" /></button>
            </div>
            <div className={"dpane" + (dockCat === "docs" ? " on" : "")} data-p="docs">
              {!peDocumente && !wideRead && <DocRapid ctx={ctx} onDeschide={() => goTab("documente")} />}
            </div>
            <div className={"dpane" + (dockCat === "insp" ? " on" : "")} data-p="insp">
              <div style={{ padding: "14px 16px", overflowY: "auto", flex: 1 }}>
                <span className="lbl">Inspector</span>
                <div style={{ marginBottom: 14 }}>
                  {inspector || <div className="insp-card" style={{ color: "var(--dim2)" }}>
                    Nimic selectat — dă click pe o sarcină în Sarcini.
                  </div>}
                </div>
                <span className="lbl" style={{ marginTop: 14 }}>Rezervări active</span>
                {(snap.reservations || []).length === 0 && (
                  <div className="insp-card" style={{ color: "var(--dim2)" }}>Nicio rezervare activă.</div>
                )}
                {(snap.reservations || []).map((r, i) => (
                  <div key={i} className="insp-card">
                    <b style={{ color: colorOfHandle(snap, r.handle) }}>{r.handle}</b>
                    <span className="mono">{r.path}</span>
                  </div>
                ))}
                <span className="lbl" style={{ marginTop: 16 }}>Scurtături</span>
                <div className="insp-card" style={{ display: "grid", gap: 5 }}>
                  <span><span className="kbd">Ctrl K</span>&nbsp; paletă rapidă</span>
                  <span><span className="kbd">Alt 1–8</span>&nbsp; vederi</span>
                  <span><span className="kbd">Ctrl 1</span>&nbsp; chat</span>
                  <span><span className="kbd">Ctrl 2</span>&nbsp; lucru</span>
                  <span><span className="kbd">Ctrl I</span>&nbsp; panou → Inspector</span>
                </div>
              </div>
            </div>
          </div>
        </aside>
        <div className="dock-res" title="Trage pentru a redimensiona panoul (340–760 px) · dublu-click resetează"
          onMouseDown={onDockResDown}
          onDoubleClick={() => { setDockW(408); localStorage.removeItem("canal.dockw"); }}
          aria-hidden="true" />
      </main>

      {/* ── status bar 28px ── */}
      {telefon && <NavTelefon panou={panouMobil} onPick={alegePanou} necitite={chatUnread} />}
      <footer className="sbar">
        <span className="si" title="Faza sesiunii">fază: <b style={{ fontWeight: 600 }}>{sess.phase}</b></span>
        {gitRez?.git && (
          <button onClick={() => goTab("git")}
            title={`Ramura ${gitRez.ramura}${gitRez.modificate ? ` · ${gitRez.modificate} fișiere schimbate` : ""}${gitRez.deTrimis ? ` · ${gitRez.deTrimis} de trimis` : ""}${gitRez.inUrma ? ` · în urma GitHub cu ${gitRez.inUrma}` : ""}`}>
            <Icon name="git" className="s14" /><b style={{ fontWeight: 600 }}>{gitRez.ramura}</b>
            {!!gitRez.modificate && <span className="sb-n">±{gitRez.modificate}</span>}
            {!!gitRez.deTrimis && <span className="sb-n">↑{gitRez.deTrimis}</span>}
            {!!gitRez.inUrma && <span className="sb-n">↓{gitRez.inUrma}</span>}
          </button>
        )}
        <span className="si"><Icon name="bot" className="s14" />{plural(activeAgents, "agent activ", "agenți activi")}</span>
        <button onClick={() => goTab("acum")} title="Lucruri care cer atenția ta">
          <Icon name="bolt" className="s14" /><b style={{ fontWeight: 600 }}>{attTotal}</b>&nbsp;în așteptare
        </button>
        {chatUnread > 0 && <span className="si">{plural(chatUnread, "mesaj nou", "mesaje noi")}</span>}
        <span className="sp" />
        <span className={"live" + (live ? "" : " off")}>{live ? "live · SSE" : "reconectez…"}</span>
        <span style={{ color: "var(--dim2)" }}>
          <span className="kbd">Ctrl K</span> caută · <span className="kbd">Alt 1–8</span> vederi ·{" "}
          <span className="kbd">Ctrl 1</span> chat · <span className="kbd">Ctrl 2</span> lucru ·{" "}
          <span className="kbd">Ctrl I</span> inspector
        </span>
      </footer>

      {dialog && (
        <DialogShell wide={dialog.wide} token={dialog.node} onClose={closeDialog}>{fresh(dialog.node)}</DialogShell>
      )}

      {cmdk && <CmdK ctx={ctx} onClose={() => setCmdk(false)} />}

      {ctxMenuState && (
        <MeniuContextual x={ctxMenuState.x} y={ctxMenuState.y} title={ctxMenuState.title} items={ctxMenuState.items}
          onClose={() => setCtxMenuState(null)} />
      )}

      <div className={"toast" + (toastState ? " on" : "")} role="status">
        {toastState && <>
          <span>{toastState.msg}</span>
          {toastState.label && (
            <button className="btn pri" onClick={() => { setToastState(null); toastState.fn?.(); }}>
              {toastState.label}</button>
          )}
        </>}
      </div>
    </div>
  );
}

function colorOfHandle(snap: Snapshot, handle: string): string {
  return snap.participants.find((p) => p.handle === handle)?.color || "var(--txt)";
}

/** Note de design — sertar cu ce s-a schimbat și de ce (din prototipul aprobat). */
function DesignNotes({ onClose }: { onClose: () => void }) {
  const moves: [string, string, string][] = [
    ["1", "Emoji înlocuite cu iconițe SVG", "Monoline 1,7 px, currentColor — rail, butoane, status bar. Iconița desenată citește ca instrument, emoji citește ca chat."],
    ["2", "Antet de la 12 controale la 6", "Scopul, fazele și rulările au ieșit din header și au devenit „strip de context” — conținut, nu crom."],
    ["3", "Suprafețe în trei tonuri", "chrome (rail / antet / status) < corp < panou. Adâncimea vine din ton; umbrele există doar pe straturile plutitoare."],
    ["4", "Panouri care se extind", "Rail 72 ⇄ 232 px; chatul se ascunde (Ctrl+1); masa de lucru se ascunde (Ctrl+2); documentele trăiesc în dock-ul din dreapta."],
    ["5", "Chat fără chenare", "Mesajele nu mai sunt carduri: avatar + nume colorat + text pe fundal comun; acțiunile apar la hover. Chenarul rămâne doar în composerul ridicat."],
    ["6", "Accent portocaliu raționat", "Două utilizări per ecran: navigarea activă + acțiunea primară. Semantica (ok / warn / bad / violet pentru elicitation) preia restul."],
    ["7", "Identitate Ubuntu păstrată", "Mark ◈ pe portocaliu, font Ubuntu 400/500/600, tot UI-ul în română, teme deschisă implicită + întunecată."],
    ["8", "Dock de documente în dreapta", "Se deschide din link-urile din chat sau din butonul Panou; resize 340–760 px persistat; tab-uri Documente / Inspector."],
    ["9", "Bule owner + ritm de ture", "Mesajele tale aliniate la dreapta, cu bule pliabile — mesajele agenților rămân plate, la stânga."],
  ];
  return (
    <>
        <h3>Note de design — ce s-a schimbat și de ce</h3>
        <div className="dbody" style={{ gap: 0 }}>
          {moves.map(([n, t, d]) => (
            <div key={n} className="move">
              <span className="n">{n}</span>
              <div><b>{t}</b><p>{d}</p></div>
            </div>
          ))}
        </div>
        <div className="dfoot">
          <button className="btn ghost" onClick={onClose}>Închide</button>
        </div>
    </>
  );
}

/** Paletă Ctrl+K: documente, sarcini, mesaje, vederi, agenți, acțiuni.
 *  Navigare săgeți + Enter; stilul nou (panel, radius 16, cotă pe grupuri în Faza C). */
function CmdK({ ctx, onClose }: { ctx: ViewProps; onClose: () => void }) {
  const [q, setQ] = React.useState("");
  const [sel, setSel] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { inputRef.current?.focus(); }, []);

  const k = q.trim().toLowerCase();
  type Entry = { lbl: string; sub: string; icon: string; fn: () => void };
  const list: Entry[] = [];
  for (const r of RAIL) {
    if (!k || r.label.toLowerCase().includes(k)) {
      list.push({ lbl: r.label, sub: "vedere", icon: r.icon, fn: () => ctx.goTab(r.id) });
    }
  }
  for (const doc of ctx.snap.docs) {
    if (!k || doc.name.toLowerCase().includes(k)) {
      list.push({ lbl: doc.name, sub: doc.isPlan ? "plan" : "document", icon: "file", fn: () => ctx.openDoc(doc.name) });
    }
  }
  for (const t of ctx.snap.tasks) {
    if (!k || (t.id + " " + t.title).toLowerCase().includes(k)) {
      list.push({ lbl: `${t.id} — ${t.title}`, sub: `${t.lane} · ${t.state}`, icon: "kanban", fn: () => ctx.goTab("tablou") });
    }
  }
  for (const a of ctx.snap.agents) {
    if (!k || a.handle.toLowerCase().includes(k)) {
      list.push({ lbl: a.handle, sub: `${a.appName} · ${a.status}`, icon: "bot", fn: () => ctx.openAgent?.(a.handle) });
    }
  }
  for (const m of [...ctx.snap.messages].reverse()) {
    if (list.length > 24) break;
    if (!k || (m.text + " " + m.from + " #" + m.n).toLowerCase().includes(k)) {
      list.push({ lbl: `#${m.n} ${m.from}`, sub: m.text.slice(0, 70), icon: "chat", fn: () => ctx.jumpMsg(m.n) });
    }
  }
  const shown = list.slice(0, 15);

  return (
    <>
      <div className="overlay on" onMouseDown={onClose} />
      <div className="palette on" role="dialog" aria-modal="true" aria-label="Salt rapid">
        <input ref={inputRef} value={q} placeholder="Caută vederi, documente, agenți, mesaje…"
          onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(shown.length - 1, s + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
            else if (e.key === "Enter" && shown[sel]) { onClose(); shown[sel].fn(); }
            else if (e.key === "Escape") onClose();
          }} />
        <div className="plist" role="listbox">
          {shown.map((x, i) => (
            <button key={i} className={"pitem" + (i === sel ? " sel" : "")} role="option"
              onMouseEnter={() => setSel(i)}
              onClick={() => { onClose(); x.fn(); }}>
              <Icon name={x.icon} className="s15" />
              <b>{x.lbl}</b>
              <span>{x.sub}</span>
            </button>
          ))}
          {!shown.length && <div style={{ padding: 18, textAlign: "center", color: "var(--dim2)", fontSize: 13 }}>Nimic găsit.</div>}
        </div>
        <div className="pfoot">
          <span className="kbd">↑ ↓</span> navighează · <span className="kbd">Enter</span> deschide · <span className="kbd">Esc</span> închide
        </div>
      </div>
    </>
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
        <h2 style={{ textAlign: "center" }}>Bun venit în AITalk</h2>
        <p style={{ color: "var(--dim)", textAlign: "center", fontSize: 14 }}>
          Nu există încă nicio sesiune. Creează-o pe prima ca să poți invita agenți.
        </p>
        <div className="row"><input className="inp" placeholder="Nume sesiune" style={{ flex: 1 }} value={name}
          onChange={(e) => setName(e.target.value)} autoFocus
          onKeyDown={(e) => { if (e.key === "Enter") void go(); }} /></div>
        <div className="row"><input className="inp" placeholder="Folder proiect (opțional)" style={{ flex: 1 }} value={proj}
          onChange={(e) => setProj(e.target.value)} /></div>
        <div className="row"><textarea className="inp" rows={3} placeholder="Scop (opțional)" style={{ width: "100%" }} value={goal}
          onChange={(e) => setGoal(e.target.value)} /></div>
        {err && <div style={{ color: "var(--bad)", margin: "6px 0" }}>{err}</div>}
        <div className="row"><button className="btn pri" disabled={busy} onClick={() => void go()}>Creează sesiunea</button></div>
      </div>
    </div>
  );
}
