import { NucleuIndisponibil } from "../api/http";
import { useOcupat } from "../lib/ciorne";
import React from "react";
import type { ViewProps } from "./context";
import type { PlanDetail, PermissionMode, Preset, Proiect, Trezire } from "../api/types";
import { PERMISSION_MODES, SESSION_PHASES } from "../api/types";
import { Md } from "./ui";

/* Dialogurile interfeței web, reproduse ca componente (aceleași câmpuri și texte),
   plus dialogurile ACP (invitare agent cu model/rol/mod, transfer, delegare).
   Înfățișarea e modelul ZCode din prototip: h3 + .ddesc + .dbody cu .frow2
   (label CAPS 11px + control 32px) + .dfoot cu Anulează (ghost) și OK (pri /
   danger-solid pentru distructive). Comportamentele și validările NU se schimbă. */

/* eticheta de checkbox NU trebuie să fie CAPS 11px — la fel ca în prototip */
const chkLbl: React.CSSProperties = {
  textTransform: "none", letterSpacing: 0, fontSize: 13, color: "var(--txt)",
  fontWeight: 400, display: "flex", gap: 7, alignItems: "center", cursor: "pointer",
};

/* valori-sentinelă pentru alegerea proiectului la sesiunea nouă / atribuire */
const PROIECT_NOU = "__nou__";
const FARA_PROIECT = "__fara__";

export function NewSessionDialog({ ctx, onCreated, initial }: {
  /** invita=true → apelantul deschide invitația DUPĂ ce sesiunea nouă e activă (sid-ul ei). */
  ctx: ViewProps; onCreated: (id: string, invita?: boolean) => void;
  initial?: { name: string; pb: string; proj: string; goal: string; alegere?: string; numeProiect?: string };
}) {
  const [creez, odata] = useOcupat();
  const pbs = ctx.snap.settings?.playbooks || {};
  const [pas, setPas] = React.useState(1);
  const [name, setName] = React.useState(initial?.name || "");
  const [pb, setPb] = React.useState(initial?.pb || "implementare");
  const [proj, setProj] = React.useState(initial?.proj ?? ctx.snap.session.projectDir ?? "");
  const [goal, setGoal] = React.useState(initial?.goal || "");
  const [invita, setInvita] = React.useState(true);
  /* proiectul e obiect, nu câmp liber (owner #345): ales din lista înregistrată,
     creat acolo (folder + nume) sau lăsat „fără proiect” (apare marcat în listă). */
  const [proiecte, setProiecte] = React.useState<Proiect[] | null>(null);
  const [alegere, setAlegere] = React.useState<string>(
    initial?.alegere || (initial?.proj !== undefined ? PROIECT_NOU : (ctx.snap.session.projectDir || FARA_PROIECT)));
  const [numeProiect, setNumeProiect] = React.useState(initial?.numeProiect || "");
  React.useEffect(() => { ctx.api.proiecte().then(setProiecte).catch(() => setProiecte([])); }, [ctx.api]);
  const scopOk = goal.trim().length > 0;
  const pasLabels = ["1 · Proiectul", "2 · Scopul", "3 · Agenții"];
  /* folderul curent al sesiunii poate lipsi din lista înregistrată — îl arăt oricum, derivat */
  const alegereDerivata = alegere !== PROIECT_NOU && alegere !== FARA_PROIECT
    && !(proiecte || []).some((p) => p.dir === alegere);
  return (
    <div>
      <h3>Sesiune nouă — pornire în 3 pași</h3>
      <p className="ddesc">Proiectul în care lucrezi (sesiunile se grupează per proiect), scopul în câteva cuvinte, apoi inviți agenții imediat după crearea canalului.</p>
      <div className="phase-steps" style={{ marginTop: 4 }}>
        {pasLabels.map((lbl, i) => (
          <React.Fragment key={lbl}>
            {i > 0 && <span className="phase-arr">→</span>}
            <button className={`phase-node${pas === i + 1 ? " on" : ""}`} onClick={() => setPas(i + 1)}>
              <b>{lbl}</b>
            </button>
          </React.Fragment>
        ))}
      </div>
      <div className="dbody" style={{ marginTop: 8 }}>
        {pas === 1 && (
          <>
            <div className="frow2">
              <label>În ce proiect</label>
              <div style={{ display: "flex", gap: 8 }}>
                <select value={alegere} style={{ flex: 1, minWidth: 0 }} onChange={(e) => {
                  const v = e.target.value;
                  setAlegere(v);
                  if (v === FARA_PROIECT) setProj("");
                  else if (v !== PROIECT_NOU) setProj(v);
                  else setProj("");
                }}>
                  {proiecte === null && <option value={FARA_PROIECT}>se încarcă…</option>}
                  {(proiecte || []).map((p) => (
                    <option key={p.dir} value={p.dir}>
                      {p.nume || p.dir.split("/").filter(Boolean).pop()} — {p.dir}{p.inregistrat ? "" : " (din sesiuni)"}
                    </option>
                  ))}
                  {alegereDerivata && <option value={alegere}>{alegere.split("/").filter(Boolean).pop()} — {alegere} (din sesiuni)</option>}
                  <option value={PROIECT_NOU}>+ Proiect nou…</option>
                  <option value={FARA_PROIECT}>Fără proiect — îl atribui mai târziu</option>
                </select>
              </div>
            </div>
            {alegere === PROIECT_NOU && (
              <>
                <div className="frow2">
                  <label>Folderul proiectului nou</label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input value={proj} onChange={(e) => setProj(e.target.value)}
                      placeholder="cale existentă (validată de nucleu)" style={{ flex: 1, minWidth: 0 }} />
                    <button className="btn" onClick={() => ctx.openDialog(
                      <FolderPicker ctx={ctx} start={proj || ctx.snap.session.projectDir}
                        onSelect={(p) => ctx.openDialog(
                          <NewSessionDialog ctx={ctx} onCreated={onCreated}
                            initial={{ name, pb, proj: p, goal, alegere: PROIECT_NOU, numeProiect }} />)} />)}>📁 Răsfoiește</button>
                  </div>
                </div>
                <div className="frow2">
                  <label>Numele proiectului (opțional)</label>
                  <input value={numeProiect} onChange={(e) => setNumeProiect(e.target.value)}
                    placeholder="ex. Canal Agenti" />
                </div>
              </>
            )}
            <div className="frow2">
              <label>Playbook</label>
              <select value={pb} onChange={(e) => setPb(e.target.value)}>
                {Object.entries(pbs).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
              <span style={{ fontSize: 12.5, color: "var(--dim2)" }}>{pbs[pb]?.desc || ""}</span>
            </div>
          </>
        )}
        {pas === 2 && (
          <div className="frow2">
            <label>Scop — obligatoriu</label>
            <textarea rows={4} placeholder="Ce trebuie rezolvat? (câteva cuvinte suficiente)"
              value={goal} onChange={(e) => setGoal(e.target.value)} />
            {!scopOk && <span style={{ fontSize: 12.5, color: "var(--warn)" }}>
              Fără scop, sesiunea nu poate fi creată — e busola echipei.</span>}
          </div>
        )}
        {pas === 3 && (
          <>
            <div className="frow2">
              <label>Nume sesiune</label>
              <input placeholder="Nume sesiune (opțional — îl deducem din scop)" value={name}
                onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="frow2">
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input type="checkbox" checked={invita} onChange={(e) => setInvita(e.target.checked)} />
                Deschide invitația de agenți imediat după creare</label>
              <span style={{ fontSize: 12.5, color: "var(--dim2)" }}>
                Alegi aplicația, modelul, trezirea (principal/verificator) și permisiunile acolo.</span>
            </div>
          </>
        )}
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        {pas > 1 && <button className="btn" onClick={() => setPas(pas - 1)}>← Înapoi</button>}
        {pas < 3 && <button className="btn pri" disabled={pas === 2 && !scopOk}
          onClick={() => setPas(pas + 1)}>Continuă →</button>}
        {pas === 3 && <button className="btn pri" disabled={!scopOk || creez} onClick={() => odata(async () => {
          try {
            if (alegere === PROIECT_NOU) {
              if (!proj.trim()) { ctx.toast("Proiectul nou are nevoie de un folder existent."); return; }
              await ctx.api.proiectAdauga(proj.trim(), numeProiect.trim());
            }
            const dir = alegere === FARA_PROIECT ? "" : proj.trim();
            const id = await ctx.api.createSession(name, goal, dir, pb);
            ctx.closeDialog(); onCreated(id, invita);
          } catch (e) { ctx.toast((e as Error).message); }
        })}>Creează sesiunea</button>}
      </div>
    </div>
  );
}

/* Owner #345: gestionarea proiectelor trăiește lângă sesiuni (meniul de sesiuni),
   nu ascunsă în Setări. Înregistrare = folder existent + nume opțional; scoaterea
   doar pentru proiecte fără sesiuni (regula nucleului). */
export function ProiecteManageDialog({ ctx }: { ctx: ViewProps }) {
  const [proiecte, setProiecte] = React.useState<Proiect[] | null>(null);
  const [nou, setNou] = React.useState({ dir: "", nume: "" });
  const [confirma, setConfirma] = React.useState<string | null>(null);
  const [eroare, setEroare] = React.useState("");
  const reincarca = React.useCallback(() => {
    ctx.api.proiecte().then(setProiecte).catch(() => setProiecte([]));
  }, [ctx.api]);
  React.useEffect(() => { reincarca(); }, [reincarca]);
  const adauga = async () => {
    if (!nou.dir.trim()) { setEroare("Scrie folderul proiectului (cale existentă)."); return; }
    try {
      await ctx.api.proiectAdauga(nou.dir.trim(), nou.nume.trim());
      setNou({ dir: "", nume: "" }); setEroare(""); reincarca();
      ctx.toast("Proiect înregistrat.");
    } catch (e) { setEroare((e as Error).message); }
  };
  const sterge = async (dir: string) => {
    if (confirma !== dir) { setConfirma(dir); return; }
    try { await ctx.api.proiectSterge(dir); setConfirma(null); reincarca(); }
    catch (e) { ctx.toast((e as Error).message); }
  };
  return (
    <div>
      <h3>Proiecte</h3>
      <p className="ddesc">Un proiect = un folder + sesiunile lui. Sesiunile apar grupate per proiect în lista de sesiuni; cele fără proiect sunt marcate acolo pentru atribuire.</p>
      <div className="dbody">
        {(proiecte || []).map((p) => (
          <div key={p.dir} className="item">
            <div className="itmain">
              <div className="ithead">
                <b>{p.nume}</b>
                {p.inregistrat && <span className="vb ok">înregistrat</span>}
                {!p.inregistrat && <span className="vb" style={{ color: "var(--dim)" }}>din sesiuni</span>}
                <code className="cmd" style={{ fontSize: 12 }}>{p.dir}</code>
              </div>
              <div className="ittxt" style={{ color: "var(--dim)", fontSize: 12.5 }}>
                {p.sesiuni.length} sesiuni ({p.sesiuni.filter((x) => !x.closed_at).length} deschise) ·
                {" "}{p.arhive} arhive · {p.memorii} memorii
              </div>
            </div>
            {p.inregistrat && !p.sesiuni.length && (
              <button className="btn bad" onClick={() => sterge(p.dir)}>
                {confirma === p.dir ? "Sigur?" : "🗑 Deînregistrează"}</button>
            )}
            {p.inregistrat && p.sesiuni.length > 0 && (
              <span className="vb" style={{ color: "var(--dim)" }}>are sesiuni — nu se poate deînregistra</span>
            )}
          </div>
        ))}
        {!proiecte?.length && <div style={{ color: "var(--dim)", fontSize: 13.5 }}>
          Niciun proiect înregistrat. Sesiunile fără folder apar la „fără proiect”.</div>}
        <div className="frow2" style={{ marginTop: 8 }}>
          <label>Înregistrează un proiect</label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <input className="inp" placeholder="folderul proiectului (cale existentă)" value={nou.dir}
              style={{ flex: 2, minWidth: 200, fontSize: 12.5 }}
              onChange={(e) => setNou({ ...nou, dir: e.target.value })} />
            <input className="inp" placeholder="nume (opțional)" value={nou.nume}
              style={{ flex: 1, minWidth: 120, fontSize: 12.5 }}
              onChange={(e) => setNou({ ...nou, nume: e.target.value })} />
            <button className="btn pri" onClick={() => void adauga()}>+ Înregistrează</button>
          </div>
          {eroare && <div style={{ color: "var(--bad)", fontSize: 12.5, marginTop: 4 }}>{eroare}</div>}
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Închide</button>
      </div>
    </div>
  );
}

/* Sesiune fără proiect: apare în listă marcată și aici îi atribui unul —
   existent sau nou (folder + nume), scris direct în sesiune. */
export function AtribuieProiectDialog({ ctx, sid, nume, onDone }: {
  ctx: ViewProps; sid: string; nume?: string; onDone?: () => void;
}) {
  const [proiecte, setProiecte] = React.useState<Proiect[] | null>(null);
  const [alegere, setAlegere] = React.useState<string>(PROIECT_NOU);
  const [dirNou, setDirNou] = React.useState("");
  const [numeNou, setNumeNou] = React.useState("");
  React.useEffect(() => {
    ctx.api.proiecte().then((ps) => {
      setProiecte(ps);
      if (ps.length) setAlegere(ps[0].dir);
    }).catch(() => setProiecte([]));
  }, [ctx.api]);
  const atribuie = async () => {
    const dir = alegere === PROIECT_NOU ? dirNou.trim() : alegere;
    if (!dir) { ctx.toast("Alege un proiect sau scrie folderul unuia nou."); return; }
    try {
      if (alegere === PROIECT_NOU) await ctx.api.proiectAdauga(dir, numeNou.trim());
      await ctx.api.updateSession(sid, { projectDir: dir });
      ctx.closeDialog();
      ctx.toast("Sesiunea are acum proiect.");
      onDone?.();
    } catch (e) { ctx.toast((e as Error).message); }
  };
  return (
    <div>
      <h3>Atribuie sesiunea la un proiect</h3>
      <p className="ddesc">{nume ? <><b>{nume}</b> </> : null}nu are proiect. Alege unul existent sau înregistrează unul nou (folderul trebuie să existe).</p>
      <div className="dbody">
        <div className="frow2">
          <label>Proiect</label>
          <select value={alegere} onChange={(e) => setAlegere(e.target.value)}>
            {(proiecte || []).map((p) => (
              <option key={p.dir} value={p.dir}>{p.nume || p.dir.split("/").filter(Boolean).pop()} — {p.dir}</option>
            ))}
            <option value={PROIECT_NOU}>+ Proiect nou…</option>
          </select>
        </div>
        {alegere === PROIECT_NOU && (
          <>
            <div className="frow2">
              <label>Folderul proiectului nou</label>
              <input value={dirNou} onChange={(e) => setDirNou(e.target.value)}
                placeholder="cale existentă (validată de nucleu)" />
            </div>
            <div className="frow2">
              <label>Numele proiectului (opțional)</label>
              <input value={numeNou} onChange={(e) => setNumeNou(e.target.value)} placeholder="ex. Canal Agenti" />
            </div>
          </>
        )}
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" onClick={() => void atribuie()}>Atribuie</button>
      </div>
    </div>
  );
}

export function DeleteSessionDialog({ ctx, sid, name, onDeleted }: {
  ctx: ViewProps; sid: string; name: string; onDeleted: () => void;
}) {
  const [refuz, setRefuz] = React.useState("");
  const sterge = async (forteaza: boolean) => {
    try { await ctx.api.deleteSession(sid, forteaza); }
    catch (e) { setRefuz((e as Error).message); return; }
    await ctx.act(async () => { ctx.closeDialog(); onDeleted(); }, "Sesiunea a fost ștearsă.");
  };
  return (
    <div>
      <h3>Șterge definitiv sesiunea</h3>
      <p className="ddesc">Sesiunea <b>{name || sid}</b> (<code className="cmd">{sid}</code>) va fi ștearsă definitiv,
        împreună cu mesajele, tabloul, planurile și rezervările ei.
        <b style={{ color: "var(--ok)" }}> Rămân în arhivă:</b> documentele, memoriile de proiect și un rezumat al sesiunii.
        {" "}Agenții ACP ai sesiunii se opresc.</p>
      {refuz && <p className="ddesc" style={{ color: "var(--bad)" }}>{refuz}</p>}
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        {refuz && <button className="btn bad" onClick={() => void sterge(true)}>Forțează oprirea și șterge</button>}
        <button className="btn danger-solid" onClick={() => void sterge(false)}>🗑 Șterge definitiv</button>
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
      <div className="dbody">
        <div className="frow2">
          <label>Fază</label>
          <select value={phase} onChange={(e) => setPhase(e.target.value)}>
            {SESSION_PHASES.map((ph) => <option key={ph} value={ph}>{ph}</option>)}
          </select>
        </div>
        <div className="frow2">
          <label>Scopul sesiunii</label>
          <textarea rows={4} value={goal} onChange={(e) => setGoal(e.target.value)} autoFocus />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" onClick={() => ctx.act(async () => {
          await ctx.api.updateSession(ctx.sid, { goal, phase }); ctx.closeDialog();
        }, "Actualizat.")}>Salvează scopul</button>
      </div>
    </div>
  );
}

export function FreezeDialog({ ctx }: { ctx: ViewProps }) {
  const [reason, setReason] = React.useState("Verificare owner în curs");
  if (ctx.snap.freeze) {
    return (
      <div>
        <h3>▶ Deblochează build-urile</h3>
        <p className="ddesc">Înghețare activă: „{ctx.snap.freeze}”.</p>
        <div className="dfoot">
          <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
          <button className="btn ok" onClick={() => ctx.act(async () => { await ctx.api.setFreeze(null); ctx.closeDialog(); }, "Build-urile au fost deblocate.")}>Deblochează</button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <h3>⏸ Îngheață build-urile</h3>
      <div className="dbody">
        <div className="frow2">
          <label>Motiv</label>
          <input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn bad" onClick={() => ctx.act(async () => {
          await ctx.api.setFreeze(reason || "Înghețat de owner"); ctx.closeDialog();
        }, "Build-urile au fost înghețate.")}>Îngheață</button>
      </div>
    </div>
  );
}

export function InviteTextDialog({ ctx, embedded = false }: { ctx: ViewProps; embedded?: boolean }) {
  const presets = ctx.snap.settings?.rolePresets || {};
  const others = ctx.snap.participants.filter((p) => p.kind !== "owner");
  const [handle, setHandle] = React.useState("");
  const [role, setRole] = React.useState("");
  const [takeFrom, setTakeFrom] = React.useState("");
  const [withState, setWithState] = React.useState(true);
  const [completa, setCompleta] = React.useState(false);
  const [text, setText] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  const [eroareText, setEroareText] = React.useState("");
  React.useEffect(() => {
    let live = true;
    ctx.api.invitationText(ctx.sid, handle, role, withState, takeFrom, completa)
      .then((t) => { if (live) { setText(t); setEroareText(""); } })
      .catch((e) => { if (live) { setText(""); setEroareText("Textul invitației nu s-a putut genera: " + (e as Error).message); } });
    return () => { live = false; };
  }, [ctx.api, ctx.sid, handle, role, withState, takeFrom, completa]);
  return (
    <div>
      {!embedded && <h3>Invitație pentru un agent extern</h3>}
      <p className="ddesc">Copierea nu creează participanți fantomă — agentul intră singur cu <code className="cmd">canal intra</code> și primește automat starea curentă.</p>
      <div className="dbody">
        <div className="frow2">
          <label>Handle nou</label>
          <input placeholder="handle nou (ex. claude-free)" value={handle} onChange={(e) => setHandle(e.target.value)} />
        </div>
        <div className="frow2">
          <label>Rol</label>
          <select value="" onChange={(e) => { if (e.target.value) setRole(e.target.value); }}>
            <option value="">Rol personalizat…</option>
            {Object.entries(presets).map(([k, v]) => <option key={k} value={v}>{k}</option>)}
          </select>
          <input placeholder="rol (opțional)" value={role} onChange={(e) => setRole(e.target.value)} />
        </div>
        <div className="frow2">
          <label>Preia de la alt agent</label>
          <select value={takeFrom} onChange={(e) => setTakeFrom(e.target.value)}
            title="Include sarcinile și cache-ul cald de la un agent care a rămas fără cotă">
            <option value="">Nu preia de la alt agent</option>
            {others.map((p) => <option key={p.handle} value={p.handle}>Preia de la: {p.handle}</option>)}
          </select>
          <label style={chkLbl}>
            <input type="checkbox" checked={withState} onChange={(e) => setWithState(e.target.checked)} />
            Include statusul actual &amp; contextul</label>
          <label style={chkLbl} title="Toate comenzile și regulile sesiunii (lungă)">
            <input type="checkbox" checked={completa} onChange={(e) => setCompleta(e.target.checked)} />
            invitație completă</label>
        </div>
        <div className="frow2">
          <label>Textul de invitație</label>
          <textarea rows={16} readOnly style={{ fontFamily: "var(--mono)", fontSize: 12.5, lineHeight: 1.45 }} value={text} />
          {eroareText && <div className="ddesc" role="alert" style={{ color: "var(--bad)" }}>{eroareText}</div>}
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Închide</button>
        <button className="btn pri" onClick={async () => {
          try { await navigator.clipboard.writeText(text); setCopied(true); } catch { ctx.toast("Nu pot copia automat."); }
        }}>{copied ? "Copiat ✓" : "Copiază"}</button>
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
      <div className="dbody">
        <div className="frow2">
          <label>Calea curentă</label>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button className="btn" onClick={() => listing && load(listing.parent)}>⬆ Sus</button>
            <code className="cmd" style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{listing?.path || "…"}</code>
          </div>
        </div>
        <div style={{ maxHeight: 280, overflowY: "auto", border: "1px solid var(--line)", borderRadius: 8, padding: 6, display: "grid", gap: 4 }}>
          {listing?.dirs.map((d) => (
            <button key={d.path} className="cmdk-item"
              style={{ display: "flex", gap: 8, alignItems: "center", padding: "7px 10px", borderRadius: 8, textAlign: "left", fontSize: 13.5 }}
              onClick={() => load(d.path)}>
              <span>📁 {d.name}</span>{d.isGit && <span className="vb ok" style={{ marginLeft: "auto" }}>git</span>}
            </button>
          )) || <div className="empty" style={{ padding: 12 }}>Se încarcă…</div>}
          {listing && !listing.dirs.length && <div className="empty" style={{ padding: 12 }}>Niciun subdirector.</div>}
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" onClick={() => { if (listing) { ctx.closeDialog(); onSelect(listing.path); } }}>✓ Selectează acest folder</button>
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
      <div className="dbody">
        <div className="frow2">
          <label>Tip</label>
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="decizie">📌 Decizie</option><option value="capcana">⚠ Capcană</option>
            <option value="minoritate">🗣 Raport minoritar</option><option value="preferinta">★ Preferință</option>
          </select>
        </div>
        <div className="frow2">
          <label>Titlu scurt</label>
          <input placeholder="Titlu scurt" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </div>
        <div className="frow2">
          <label>Descriere</label>
          <textarea rows={4} placeholder="Descriere concisă (vizibilă în toate sesiunile viitoare)…"
            value={text} onChange={(e) => setText(e.target.value)} />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" onClick={() => ctx.act(async () => {
          await ctx.api.addMemory(ctx.sid, kind, title, text); ctx.closeDialog();
        }, "Salvat în Memoria de proiect.")}>Salvează</button>
      </div>
    </div>
  );
}

export function NewTaskDialog({ ctx, presetId = "", presetTitle = "", presetText = "" }: {
  ctx: ViewProps; presetId?: string; presetTitle?: string; presetText?: string;
}) {
  const [id, setId] = React.useState(presetId);
  const [title, setTitle] = React.useState(presetTitle);
  const [lane, setLane] = React.useState(ctx.snap.participants[0]?.handle || "owner");
  const [text, setText] = React.useState(presetText);
  const [deps, setDeps] = React.useState("");
  return (
    <div>
      <h3>Sarcină nouă</h3>
      <div className="dbody">
        <div className="frow2">
          <label>ID</label>
          <input placeholder="ID (ex. F3-export)" value={id} onChange={(e) => setId(e.target.value)} autoFocus />
        </div>
        <div className="frow2">
          <label>Titlu</label>
          <input placeholder="Titlu scurt" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="frow2">
          <label>Responsabil</label>
          <select value={lane} onChange={(e) => setLane(e.target.value)}>
            {ctx.snap.participants.map((p) => <option key={p.handle} value={p.handle}>{p.handle}</option>)}
          </select>
        </div>
        <div className="frow2">
          <label>Depinde de</label>
          <input placeholder="Depinde de (ID-uri separate prin virgulă)" value={deps} onChange={(e) => setDeps(e.target.value)} />
        </div>
        <div className="frow2">
          <label>Detalii (opțional)</label>
          <textarea rows={2} placeholder="Detalii (opțional)" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" onClick={() => ctx.act(async () => {
          await ctx.api.addTask(ctx.sid, id.trim(), title.trim(), lane, text.trim(),
            deps.split(",").map((s) => s.trim()).filter(Boolean));
          ctx.closeDialog();
        }, "Sarcină adăugată.")}>Adaugă sarcina</button>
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
      <div className="dbody">
        <div className="frow2">
          <label>Nume fișier</label>
          <div style={{ display: "flex", gap: 8 }}>
            <input placeholder="nume-fisier.md" style={{ flex: 1, minWidth: 0 }} value={name} onChange={(e) => setName(e.target.value)} />
            <input type="file" accept=".md,.txt,.json,.csv,.log,.diff,.patch" onChange={async (e) => {
              const f = e.target.files?.[0]; if (!f) return;
              if (!name) setName(f.name);
              setText(await f.text());
            }} />
          </div>
        </div>
        <div className="frow2">
          <label>Conținut</label>
          <textarea rows={10} placeholder="Conținut Markdown / text…"
            style={{ fontFamily: "var(--mono)", fontSize: 13.5, lineHeight: 1.5 }}
            value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="frow2">
          <label style={chkLbl}>
            <input type="checkbox" checked={announce} onChange={(e) => setAnnounce(e.target.checked)} /> Anunță și în chat</label>
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" onClick={() => ctx.act(async () => {
          const saved = await ctx.api.saveDoc(ctx.sid, name.trim(), text, announce, from);
          ctx.closeDialog(); ctx.openDoc(saved);
        }, "Document salvat: " + name.trim())}>Salvează document</button>
      </div>
    </div>
  );
}

export function SkillDialog({ ctx, skillId, edit, previewText }: {
  ctx: ViewProps; skillId: string; edit?: boolean; previewText?: string;
}) {
  const sk = ctx.snap.settings?.skills.find((x) => x.id === skillId);
  const [text, setText] = React.useState(previewText ?? sk?.content ?? "");
  if (!sk) return <div><h3>Skill negăsit.</h3><div className="dfoot"><button className="btn ghost" onClick={ctx.closeDialog}>Închide</button></div></div>;
  if (edit) {
    return (
      <div>
        <h3>✏ Editare skill: <code className="cmd">{sk.path}</code></h3>
        <div className="dbody">
          <div className="frow2">
            <label>Conținut</label>
            <textarea rows={16} style={{ fontFamily: "var(--mono)", fontSize: 13, lineHeight: 1.5 }}
              value={text} onChange={(e) => setText(e.target.value)} />
          </div>
        </div>
        <div className="dfoot">
          <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
          <button className="btn" onClick={() => ctx.openDialog(
            <SkillDialog ctx={ctx} skillId={skillId} previewText={text} />, true)}>📖 Previzualizează</button>
          <button className="btn pri" onClick={() => ctx.act(async () => {
            await ctx.api.saveSkill(ctx.sid, sk.id, text); ctx.closeDialog(); ctx.refresh();
          }, "Skill salvat: " + sk.id)}>💾 Salvează skill</button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
        <h3 style={{ margin: 0 }}>🧩 {sk.name} <code className="cmd">{sk.path}</code></h3>
        <div style={{ display: "flex", gap: 6 }}>
          <button className="btn" onClick={() => ctx.openDialog(<SkillDialog ctx={ctx} skillId={skillId} edit />, true)}>✏ Editează</button>
          <button className="btn ghost" onClick={ctx.closeDialog}>✕</button>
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
        // Lot 3: comentariul pe document se salvează local și pleacă doar odată,
        // cu „📨 Cere review” — nu mai postează fiecare observație în canal (#48).
        await ctx.api.addDocComment(ctx.sid, docName,
          { anchor, title: sectionTitle, quote, text: text.trim() }, from);
        ctx.closeDialog(); onDone();
        ctx.toast("Comentariu salvat pe document. Când termini, apasă „📨 Cere review”.");
      }
    });
  };
  return (
    <div>
      <h3>{isPlan ? "💬 Comentează selecția din plan" : "💬 Comentează selecția din document"}</h3>
      <p className="ddesc">
        {isPlan ? "Plan" : "Document"}: <code className="cmd">{docName}</code> · Secțiune: <b>{sectionTitle}</b></p>
      <div className="plan-quote" style={{ fontSize: 13.5, marginBottom: 10 }}>„{quote}”</div>
      <div className="dbody">
        <div className="frow2">
          <label>Observația ta</label>
          <textarea rows={3} placeholder="Scrie observația ta pentru acest pasaj… (Ctrl+Enter trimite)"
            value={text} autoFocus
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); save(); } }} />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" onClick={save}>💾 Salvează comentariul</button>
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
      <div className="dbody">
        <div className="frow2">
          <label>Notă explicativă</label>
          <textarea rows={3} placeholder="Notă explicativă (opțional)"
            value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn ok" onClick={() => ctx.act(async () => {
          await ctx.api.resolvePlanComment(ctx.sid, commentId, note); ctx.closeDialog(); onDone();
        }, "Comentariu marcat rezolvat ✓")}>✓ Confirmă rezolvarea</button>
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
      <p className="ddesc">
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
      <div className="dbody">
        <div className="frow2">
          <label>Rezumat</label>
          <textarea rows={3} placeholder="Rezumat / indicație generală (opțional dacă ai deja comentarii)…"
            value={summary} onChange={(e) => setSummary(e.target.value)} />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn warn" onClick={() => ctx.act(async () => {
          await ctx.api.planAction(ctx.sid, docName, "request_changes", summary, { version: plan.version });
          ctx.closeDialog(); onDone();
        }, "Cerere de modificări trimisă în canal.")}>🔄 Trimite cererea ({openCm.length})</button>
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
      <p className="ddesc">
        Plan: <code className="cmd">{docName}</code> <b>v{plan.version}</b> ({plan.title}).
        Va posta decizia în canal și va trece faza sesiunii în <b>{nextPhase}</b>.</p>
      <div className="dbody">
        {pts.length > 0 && (
          <div className="frow2">
            <label style={chkLbl}>
              <input type="checkbox" checked={createTasks} onChange={(e) => setCreateTasks(e.target.checked)} />
              <span>Creează automat <b>{pts.length}</b> sarcini pe Tablou ({pts.slice(0, 5).map((t) => t.task).join(", ")}{pts.length > 5 ? "…" : ""})</span>
            </label>
          </div>
        )}
        <div className="frow2">
          <label>Fază țintă</label>
          <select value={nextPhase} onChange={(e) => setNextPhase(e.target.value)}>
            <option value="implementare">implementare</option><option value="verificare">verificare</option>
          </select>
        </div>
        <div className="frow2">
          <label>Notă finală</label>
          <textarea rows={2} placeholder="Notă finală de aprobare (opțional)…"
            value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" onClick={() => ctx.act(async () => {
          await ctx.api.planAction(ctx.sid, docName, "proceed", note,
            { version: plan.version, createTasks, nextPhase });
          ctx.closeDialog(); onDone?.();
        }, `Proceed aprobat (${docName} v${plan.version}) → ${nextPhase}`)}>🚀 Confirmă Proceed</button>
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
    <div className="dfoot"><button className="btn ghost" onClick={ctx.closeDialog}>Închide</button></div></div>;
  if (!plan) return <div><h3>🚀 Proceed</h3><p style={{ color: "var(--dim)" }}>Se încarcă planul…</p></div>;
  return <ProceedDialog ctx={ctx} docName={docName} plan={plan} />;
}

export function RemoveParticipantDialog({ ctx, handle }: { ctx: ViewProps; handle: string }) {
  // un agent ACP se șterge complet (oprit pe PID, setări și date ACP șterse, scos din sesiune); un participant fără
  // proces (CLI) doar iese din sesiune. Mesajele, tabloul, consumul rămân în ambele cazuri.
  const acp = ctx.snap.agents.some((a) => a.handle === handle);
  const [refuz, setRefuz] = React.useState("");
  const [ocupat, setOcupat] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const elimina = async (forteaza: boolean) => {
    setBusy(true);
    try {
      const res = acp ? await ctx.api.deleteAgent(ctx.sid, handle, forteaza) : await ctx.api.removeParticipant(ctx.sid, handle);
      const open = res.openTasks.length ? ` · sarcini deschise: ${res.openTasks.join(", ")}` : "";
      ctx.closeDialog();
      ctx.toast(`«${handle}» eliminat${acp ? " complet; procesul s-a încheiat" : ""} (rezervări eliberate: ${res.released}${open}).`);
      ctx.refresh();
    } catch (e) { setRefuz((e as Error).message); setOcupat((e as { cod?: string }).cod === "ocupat"); setBusy(false); }
  };
  return (
    <div>
      <h3>Elimini pe «{handle}»?</h3>
      <p className="ddesc">{acp
        ? "Agentul se oprește (verific că procesul a murit), i se șterg setările, sesiunile ACP și datele lui, apoi iese din sesiune. Nu-l mai poți reinvita cu același nume. Mesajele, tabloul și consumul rămân în istoric."
        : "Iese din sesiune: rezervările lui se eliberează, iar mesajele vechi rămân în istoric."}</p>
      {refuz && <p className="ddesc" style={{ color: "var(--bad)" }}>{refuz}</p>}
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        {ocupat && <button className="btn bad" disabled={busy} onClick={() => void elimina(true)}>Forțează</button>}
        <button className="btn bad" disabled={busy} onClick={() => void elimina(false)}>🗑 Elimină definitiv</button>
      </div>
    </div>
  );
}

export function StopPortalDialog({ ctx, onStopped }: { ctx: ViewProps; onStopped: () => void }) {
  const [refuz, setRefuz] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const opreste = async (forteaza: boolean) => {
    setBusy(true);
    try { await ctx.api.stopPortal(forteaza); }
    catch (e) {
      // fetch care cade (TypeError) = serverul a închis deja; un refuz vine ca răspuns cu mesaj
      if (!(e instanceof NucleuIndisponibil || e instanceof TypeError)) { setRefuz((e as Error).message); setBusy(false); return; }
    }
    ctx.closeDialog();
    onStopped();
  };
  return (
    <div>
      <h3>⏻ Oprești portalul?</h3>
      <p className="ddesc">Se opresc agenții ACP din <b>toate sesiunile</b> și serverul local (nucleul). Se închide și aplicația; la următoarea deschidere portalul pornește din nou.</p>
      {refuz && <p className="ddesc" style={{ color: "var(--bad)" }}>{refuz}</p>}
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        {refuz && <button className="btn bad" disabled={busy} onClick={() => void opreste(true)}>Forțează oprirea</button>}
        <button className="btn danger-solid" disabled={busy} onClick={() => void opreste(false)}>⏻ Oprește portalul</button>
      </div>
    </div>
  );
}

/* ── ACP: invitare agent (aplicație, model, handle, rol, folder, acces, sarcină) ── */
/** Handle propus din aplicație + model (ex. «opencode-glm-4-6»): doar litere, cifre și «-», max 40, fără coliziuni. */
export function handleAuto(preset: string, model: string, ocupate: string[]): string {
  const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const p = slug(preset) || "agent";
  // «anthropic/claude-sonnet-4-20250929» -> «claude-sonnet-4»: ultimul segment, fără data de la coadă
  let m = slug((model.split("/").pop() || "").replace(/-?\d{8}$/, ""));
  if (m.startsWith(p + "-")) m = m.slice(p.length + 1);
  if (m === p) m = "";
  const baza = (m ? `${p}-${m}` : p).slice(0, 36).replace(/-+$/, "");
  const luate = new Set(ocupate.map((h) => h.toLowerCase()));
  if (!luate.has(baza)) return baza;
  for (let i = 2; i < 100; i++) if (!luate.has(`${baza}-${i}`)) return `${baza}-${i}`;
  return baza;
}

export function InviteAgentDialog({ ctx, preset0, model0 }: { ctx: ViewProps; preset0?: Preset; model0?: string }) {
  const apps = ctx.snap.apps;
  const [modInvitatie, setModInvitatie] = React.useState<"acp" | "terminal">("acp");
  const [preset, setPreset] = React.useState<Preset>(preset0 || apps.find((a) => a.installed)?.preset || "claude");
  const app = apps.find((a) => a.preset === preset);
  const [model, setModel] = React.useState(
    () => model0 ?? (app?.models.find((m) => m.current)?.id || app?.models[0]?.id || ""),
  );
  const [handle, setHandle] = React.useState("");
  const [handleManual, setHandleManual] = React.useState(false); // odată scris de mână, nu-l mai schimb noi
  const [rolPreset, setRolPreset] = React.useState<import("../api/types").RolPresetKey | "">("");
  const [role, setRole] = React.useState("");
  const [cwd, setCwd] = React.useState(ctx.snap.session.projectDir || "");
  const [task, setTask] = React.useState("");
  const [permMode, setPermMode] = React.useState<PermissionMode>("deplin");
  const [trezire, setTrezire] = React.useState<Trezire>("mereu");
  const [secretar, setSecretar] = React.useState(false);
  const [treceCeilaltiChemat, setTreceCeilaltiChemat] = React.useState(false);
  const [probing, setProbing] = React.useState(false);
  const ROL_CHIPS: { key: import("../api/types").RolPresetKey; label: string; trezire: Trezire; sec?: boolean; role: string }[] = [
    { key: "secretar", label: "Secretar / Dispecer", trezire: "mereu", sec: true,
      role: "Secretar / Dispecer: răspunzi primul, delegi țintit prin @handle, asiguri continuitatea când un agent e liber; nu modifici cod fără cerere." },
    { key: "implementator", label: "Implementator", trezire: "chemat",
      role: "Implementator: lucrezi pe fișiere rezervate, citești harta proiectului, rulezi teste prin poarta serială." },
    { key: "reviewer", label: "Reviewer", trezire: "chemat",
      role: "Reviewer independent: verifici diff-ul, contractele și cazurile limită; nu modifici cod de producție." },
    { key: "cercetator", label: "Cercetător", trezire: "chemat",
      role: "Cercetător / Analist: investighezi codul și actualizezi harta proiectului; nu modifici cod de producție." },
  ];
  const alegeRolPreset = (c: typeof ROL_CHIPS[number]) => {
    setRolPreset(c.key);
    setRole(c.role);
    setTrezire(c.trezire);
    setSecretar(Boolean(c.sec));
    if (c.sec) setTreceCeilaltiChemat(true);
  };
  // modelul local: fără unelte, deci fără «Acces»; trezirea are regula lui
  const local = preset === "ollama";
  React.useEffect(() => {
    // lista modelelor instalate se citește de fiecare dată: se pot adăuga oricând
    if (local && app?.installed) void ctx.api.connectApp("ollama").then(ctx.refresh)
      .catch((e) => ctx.toast("Lista modelelor Ollama nu s-a actualizat: " + (e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);
  const modele = app?.models.map((m) => m.id).join("|");
  const prevPreset = React.useRef<Preset>(preset);
  React.useEffect(() => {
    const presetSchimbat = prevPreset.current !== preset;
    prevPreset.current = preset;
    if (presetSchimbat) {
      setModel(app?.models.find((m) => m.current)?.id || app?.models[0]?.id || "");
    } else if (!model && app?.models.length) {
      setModel(app.models.find((m) => m.current)?.id || app.models[0].id || "");
    }
    // dacă același preset își actualizează lista proaspătă și modelul ales nu mai e permis,
    // îl păstrăm vizibil ca invalid (preflight P4) în loc să-l ascundem tăcut
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, modele]);
  const hasFreshModels = Boolean(app?.probed && app.models.length > 0);
  const modelInvalid = hasFreshModels && Boolean(model) && !app!.models.some((m) => m.id === model);
  // handle = aplicație + model, care se rescrie la fiecare schimbare cât timp nu l-ai editat tu
  React.useEffect(() => {
    if (!handleManual) setHandle(handleAuto(preset, model, ctx.snap.participants.map((p) => p.handle)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, model, handleManual]);
  return (
    <div>
      <h3>🤖 Invită un agent</h3>
      <div className="seg-tabs" role="tablist" aria-label="Mod invitare agent" style={{ marginBottom: 10 }}>
        <button type="button" role="tab" aria-selected={modInvitatie === "acp"}
          className={modInvitatie === "acp" ? "on" : ""}
          onClick={() => setModInvitatie("acp")}>ACP (gestionat)</button>
        <button type="button" role="tab" aria-selected={modInvitatie === "terminal"}
          className={modInvitatie === "terminal" ? "on" : ""}
          onClick={() => setModInvitatie("terminal")}>Terminal / text</button>
      </div>
      {modInvitatie === "terminal" ? (
        <InviteTextDialog ctx={ctx} embedded />
      ) : (
      <>
      <p className="ddesc">Agentul pornește cu rolul și folderul pe care i le dai și vorbește în chatul canalului.
        Implicit are acces deplin — încrederea e în invitație. «Întreabă» rămâne opțiunea explicită
        pentru un agent de test: fiecare operație îți ajunge ție, cu refuz implicit la timeout.</p>
      <div className="dbody">
        <div className="frow2">
          <label>Aplicație</label>
          <select value={preset} onChange={(e) => setPreset(e.target.value as Preset)}>
            {apps.map((a) => <option key={a.preset} value={a.preset}>{a.name}{a.installed ? "" : " (neinstalat)"}</option>)}
          </select>
        </div>
        <div className="frow2">
          <label>Model</label>
          {hasFreshModels ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1 }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <select value={model} onChange={(e) => setModel(e.target.value)} style={{ flex: 1 }}>
                  {modelInvalid && <option value={model} disabled>{model} (neacceptat)</option>}
                  {app!.models.map((m) => <option key={m.id} value={m.id}>{m.label}{m.context ? ` · ${m.context}` : ""}{m.current ? " (curent)" : ""}</option>)}
                </select>
                {!local && app?.installed && (
                  <button type="button" className="btn sm" disabled={probing}
                    title="Reîmprospătează lista modelelor anunțate de adaptor"
                    onClick={() => {
                      setProbing(true);
                      void ctx.api.connectApp(preset).then(() => ctx.refresh())
                        .catch((e) => ctx.toast("Sondare eșuată: " + (e as Error).message))
                        .finally(() => setProbing(false));
                    }}>{probing ? "…" : "Reîmprospătează"}</button>
                )}
              </div>
              {modelInvalid && (
                <div data-testid="preflight-model-eroare" className="vb bad" style={{ whiteSpace: "normal", textAlign: "left" }}>
                  Modelul «{model}» nu e în opțiunile acceptate ({app!.models.map((m) => m.id).join(", ")}). Alege unul din listă.
                </div>
              )}
            </div>
          ) : (
            <div style={{ display: "flex", gap: 6, alignItems: "center", flex: 1 }}>
              <span style={{ fontSize: 13, color: "var(--dim)", flex: 1 }}>modele necunoscute până la sondare/pornire — se folosește modelul implicit al uneltei</span>
              {!local && app?.installed && (
                <button type="button" className="btn sm" disabled={probing}
                  title="Sondează adaptorul ca să afle modelele disponibile"
                  onClick={() => {
                    setProbing(true);
                    void ctx.api.connectApp(preset).then(() => ctx.refresh())
                      .catch((e) => ctx.toast("Sondare eșuată: " + (e as Error).message))
                      .finally(() => setProbing(false));
                  }}>{probing ? "…" : "Sondează"}</button>
              )}
            </div>
          )}
        </div>
        <div className="frow2">
          <label>Handle</label>
          <input value={handle} onChange={(e) => { setHandle(e.target.value); setHandleManual(e.target.value.trim() !== ""); }} />
        </div>
        <div className="frow2">
          <label>Preset rol</label>
          <div className="chips" role="group" aria-label="Preseturi de rol">
            {ROL_CHIPS.map((c) => (
              <button key={c.key} type="button" data-testid={`rol-preset-${c.key}`}
                className={"chip" + (rolPreset === c.key ? " on" : "")}
                onClick={() => alegeRolPreset(c)}>{c.label}</button>
            ))}
          </div>
        </div>
        <div className="frow2">
          <label>Rol (text liber)</label>
          <input placeholder="ex. recenzează diff-ul, scrie teste pentru X" value={role}
            onChange={(e) => setRole(e.target.value)} />
        </div>
        <div className="frow2">
          <label>Folder de proiect</label>
          <input placeholder="/cale/catre/proiect" value={cwd} onChange={(e) => setCwd(e.target.value)} />
        </div>
        {local ? (
          <p className="ddesc">Modelul rulează pe calculatorul tău. Răspunde, notează în memorie (cu aprobarea ta), pune
            sarcini, caută și trimite treburi unui singur agent; nu modifică fișiere și nu rulează comenzi. Se trezește
            când îl menționezi (@handle), îi scrii direct sau îi răspunzi; ca secretar, și la mesajele tale către toți.</p>
        ) : (<>
        <div className="frow2">
          <label>Acces</label>
          <select value={permMode} onChange={(e) => setPermMode(e.target.value as PermissionMode)}>
            {PERMISSION_MODES.map((p) => <option key={p.id} value={p.id}>{p.label} — {p.hint}</option>)}
          </select>
        </div>
        <div className="frow2">
          <label>Trezire</label>
          <select value={trezire} onChange={(e) => setTrezire(e.target.value as Trezire)}>
            <option value="mereu">la orice mesaj (principal)</option>
            <option value="chemat">doar când e chemat (verificator)</option>
            <option value="dirijat">dirijat (restul grupat)</option>
          </select>
        </div>
        </>)}
        <div className="frow2">
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={secretar} onChange={(e) => setSecretar(e.target.checked)} />
            secretar</label>
          <span style={{ fontSize: 12.5, color: "var(--dim2)" }}>
            răspunde primul, citește fișierele, explică deciziile și deleagă țintit (un singur secretar per sesiune)</span>
        </div>
        {secretar && (
          <div className="frow2" style={{ paddingLeft: 18 }}>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked={treceCeilaltiChemat}
                onChange={(e) => setTreceCeilaltiChemat(e.target.checked)} />
              Trece ceilalți agenți pe «doar când e chemat»</label>
            <span style={{ fontSize: 12, color: "var(--dim2)" }}>
              mod dispecer: mesajele tale către toți trezesc doar secretarul (poți chema oricând alt agent cu @handle).
              {!local && permMode === "deplin" && (
                <> Pentru limită reală ca secretarul să nu editeze cod, lasă-l pe Acces: «Întreabă».</>
              )}
            </span>
          </div>
        )}
        <div className="frow2">
          <label>Sarcina inițială</label>
          <textarea rows={3} placeholder="Sarcina e primul prompt al agentului…"
            value={task} onChange={(e) => setTask(e.target.value)} />
        </div>
      </div>
      <div className="dfoot">
        {!app?.installed && <span className="vb bad" style={{ marginRight: "auto" }}>binar lipsă din PATH</span>}
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" disabled={!app?.installed || modelInvalid}
          title={!app?.installed ? "Binarul nu e în PATH" : modelInvalid ? `Modelul «${model}» nu e în opțiunile acceptate` : ""}
          onClick={() => ctx.act(async () => {
            if (modelInvalid) return;
            await ctx.api.inviteAgent(ctx.sid, {
              preset, model, handle: handle.trim(), role: role.trim(),
              cwd: cwd.trim() || undefined, task, permissionMode: permMode, trezire, secretar,
              treceCeilaltiChemat: secretar && treceCeilaltiChemat,
              ...(rolPreset ? { rolPreset } : {}),
            });
            ctx.closeDialog();
            if (ctx.openAgent) ctx.openAgent(handle.trim()); else ctx.goTab("agenti");
          }, `Agentul «${handle.trim()}» pornește…`)}>Invită și pornește</button>
      </div>
      </>
      )}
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
      <p className="ddesc">
        Se predă starea canalului (scop, mod, tablou, rezervări, ultimele mesaje și tool calls, consum), nu transcriptul brut.
        Dacă ținta rulează, primește contextul ca prompt; altfel e invitată ca agent nou.</p>
      <div className="dbody">
        <div className="frow2">
          <label>Către handle</label>
          <input value={to} onChange={(e) => setTo(e.target.value)} autoFocus placeholder="ex. opencode-rev" />
        </div>
        <div className="frow2">
          <label>Presetare</label>
          <select value={preset} onChange={(e) => setPreset(e.target.value)}>
            <option value="">(aceeași / implicită)</option>
            {ctx.snap.apps.map((a) => <option key={a.preset} value={a.preset}>{a.name}</option>)}
          </select>
        </div>
        <div className="frow2">
          <label>Sarcina de continuare</label>
          <textarea rows={2} placeholder="Sarcina de continuare (opțional)…"
            value={task} onChange={(e) => setTask(e.target.value)} />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" onClick={() => ctx.act(async () => {
          await ctx.api.transferAgent(ctx.sid, from, to.trim(), preset || undefined, task || undefined);
          ctx.closeDialog();
        }, `Context transferat către «${to.trim()}».`)}>⇄ Transferă</button>
      </div>
    </div>
  );
}
