import React from "react";
import { createApi, MockApi, type CanalApi, type Snapshot } from "./api";
import { AgentsView } from "./views/Agents";
import { CanalView } from "./views/Canal";
import { BoardView } from "./views/Board";
import { BrainstormView } from "./views/Brainstorm";
import { DocsView, MemoryView, UsageView, DoctorView } from "./views/Rest";
import { Badge, Field, Modal } from "./components/ui";
import { Markdown, fmtTime } from "./lib/format";

const VIEWS = [
  { id: "agenti", label: "Agenți și modele", icon: "🤖" },
  { id: "canal", label: "Canal", icon: "💬" },
  { id: "tablou", label: "Tablou", icon: "🗂" },
  { id: "brainstorming", label: "Brainstorming", icon: "🧠" },
  { id: "documente", label: "Documente", icon: "📄" },
  { id: "memorie", label: "Memorie", icon: "📌" },
  { id: "consum", label: "Consum", icon: "📊" },
  { id: "doctor", label: "Doctor", icon: "🩺" },
] as const;
type ViewId = (typeof VIEWS)[number]["id"];

interface Toast { id: number; text: string; err?: boolean }

function initialView(): ViewId {
  const h = location.hash.replace("#/", "").replace("#", "");
  return (VIEWS.some((v) => v.id === h) ? h : "agenti") as ViewId;
}

/** Notificare de sistem prin Rust (Tauri), dacă rulăm în aplicația nativă. */
async function notifySystem(title: string, body: string) {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("notify", { title, body });
  } catch { /* în browser nu există — banda de urgențe din interfață rămâne */ }
}

export default function App() {
  const [{ api: initialApi, forcedMock }] = React.useState(createApi);
  const [api, setApi] = React.useState<CanalApi>(initialApi);
  const [fallbackMock, setFallbackMock] = React.useState(false);
  const [snap, setSnap] = React.useState<Snapshot | null>(null);
  const [sid, setSid] = React.useState<string>("");
  const [view, setView] = React.useState<ViewId>(initialView);
  const [theme, setTheme] = React.useState(() => new URLSearchParams(location.search).get("theme") ?? localStorage.getItem("canal-theme") ?? "dark");
  const [density, setDensity] = React.useState(() => localStorage.getItem("canal-density") ?? "normal");
  const [palette, setPalette] = React.useState(false);
  const [help, setHelp] = React.useState(false);
  const [newSession, setNewSession] = React.useState(false);
  const [docName, setDocName] = React.useState<string | null>(null);
  const [docText, setDocText] = React.useState("");
  const [docWide, setDocWide] = React.useState(false);
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  const seenUrgent = React.useRef<Set<string>>(new Set());

  const toast = React.useCallback((text: string, err = false) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, err }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), err ? 7000 : 3800);
  }, []);

  const refresh = React.useCallback(async (a: CanalApi, s: string) => {
    const next = await a.getSnapshot(s || undefined);
    setSnap(next);
    if (!s) setSid(next.session.id);
    return next;
  }, []);

  // pornire: nucleul real; dacă nu răspunde, mock cu banner vizibil (nu date false ca reale)
  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await refresh(initialApi, "");
      } catch {
        if (!alive || forcedMock) return;
        const mock = new MockApi();
        setApi(mock); setFallbackMock(true);
        await refresh(mock, "");
        toast("Nucleul :8766 nu răspunde — afișez date mock de dezvoltare", true);
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    if (!sid) return;
    const unsub = api.subscribe(sid, () => { void refresh(api, sid).catch(() => {}); });
    return unsub;
  }, [api, sid, refresh]);

  React.useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("canal-theme", theme);
  }, [theme]);
  React.useEffect(() => {
    document.documentElement.dataset.density = density;
    localStorage.setItem("canal-density", density);
  }, [density]);
  React.useEffect(() => { location.hash = `/${view}`; }, [view]);

  // notificări de sistem la permisiuni/blocaje noi
  React.useEffect(() => {
    if (!snap) return;
    for (const p of snap.permissions) {
      if (!seenUrgent.current.has(`perm:${p.id}`)) {
        seenUrgent.current.add(`perm:${p.id}`);
        void notifySystem("Permisiune în așteptare", `${p.handle}: ${p.title}`);
      }
    }
    for (const m of snap.messages.filter((x) => x.type === "blocaj")) {
      if (!seenUrgent.current.has(`blocaj:${m.n}`)) {
        seenUrgent.current.add(`blocaj:${m.n}`);
        void notifySystem("Blocaj în canal", `${m.from}: ${m.text.slice(0, 120)}`);
      }
    }
  }, [snap]);

  const act = React.useCallback(async (fn: () => Promise<void>, success?: string) => {
    try {
      await fn();
      await refresh(api, sid);
      if (success) toast(success);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true);
    }
  }, [api, sid, refresh, toast]);

  // ?doc=nume.md deschide documentul la pornire (capturi / linkuri adânci)
  React.useEffect(() => {
    const d = new URLSearchParams(location.search).get("doc");
    if (d && sid) openDoc(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sid]);

  const openDoc = React.useCallback((name: string) => {
    setDocName(name); setDocText("Se încarcă…");
    api.readDoc(sid, name).then(setDocText).catch((e) => setDocText(`Eroare: ${e instanceof Error ? e.message : e}`));
  }, [api, sid]);

  // tastatură întâi: Ctrl+K paletă, Alt+1..8 ecrane, ? ajutor, t temă
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault(); setPalette((p) => !p); return;
      }
      if (typing) return;
      if (e.altKey && /^[1-8]$/.test(e.key)) {
        e.preventDefault(); setView(VIEWS[Number(e.key) - 1].id);
      } else if (e.key === "?") setHelp(true);
      else if (e.key === "t") setTheme((t) => (t === "dark" ? "light" : "dark"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!snap) {
    return <div className="app"><div style={{ margin: "auto", textAlign: "center" }}>
      <h2>◈ Canal Agenți</h2><p className="dim">Se conectează la nucleul local pe :8766…</p></div></div>;
  }

  const urgentCount = snap.permissions.length + snap.elicitations.length
    + snap.approvals.filter((a) => a.status === "in_asteptare").length;
  const blockers = snap.messages.filter((m) => m.type === "blocaj" && m.acks.length === 0);
  const viewProps = { snap, api, sid, act, openDoc, goView: (v: string) => setView(v as ViewId) };

  return (
    <div className="app">
      <header className="topbar">
        <span className="logo">◈ Canal <span>Agenți</span></span>
        <strong>{snap.session.name}</strong>
        <Badge>{snap.session.phase}</Badge>
        <Badge tone="accent">mod {snap.session.mode}</Badge>
        <span className="session-goal" title={snap.session.goal}>{snap.session.goal}</span>
        <span className="spacer" />
        {snap.runningNow && <Badge tone="info">▶ {snap.runningNow}</Badge>}
        {snap.freeze && <Badge tone="bad">⏸ înghețat: {snap.freeze}</Badge>}
        <button className="btn sm" onClick={() => setPalette(true)}>⌘K Caută / comandă</button>
        <button className="icon-btn" title="Densitate" onClick={() => setDensity(density === "compact" ? "normal" : "compact")}>
          {density === "compact" ? "☰" : "≣"}
        </button>
        <button className="icon-btn" title="Temă (t)" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
          {theme === "dark" ? "☀" : "☾"}
        </button>
        <button className="icon-btn" title="Scurtături (?)" onClick={() => setHelp(true)}>?</button>
      </header>

      {(fallbackMock || snap.source === "mock") && (
        <div className="mock-banner">
          ⚠ Date mock de dezvoltare{fallbackMock ? " — nucleul :8766 nu a răspuns" : " (?mock=1)"}.
          Interfața e aceeași; adaptorul real vorbește cu API-ul v1 al nucleului.
        </div>
      )}

      {(urgentCount > 0 || blockers.length > 0) && view !== "canal" && (
        <div className="urgency" role="alert">
          <strong>⚠ Atenție:</strong>
          {snap.permissions.map((p) => <span key={p.id}>permisiune de la <strong>{p.handle}</strong>: {p.title}</span>)}
          {snap.elicitations.map((e) => <span key={e.id}>întrebare structurată de la <strong>{e.handle}</strong></span>)}
          {blockers.map((m) => <span key={m.n}>blocaj #{m.n} de la <strong>{m.from}</strong></span>)}
          <button className="btn sm primary" onClick={() => setView("canal")}>Rezolvă în Canal</button>
        </div>
      )}

      <div className="main">
        <nav className="rail" aria-label="Navigare">
          <div className="nav">
            {VIEWS.map((v, i) => (
              <button key={v.id} className={view === v.id ? "active" : ""} onClick={() => setView(v.id)}>
                <span>{v.icon}</span>{v.label}
                {v.id === "canal" && urgentCount > 0 && <span className="count hot">{urgentCount}</span>}
                {v.id === "agenti" && <span className="count">{snap.agents.filter((a) => a.status !== "oprit").length}</span>}
                {v.id !== "canal" && v.id !== "agenti" && <kbd>Alt+{i + 1}</kbd>}
              </button>
            ))}
          </div>
          <h4>Sesiuni
            <button className="icon-btn" title="Sesiune nouă" onClick={() => setNewSession(true)}>＋</button>
          </h4>
          <div className="sessions">
            {snap.sessions.map((s) => (
              <button key={s.id} className={`session-item ${s.id === sid ? "active" : ""}`}
                onClick={() => { setSid(s.id); void refresh(api, s.id); }}>
                <span className="name">{s.closed ? "[închisă] " : ""}{s.name}</span>
                <span className="meta">{s.phase} · {s.messages} mesaje{s.updatedAt ? ` · ${fmtTime(s.updatedAt)}` : ""}</span>
              </button>
            ))}
          </div>
          <div className="rail-foot">
            {snap.session.projectDir && <div className="mono truncate" title={snap.session.projectDir}>{snap.session.projectDir}</div>}
            <div>nucleu :8766 · {snap.source === "mock" ? "mock" : "conectat"}</div>
          </div>
        </nav>

        <main className={`content ${view === "canal" ? "flush" : ""}`}>
          {view === "agenti" && <AgentsView {...viewProps} />}
          {view === "canal" && <CanalView {...viewProps} />}
          {view === "tablou" && <BoardView {...viewProps} />}
          {view === "brainstorming" && <BrainstormView {...viewProps} />}
          {view === "documente" && <DocsView {...viewProps} />}
          {view === "memorie" && <MemoryView {...viewProps} />}
          {view === "consum" && <UsageView {...viewProps} />}
          {view === "doctor" && <DoctorView {...viewProps} />}
        </main>

        {docName && (
          <aside className={`doc-panel ${docWide ? "wide" : ""}`} aria-label={`Document ${docName}`}>
            <div className="doc-head">
              <strong className="mono truncate grow">{docName}</strong>
              <button className="icon-btn" title={docWide ? "Restrânge" : "Extinde panoul"}
                onClick={() => setDocWide(!docWide)}>{docWide ? "⤡" : "⤢"}</button>
              <button className="icon-btn" title="Închide (Esc)" onClick={() => setDocName(null)}>✕</button>
            </div>
            <div className="doc-body"><Markdown text={docText} /></div>
          </aside>
        )}
      </div>

      {palette && (
        <Palette snap={snap} onClose={() => setPalette(false)}
          go={(v) => { setView(v); setPalette(false); }}
          openDoc={(n) => { openDoc(n); setPalette(false); }}
          toggleTheme={() => { setTheme(theme === "dark" ? "light" : "dark"); setPalette(false); }} />
      )}
      {help && (
        <Modal title="Scurtături de tastatură" onClose={() => setHelp(false)}>
          <table><tbody>
            <tr><td><kbd>Ctrl+K</kbd></td><td>Paletă de comenzi (ecrane, documente, agenți)</td></tr>
            <tr><td><kbd>Alt+1…8</kbd></td><td>Schimbă ecranul</td></tr>
            <tr><td><kbd>Ctrl+Enter</kbd></td><td>Trimite mesajul / promptul</td></tr>
            <tr><td><kbd>t</kbd></td><td>Temă întunecată / luminoasă</td></tr>
            <tr><td><kbd>?</kbd></td><td>Ajutorul ăsta</td></tr>
            <tr><td><kbd>Esc</kbd></td><td>Închide dialogul / panoul</td></tr>
          </tbody></table>
        </Modal>
      )}
      {newSession && (
        <NewSession onClose={() => setNewSession(false)}
          onCreate={async (name, goal, dir) => {
            try {
              const id = await api.createSession(name, goal, dir);
              setSid(id); await refresh(api, id); setNewSession(false);
              toast(`Sesiune creată: ${name}`);
            } catch (e) { toast(e instanceof Error ? e.message : String(e), true); }
          }} />
      )}

      <div className="toasts">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.err ? "err" : ""}`}>{t.text}</div>)}
      </div>
    </div>
  );
}

function Palette({ snap, onClose, go, openDoc, toggleTheme }: {
  snap: Snapshot; onClose: () => void; go: (v: ViewId) => void;
  openDoc: (name: string) => void; toggleTheme: () => void;
}) {
  const [q, setQ] = React.useState("");
  const [sel, setSel] = React.useState(0);
  const items = [
    ...VIEWS.map((v) => ({ label: `${v.icon} ${v.label}`, hint: "ecran", run: () => go(v.id) })),
    ...snap.docs.map((d) => ({ label: `📄 ${d.name}`, hint: "document", run: () => openDoc(d.name) })),
    ...snap.agents.map((a) => ({ label: `🤖 ${a.handle} (${a.model || a.appName})`, hint: "agent", run: () => go("agenti") })),
    ...snap.tasks.map((t) => ({ label: `🗂 ${t.id}: ${t.title}`, hint: "sarcină", run: () => go("tablou") })),
    { label: "☀/☾ Schimbă tema", hint: "acțiune", run: toggleTheme },
  ].filter((i) => i.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title="Paletă de comenzi" onClose={onClose}>
      <input className="palette-input" autoFocus placeholder="Caută ecran, document, agent, sarcină…"
        value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setSel(Math.min(sel + 1, items.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setSel(Math.max(sel - 1, 0)); }
          if (e.key === "Enter" && items[sel]) items[sel].run();
        }} />
      <div style={{ marginTop: 8 }}>
        {items.slice(0, 14).map((i, idx) => (
          <button key={idx} className={`palette-item ${idx === sel ? "sel" : ""}`}
            onMouseEnter={() => setSel(idx)} onClick={i.run}>
            <span className="grow">{i.label}</span><span className="faint small">{i.hint}</span>
          </button>
        ))}
        {items.length === 0 && <p className="faint">Nimic găsit pentru „{q}".</p>}
      </div>
    </Modal>
  );
}

function NewSession({ onClose, onCreate }: {
  onClose: () => void; onCreate: (name: string, goal: string, dir: string) => void;
}) {
  const [name, setName] = React.useState("");
  const [goal, setGoal] = React.useState("");
  const [dir, setDir] = React.useState("");
  return (
    <Modal title="Sesiune nouă" onClose={onClose}>
      <div className="invite-form">
        <div className="wide"><Field label="Nume"><input type="text" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field></div>
        <div className="wide"><Field label="Scop"><textarea rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} /></Field></div>
        <div className="wide"><Field label="Folder de proiect"><input type="text" value={dir} placeholder="~/workspace/projects/…" onChange={(e) => setDir(e.target.value)} /></Field></div>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn primary" disabled={!name.trim()} onClick={() => onCreate(name.trim(), goal, dir)}>Creează sesiunea</button>
        <button className="btn" onClick={onClose}>Anulează</button>
      </div>
    </Modal>
  );
}
