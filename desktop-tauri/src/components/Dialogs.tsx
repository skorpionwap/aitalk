import React from "react";
import type { ViewProps } from "./context";
import type { PlanDetail, PermissionMode, Preset } from "../api/types";
import { PERMISSION_MODES } from "../api/types";
import { Md } from "./ui";

/* Dialogurile interfeței web, reproduse ca componente (aceleași câmpuri și texte),
   plus dialogurile ACP (invitare agent cu model/rol/mod, transfer, delegare). */

export function NewSessionDialog({ ctx, onCreated, initial }: {
  ctx: ViewProps; onCreated: (id: string) => void;
  initial?: { name: string; pb: string; proj: string; goal: string };
}) {
  const pbs = ctx.snap.settings?.playbooks || {};
  const [name, setName] = React.useState(initial?.name || "");
  const [pb, setPb] = React.useState(initial?.pb || "implementare");
  const [proj, setProj] = React.useState(initial?.proj ?? ctx.snap.session.projectDir ?? "");
  const [goal, setGoal] = React.useState(initial?.goal || "");
  return (
    <div>
      <h3>Sesiune nouă</h3>
      <div className="row"><input placeholder="Nume sesiune" style={{ flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
      <div className="row"><label style={{ fontSize: 13.5, color: "var(--dim)", minWidth: 75 }}>Playbook:</label>
        <select style={{ flex: 1 }} value={pb} onChange={(e) => setPb(e.target.value)}>
          {Object.entries(pbs).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select></div>
      <div style={{ fontSize: 12.5, color: "var(--dim)", margin: "-2px 0 6px" }}>{pbs[pb]?.desc || ""}</div>
      <div className="row">
        <input value={proj} onChange={(e) => setProj(e.target.value)} placeholder="Folder proiect (opțional — implicit canal-agenti)" style={{ flex: 1 }} />
        <button className="btn sm" onClick={() => ctx.openDialog(
          <FolderPicker ctx={ctx} start={proj || ctx.snap.session.projectDir}
            onSelect={(p) => ctx.openDialog(
              <NewSessionDialog ctx={ctx} onCreated={onCreated}
                initial={{ name, pb, proj: p, goal }} />)} />)}>📁 Răsfoiește</button>
      </div>
      <div className="row"><textarea rows={3} placeholder="Scop" style={{ width: "100%" }} value={goal} onChange={(e) => setGoal(e.target.value)} /></div>
      <div className="row">
        <button className="btn pri" onClick={async () => {
          try { const id = await ctx.api.createSession(name, goal, proj, pb); ctx.closeDialog(); onCreated(id); }
          catch (e) { ctx.toast((e as Error).message); }
        }}>Creează</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

export function DeleteSessionDialog({ ctx, sid, name, onDeleted }: {
  ctx: ViewProps; sid: string; name: string; onDeleted: () => void;
}) {
  return (
    <div>
      <h3>Șterge definitiv sesiunea</h3>
      <p style={{ fontSize: 14 }}>Sesiunea <b>{name || sid}</b> (<code className="cmd">{sid}</code>), împreună cu toate mesajele,
        tabloul, planurile, rezervările și documentele ei, va fi ștearsă definitiv.</p>
      <div className="row">
        <button className="btn bad" onClick={() => ctx.act(async () => {
          await ctx.api.deleteSession(sid); ctx.closeDialog(); onDeleted();
        }, "Sesiunea a fost ștearsă.")}>🗑 Șterge definitiv</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

export function EditGoalDialog({ ctx }: { ctx: ViewProps }) {
  const [phase, setPhase] = React.useState(ctx.snap.session.phase);
  const [goal, setGoal] = React.useState(ctx.snap.session.goal || "");
  return (
    <div>
      <h3>Scop &amp; Fază sesiune</h3>
      <div className="row"><label style={{ fontSize: 13.5, color: "var(--dim)" }}>Fază:</label>
        <select value={phase} onChange={(e) => setPhase(e.target.value)}>
          {["planificare", "analiza", "implementare", "verificare"].map((ph) => <option key={ph} value={ph}>{ph}</option>)}
        </select></div>
      <div className="row"><textarea rows={4} style={{ width: "100%" }} value={goal} onChange={(e) => setGoal(e.target.value)} autoFocus /></div>
      <div className="row">
        <button className="btn pri" onClick={() => ctx.act(async () => {
          await ctx.api.updateSession(ctx.sid, { goal, phase }); ctx.closeDialog();
        }, "Actualizat.")}>Salvează</button>
        <button className="btn" onClick={ctx.closeDialog}>Închide</button>
      </div>
    </div>
  );
}

export function FreezeDialog({ ctx }: { ctx: ViewProps }) {
  const [reason, setReason] = React.useState("Verificare owner în curs");
  if (ctx.snap.freeze) {
    return (
      <div><h3>▶ Deblochează build-urile</h3>
        <p style={{ fontSize: 14, color: "var(--dim)" }}>Înghețare activă: „{ctx.snap.freeze}”.</p>
        <div className="row">
          <button className="btn ok" onClick={() => ctx.act(async () => { await ctx.api.setFreeze(null); ctx.closeDialog(); }, "Build-urile au fost deblocate.")}>Deblochează</button>
          <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
        </div></div>
    );
  }
  return (
    <div><h3>⏸ Îngheață build-urile</h3>
      <div className="row"><label style={{ fontSize: 13.5, color: "var(--dim)" }}>Motiv:</label>
        <input style={{ flex: 1 }} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></div>
      <div className="row">
        <button className="btn bad" onClick={() => ctx.act(async () => {
          await ctx.api.setFreeze(reason || "Înghețat de owner"); ctx.closeDialog();
        }, "Build-urile au fost înghețate.")}>Îngheață</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div></div>
  );
}

export function InviteTextDialog({ ctx }: { ctx: ViewProps }) {
  const presets = ctx.snap.settings?.rolePresets || {};
  const others = ctx.snap.participants.filter((p) => p.kind !== "owner");
  const [handle, setHandle] = React.useState("");
  const [role, setRole] = React.useState("");
  const [takeFrom, setTakeFrom] = React.useState("");
  const [withState, setWithState] = React.useState(true);
  const [text, setText] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    ctx.api.invitationText(ctx.sid, handle, role, withState, takeFrom)
      .then((t) => { if (live) setText(t); }).catch(() => {});
    return () => { live = false; };
  }, [ctx.api, ctx.sid, handle, role, withState, takeFrom]);
  return (
    <div>
      <h3>Invitație pentru un agent nou (cu status actual)</h3>
      <p style={{ fontSize: 13.5, color: "var(--dim)", marginTop: 0 }}>
        Copierea nu creează participanți fantomă — agentul intră singur cu <code className="cmd">canal intra</code> și primește automat starea curentă.</p>
      <div className="row">
        <input placeholder="handle nou (ex. claude-free)" value={handle} onChange={(e) => setHandle(e.target.value)} />
        <select value="" onChange={(e) => { if (e.target.value) setRole(e.target.value); }}>
          <option value="">Rol personalizat…</option>
          {Object.entries(presets).map(([k, v]) => <option key={k} value={v}>{k}</option>)}
        </select>
        <input placeholder="rol (opțional)" style={{ flex: 1 }} value={role} onChange={(e) => setRole(e.target.value)} />
      </div>
      <div className="row" style={{ alignItems: "center" }}>
        <select value={takeFrom} onChange={(e) => setTakeFrom(e.target.value)}
          title="Include sarcinile și cache-ul cald de la un agent care a rămas fără cotă">
          <option value="">Nu preia de la alt agent</option>
          {others.map((p) => <option key={p.handle} value={p.handle}>Preia de la: {p.handle}</option>)}
        </select>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer" }}>
          <input type="checkbox" checked={withState} onChange={(e) => setWithState(e.target.checked)} />
          Include statusul actual &amp; contextul</label>
      </div>
      <textarea rows={16} readOnly style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 13, lineHeight: 1.45 }} value={text} />
      <div className="row">
        <button className="btn pri" onClick={async () => {
          try { await navigator.clipboard.writeText(text); setCopied(true); } catch { ctx.toast("Nu pot copia automat."); }
        }}>{copied ? "Copiat ✓" : "Copiază"}</button>
        <button className="btn" onClick={ctx.closeDialog}>Închide</button>
      </div>
    </div>
  );
}

export function FolderPicker({ ctx, start, onSelect }: {
  ctx: ViewProps; start: string; onSelect: (p: string) => void;
}) {
  const [listing, setListing] = React.useState<{ path: string; parent: string; dirs: { name: string; path: string; isGit: boolean }[] } | null>(null);
  const mountedRef = React.useRef(true);
  // gardă de generație: la navigare rapidă, un răspuns întârziat pentru un
  // folder vechi nu are voie să suprascrie folderul nou (review 181f5092)
  const loadGen = React.useRef(0);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; loadGen.current++; };
  }, []);
  const load = React.useCallback(async (p: string) => {
    const mine = ++loadGen.current;
    try {
      const res = await ctx.api.browseFolders(p);
      if (mountedRef.current && mine === loadGen.current) setListing(res);
    } catch (e) {
      if (mountedRef.current && mine === loadGen.current) ctx.toast((e as Error).message);
    }
  }, [ctx.api, ctx.toast]);
  React.useEffect(() => { load(start || ""); }, [load, start]);
  return (
    <div>
      <h3>📁 Alege folderul de proiect</h3>
      <div className="row">
        <button className="btn sm" onClick={() => listing && load(listing.parent)}>⬆ Sus</button>
        <code className="cmd" style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{listing?.path || "…"}</code>
      </div>
      <div style={{ maxHeight: 280, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 8, padding: 6, display: "grid", gap: 4 }}>
        {listing?.dirs.map((d) => (
          <button key={d.path} className="cmdk-item" onClick={() => load(d.path)}>
            <span>📁 {d.name}</span>{d.isGit && <span className="vb ok" style={{ marginLeft: "auto" }}>git</span>}
          </button>
        )) || <div className="empty" style={{ padding: 12 }}>Se încarcă…</div>}
        {listing && !listing.dirs.length && <div className="empty" style={{ padding: 12 }}>Niciun subdirector.</div>}
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn pri" onClick={() => { if (listing) { ctx.closeDialog(); onSelect(listing.path); } }}>✓ Selectează acest folder</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

export function AddMemoryDialog({ ctx }: { ctx: ViewProps }) {
  const [kind, setKind] = React.useState("decizie");
  const [title, setTitle] = React.useState("");
  const [text, setText] = React.useState("");
  return (
    <div>
      <h3>📌 Adaugă în Memoria de proiect</h3>
      <div className="row">
        <label style={{ fontSize: 13.5, color: "var(--dim)" }}>Tip:</label>
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="decizie">📌 Decizie</option><option value="capcana">⚠ Capcană</option>
          <option value="minoritate">🗣 Raport minoritar</option><option value="preferinta">★ Preferință</option>
        </select>
        <input placeholder="Titlu scurt" style={{ flex: 1 }} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </div>
      <div className="row"><textarea rows={4} placeholder="Descriere concisă (vizibilă în toate sesiunile viitoare)…" style={{ width: "100%" }}
        value={text} onChange={(e) => setText(e.target.value)} /></div>
      <div className="row">
        <button className="btn pri" onClick={() => ctx.act(async () => {
          await ctx.api.addMemory(ctx.sid, kind, title, text); ctx.closeDialog();
        }, "Salvat în Memoria de proiect.")}>Salvează</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

export function NewTaskDialog({ ctx }: { ctx: ViewProps }) {
  const [id, setId] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [lane, setLane] = React.useState(ctx.snap.participants[0]?.handle || "owner");
  const [text, setText] = React.useState("");
  const [deps, setDeps] = React.useState("");
  return (
    <div>
      <h3>Sarcină nouă</h3>
      <div className="row">
        <input placeholder="ID (ex. F3-export)" style={{ width: 160 }} value={id} onChange={(e) => setId(e.target.value)} autoFocus />
        <input placeholder="Titlu scurt" style={{ flex: 1 }} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="row">
        <label style={{ fontSize: 13.5, color: "var(--dim)" }}>Atribuie:</label>
        <select value={lane} onChange={(e) => setLane(e.target.value)}>
          {ctx.snap.participants.map((p) => <option key={p.handle} value={p.handle}>{p.handle}</option>)}
        </select>
        <input placeholder="Depinde de (ID-uri separate prin virgulă)" style={{ flex: 1 }} value={deps} onChange={(e) => setDeps(e.target.value)} />
      </div>
      <div className="row"><textarea rows={2} placeholder="Detalii (opțional)" style={{ width: "100%" }} value={text} onChange={(e) => setText(e.target.value)} /></div>
      <div className="row">
        <button className="btn pri" onClick={() => ctx.act(async () => {
          await ctx.api.addTask(ctx.sid, id.trim(), title.trim(), lane, text.trim(),
            deps.split(",").map((s) => s.trim()).filter(Boolean));
          ctx.closeDialog();
        }, "Sarcină adăugată.")}>Creează</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

export function NewDocDialog({ ctx, presetName = "", presetText = "", from = "owner" }: {
  ctx: ViewProps; presetName?: string; presetText?: string; from?: string;
}) {
  const [name, setName] = React.useState(presetName);
  const [text, setText] = React.useState(presetText);
  const [announce, setAnnounce] = React.useState(true);
  return (
    <div>
      <h3>Încarcă / Scrie document</h3>
      <div className="row">
        <input placeholder="nume-fisier.md" style={{ flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} />
        <input type="file" accept=".md,.txt,.json,.csv,.log,.diff,.patch" onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return;
          if (!name) setName(f.name);
          setText(await f.text());
        }} />
      </div>
      <div className="row"><textarea rows={10} placeholder="Conținut Markdown / text…"
        style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 13.5, lineHeight: 1.5 }}
        value={text} onChange={(e) => setText(e.target.value)} /></div>
      <div className="row">
        <label style={{ fontSize: 13.5, color: "var(--dim)" }}>
          <input type="checkbox" checked={announce} onChange={(e) => setAnnounce(e.target.checked)} /> Anunță și în chat</label>
        <button className="btn pri" style={{ marginLeft: "auto" }} onClick={() => ctx.act(async () => {
          const saved = await ctx.api.saveDoc(ctx.sid, name.trim(), text, announce, from);
          ctx.closeDialog(); ctx.openDoc(saved);
        }, "Document salvat: " + name.trim())}>Salvează document</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

export function SkillDialog({ ctx, skillId, edit, previewText }: {
  ctx: ViewProps; skillId: string; edit?: boolean; previewText?: string;
}) {
  const sk = ctx.snap.settings?.skills.find((x) => x.id === skillId);
  const [text, setText] = React.useState(previewText ?? sk?.content ?? "");
  if (!sk) return <div><h3>Skill negăsit.</h3><button className="btn" onClick={ctx.closeDialog}>Închide</button></div>;
  if (edit) {
    return (
      <div>
        <h3>✏ Editare skill: <code className="cmd">{sk.path}</code></h3>
        <div className="row"><textarea rows={16} style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 13, lineHeight: 1.5 }}
          value={text} onChange={(e) => setText(e.target.value)} /></div>
        <div className="row">
          <button className="btn pri" onClick={() => ctx.act(async () => {
            await ctx.api.saveSkill(ctx.sid, sk.id, text); ctx.closeDialog(); ctx.refresh();
          }, "Skill salvat: " + sk.id)}>💾 Salvează skill</button>
          <button className="btn" onClick={() => ctx.openDialog(
            <SkillDialog ctx={ctx} skillId={skillId} previewText={text} />, true)}>📖 Previzualizează</button>
          <button className="btn" onClick={ctx.closeDialog}>Închide</button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
        <h3 style={{ margin: 0 }}>🧩 {sk.name} <code className="cmd">{sk.path}</code></h3>
        <div style={{ display: "flex", gap: 6 }}>
          <button className="btn sm" onClick={() => ctx.openDialog(<SkillDialog ctx={ctx} skillId={skillId} edit />, true)}>✏ Editează</button>
          <button className="btn sm" onClick={ctx.closeDialog}>✕</button>
        </div>
      </div>
      <div style={{ maxHeight: "68vh", overflowY: "auto", paddingRight: 4 }}>
        {previewText != null && previewText !== sk.content && (
          <div style={{ fontSize: 12.5, color: "var(--warn)", marginBottom: 6 }}>
            ⚠ Previzualizare a textului editat, nesalvat încă.</div>
        )}
        <Md text={previewText ?? sk.content} />
      </div>
    </div>
  );
}

export function SelectionCommentDialog({ ctx, docName, plan, anchor, sectionTitle, quote, from, onDone }: {
  ctx: ViewProps; docName: string; plan: PlanDetail | null; anchor: string;
  sectionTitle: string; quote: string; from: string; onDone: () => void;
}) {
  const [text, setText] = React.useState("");
  const isPlan = Boolean(plan);
  const save = () => {
    if (!text.trim()) return ctx.toast("Scrie un comentariu mai întâi.");
    ctx.act(async () => {
      if (isPlan && plan) {
        await ctx.api.planComment(ctx.sid, docName, plan.version, anchor, sectionTitle, text.trim(), quote, from);
        ctx.closeDialog(); onDone();
        ctx.toast("Comentariu salvat pe plan. Când termini, apasă „🔄 Trimite review”.");
      } else {
        await ctx.api.postMessage(ctx.sid,
          `📄 Observație pe \`${docName}\` (**${sectionTitle}**):\n> „${quote}”\n\n${text.trim()}`,
          "întrebare", "toți", undefined, from);
        ctx.closeDialog();
        ctx.toast("Observația a fost postată în canal (fără a schimba faza sesiunii).");
      }
    });
  };
  return (
    <div>
      <h3>{isPlan ? "💬 Comentează selecția din plan" : "💬 Observație pe document"}</h3>
      <div style={{ fontSize: 12.5, color: "var(--dim)", marginBottom: 6 }}>
        {isPlan ? "Plan" : "Document"}: <code className="cmd">{docName}</code> · Secțiune: <b>{sectionTitle}</b></div>
      <div className="plan-quote" style={{ fontSize: 13.5, marginBottom: 10 }}>„{quote}”</div>
      <div className="row"><textarea rows={3} placeholder="Scrie observația ta pentru acest pasaj… (Ctrl+Enter trimite)"
        style={{ width: "100%" }} value={text} autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); save(); } }} /></div>
      <div className="row">
        <button className="btn pri" onClick={save}>{isPlan ? "💾 Salvează comentariul" : "💬 Trimite observația în canal"}</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

export function ResolveCommentDialog({ ctx, commentId, onDone }: {
  ctx: ViewProps; commentId: number; onDone: () => void;
}) {
  const [note, setNote] = React.useState("");
  return (
    <div>
      <h3>Marchează comentariul #{commentId} rezolvat</h3>
      <div className="row"><textarea rows={3} placeholder="Notă explicativă (opțional)" style={{ width: "100%" }}
        value={note} onChange={(e) => setNote(e.target.value)} autoFocus /></div>
      <div className="row">
        <button className="btn ok" onClick={() => ctx.act(async () => {
          await ctx.api.resolvePlanComment(ctx.sid, commentId, note); ctx.closeDialog(); onDone();
        }, "Comentariu marcat rezolvat ✓")}>✓ Confirmă rezolvarea</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

export function RequestChangesDialog({ ctx, docName, plan, onDone }: {
  ctx: ViewProps; docName: string; plan: PlanDetail; onDone: () => void;
}) {
  const openCm = plan.comments.filter((c) => c.status === "deschis");
  const [summary, setSummary] = React.useState("");
  return (
    <div>
      <h3>🔄 Cere modificări pe {docName} (v{plan.version})</h3>
      <p style={{ fontSize: 13.5, color: "var(--dim)", marginTop: 0 }}>
        Se trimite un mesaj structurat către <b>{plan.author}</b> cu <b>{openCm.length}</b> comentarii deschise și planul trece în <i>modificări cerute</i>.</p>
      {openCm.length > 0 && (
        <div style={{ maxHeight: 170, overflowY: "auto", display: "grid", gap: 6, marginBottom: 8 }}>
          {openCm.map((c) => (
            <div key={c.id} style={{ padding: "6px 9px", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 7, fontSize: 13 }}>
              <b>#{c.id} [{c.sectionTitle}]</b>{c.quote && <i> „{c.quote.slice(0, 80)}{c.quote.length > 80 ? "…" : ""}”</i>}: {c.text}
            </div>
          ))}
        </div>
      )}
      <div className="row"><textarea rows={3} placeholder="Rezumat / indicație generală (opțional dacă ai deja comentarii)…"
        style={{ width: "100%" }} value={summary} onChange={(e) => setSummary(e.target.value)} /></div>
      <div className="row">
        <button className="btn warn" onClick={() => ctx.act(async () => {
          await ctx.api.planAction(ctx.sid, docName, "request_changes", summary, { version: plan.version });
          ctx.closeDialog(); onDone();
        }, "Cerere de modificări trimisă în canal.")}>🔄 Trimite cererea ({openCm.length})</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

export function ProceedDialog({ ctx, docName, plan, onDone }: {
  ctx: ViewProps; docName: string; plan: PlanDetail; onDone?: () => void;
}) {
  const pts = plan.parsedTasks || [];
  const [createTasks, setCreateTasks] = React.useState(true);
  const [nextPhase, setNextPhase] = React.useState("implementare");
  const [note, setNote] = React.useState("");
  return (
    <div>
      <h3>🚀 Proceed — Aprobă planul și începe implementarea</h3>
      <p style={{ fontSize: 13.5, color: "var(--dim)", marginTop: 0 }}>
        Plan: <code className="cmd">{docName}</code> <b>v{plan.version}</b> ({plan.title}).
        Va posta decizia în canal și va trece faza sesiunii în <b>{nextPhase}</b>.</p>
      {pts.length > 0 && (
        <div className="row"><label style={{ fontSize: 13.5, display: "flex", gap: 7, alignItems: "center" }}>
          <input type="checkbox" checked={createTasks} onChange={(e) => setCreateTasks(e.target.checked)} />
          <span>Creează automat <b>{pts.length}</b> sarcini pe Tablou ({pts.slice(0, 5).map((t) => t.task).join(", ")}{pts.length > 5 ? "…" : ""})</span>
        </label></div>
      )}
      <div className="row"><label style={{ fontSize: 13.5, color: "var(--dim)" }}>Fază țintă:</label>
        <select value={nextPhase} onChange={(e) => setNextPhase(e.target.value)}>
          <option value="implementare">implementare</option><option value="verificare">verificare</option>
        </select></div>
      <div className="row"><textarea rows={2} placeholder="Notă finală de aprobare (opțional)…" style={{ width: "100%" }}
        value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="row">
        <button className="btn proceed" onClick={() => ctx.act(async () => {
          await ctx.api.planAction(ctx.sid, docName, "proceed", note,
            { version: plan.version, createTasks, nextPhase });
          ctx.closeDialog(); onDone?.();
        }, `Proceed aprobat (${docName} v${plan.version}) → ${nextPhase}`)}>🚀 Confirmă Proceed</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

/** Proceed pornit din Acum (fără detaliul planului încărcat încă). */
export function ProceedByDocDialog({ ctx, docName }: { ctx: ViewProps; docName: string }) {
  const [plan, setPlan] = React.useState<PlanDetail | null>(null);
  const [err, setErr] = React.useState("");
  React.useEffect(() => {
    let live = true;
    ctx.api.planDetail(ctx.sid, docName)
      .then((p) => { if (live) setPlan(p); })
      .catch((e) => { if (live) setErr((e as Error).message); });
    return () => { live = false; };
  }, [ctx.api, ctx.sid, docName]);
  if (err) return <div><h3>🚀 Proceed</h3><p style={{ color: "var(--bad)" }}>{err}</p>
    <button className="btn" onClick={ctx.closeDialog}>Închide</button></div>;
  if (!plan) return <div><h3>🚀 Proceed</h3><p style={{ color: "var(--dim)" }}>Se încarcă planul…</p></div>;
  return <ProceedDialog ctx={ctx} docName={docName} plan={plan} />;
}

export function RemoveParticipantDialog({ ctx, handle }: { ctx: ViewProps; handle: string }) {
  return (
    <div>
      <h3>Elimini pe «{handle}»?</h3>
      <p style={{ fontSize: 13.5, color: "var(--dim)" }}>Rezervările lui vor fi eliberate, iar mesajele vechi rămân în istoric.</p>
      <div className="row">
        <button className="btn bad" onClick={async () => {
          ctx.closeDialog();
          try {
            const res = await ctx.api.removeParticipant(ctx.sid, handle);
            const open = res.openTasks.length ? ` · sarcini deschise: ${res.openTasks.join(", ")}` : "";
            ctx.toast(`«${handle}» eliminat (rezervări eliberate: ${res.released}${open}).`);
            ctx.refresh();
          } catch (e) { ctx.toast((e as Error).message); }
        }}>🗑 Elimină definitiv</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

export function StopPortalDialog({ ctx, onStopped }: { ctx: ViewProps; onStopped: () => void }) {
  return (
    <div>
      <h3>⏻ Oprești portalul?</h3>
      <p style={{ fontSize: 13.5, color: "var(--dim)" }}>Serverul local (nucleul) se oprește; aplicația rămâne deschisă, dar fără date vii până la repornire cu <code className="cmd">./canal start</code>.</p>
      <div className="row">
        <button className="btn bad" onClick={async () => {
          ctx.closeDialog();
          try { await ctx.api.stopPortal(); } catch { /* serverul s-a oprit */ }
          onStopped();
        }}>⏻ Oprește portalul</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}

/* ── ACP: invitare agent cu model + rol + mod + tip + încredere + buget ── */
export function InviteAgentDialog({ ctx, preset0 }: { ctx: ViewProps; preset0?: Preset }) {
  const apps = ctx.snap.apps;
  const [preset, setPreset] = React.useState<Preset>(preset0 || apps.find((a) => a.installed)?.preset || "claude");
  const app = apps.find((a) => a.preset === preset);
  const [model, setModel] = React.useState("");
  const [handle, setHandle] = React.useState("");
  const [role, setRole] = React.useState(ctx.snap.roles[0]?.id || "");
  const [mode, setMode] = React.useState(ctx.snap.session.mode || ctx.snap.modes[0] || "");
  const [inviteType, setInviteType] = React.useState(ctx.snap.inviteTypes[0] || "");
  const [trust, setTrust] = React.useState(ctx.snap.trustLevels[0] || "");
  const [budget, setBudget] = React.useState("");
  const [task, setTask] = React.useState("");
  const [permMode, setPermMode] = React.useState<PermissionMode>("intreaba");
  React.useEffect(() => {
    setModel(app?.models.find((m) => m.current)?.id || app?.models[0]?.id || "");
    setHandle((h) => h || `${preset}-${role || "agent"}`.replace(/[^a-z0-9-]/gi, "-").toLowerCase());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);
  const lbl = { fontSize: 13.5, color: "var(--dim)", minWidth: 110 } as React.CSSProperties;
  return (
    <div>
      <h3>🤖 Invită agent ACP</h3>
      <div className="row"><label style={lbl}>Aplicație:</label>
        <select value={preset} onChange={(e) => setPreset(e.target.value as Preset)} style={{ flex: 1 }}>
          {apps.map((a) => <option key={a.preset} value={a.preset}>{a.name}{a.installed ? "" : " (neinstalat)"}</option>)}
        </select></div>
      <div className="row"><label style={lbl}>Model:</label>
        {app?.probed && app.models.length ? (
          <select value={model} onChange={(e) => setModel(e.target.value)} style={{ flex: 1 }}>
            {app.models.map((m) => <option key={m.id} value={m.id}>{m.label}{m.context ? ` · ${m.context}` : ""}{m.current ? " (curent)" : ""}</option>)}
          </select>
        ) : <span style={{ fontSize: 13, color: "var(--dim)" }}>modele necunoscute până la sondare/pornire — se folosește modelul implicit al uneltei</span>}
      </div>
      <div className="row"><label style={lbl}>Handle:</label>
        <input value={handle} onChange={(e) => setHandle(e.target.value)} style={{ flex: 1 }} /></div>
      <div className="row"><label style={lbl}>Rol:</label>
        <select value={role} onChange={(e) => setRole(e.target.value)} style={{ flex: 1 }}>
          {ctx.snap.roles.map((r) => <option key={r.id} value={r.id}>{r.id}{r.group ? ` · ${r.group}` : ""}</option>)}
        </select></div>
      <div className="row"><label style={lbl}>Mod de lucru:</label>
        <select value={mode} onChange={(e) => setMode(e.target.value)} style={{ flex: 1 }}>
          {ctx.snap.modes.map((m) => <option key={m} value={m}>{m}</option>)}
        </select></div>
      <div className="row"><label style={lbl}>Tip invitație:</label>
        <select value={inviteType} onChange={(e) => setInviteType(e.target.value)} style={{ flex: 1 }}>
          {ctx.snap.inviteTypes.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <label style={{ fontSize: 13.5, color: "var(--dim)" }}>Încredere:</label>
        <select value={trust} onChange={(e) => setTrust(e.target.value)}>
          {ctx.snap.trustLevels.map((t) => <option key={t} value={t}>{t}</option>)}
        </select></div>
      <div className="row"><label style={lbl}>Permisiuni ACP:</label>
        <select value={permMode} onChange={(e) => setPermMode(e.target.value as PermissionMode)} style={{ flex: 1 }}>
          {PERMISSION_MODES.map((p) => <option key={p.id} value={p.id}>{p.label} — {p.hint}</option>)}
        </select></div>
      <div className="row"><label style={lbl}>Buget (tokeni):</label>
        <input type="number" min={0} placeholder="ex. 50000 (gol = fără buget)" value={budget}
          onChange={(e) => setBudget(e.target.value)} style={{ flex: 1 }} /></div>
      <div className="row"><textarea rows={3} placeholder="Sarcina inițială (invitația tipizată e primul prompt)…"
        style={{ width: "100%" }} value={task} onChange={(e) => setTask(e.target.value)} /></div>
      <div className="row">
        <button className="btn pri" disabled={!app?.installed}
          title={app?.installed ? "" : "Binarul nu e în PATH"}
          onClick={() => ctx.act(async () => {
            await ctx.api.inviteAgent(ctx.sid, {
              preset, model, handle: handle.trim(), role, mode, inviteType, trust,
              budgetTokens: budget ? +budget : undefined, task, permissionMode: permMode,
            });
            ctx.closeDialog(); ctx.goTab("agenti");
          }, `Agentul «${handle.trim()}» pornește…`)}>🤖 Invită și pornește</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
        {!app?.installed && <span className="vb bad">binar lipsă din PATH</span>}
      </div>
    </div>
  );
}

export function TransferDialog({ ctx, from }: { ctx: ViewProps; from: string }) {
  const [to, setTo] = React.useState("");
  const [preset, setPreset] = React.useState("");
  const [task, setTask] = React.useState("");
  return (
    <div>
      <h3>⇄ Transferă contextul de la «{from}»</h3>
      <p style={{ fontSize: 13.5, color: "var(--dim)", marginTop: 0 }}>
        Se predă starea canalului (scop, mod, tablou, rezervări, ultimele mesaje și tool calls, consum), nu transcriptul brut.
        Dacă ținta rulează, primește contextul ca prompt; altfel e invitată ca agent nou.</p>
      <div className="row"><label style={{ fontSize: 13.5, color: "var(--dim)", minWidth: 90 }}>Către handle:</label>
        <input value={to} onChange={(e) => setTo(e.target.value)} style={{ flex: 1 }} autoFocus placeholder="ex. opencode-rev" /></div>
      <div className="row"><label style={{ fontSize: 13.5, color: "var(--dim)", minWidth: 90 }}>Presetare:</label>
        <select value={preset} onChange={(e) => setPreset(e.target.value)} style={{ flex: 1 }}>
          <option value="">(aceeași / implicită)</option>
          {ctx.snap.apps.map((a) => <option key={a.preset} value={a.preset}>{a.name}</option>)}
        </select></div>
      <div className="row"><textarea rows={2} placeholder="Sarcina de continuare (opțional)…" style={{ width: "100%" }}
        value={task} onChange={(e) => setTask(e.target.value)} /></div>
      <div className="row">
        <button className="btn pri" onClick={() => ctx.act(async () => {
          await ctx.api.transferAgent(ctx.sid, from, to.trim(), preset || undefined, task || undefined);
          ctx.closeDialog();
        }, `Context transferat către «${to.trim()}».`)}>⇄ Transferă</button>
        <button className="btn" onClick={ctx.closeDialog}>Anulează</button>
      </div>
    </div>
  );
}
