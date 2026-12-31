import { useCiorna } from "../lib/ciorne";
import React from "react";
import type { ViewProps } from "../components/context";
import type { AbsenceSummary, AgentInstance, IntrebareOwner } from "../api/types";
import { Avatar, Icon, VCLS, VL, attKey, colorOf, mdClick, numeAfisat, pendingAttention, progress } from "../components/ui";
import { EditGoalDialog, FreezeDialog, ProceedByDocDialog, RequestChangesDialog } from "../components/Dialogs";
import { kb, md, rel } from "../lib/md";
import { elicitationContent } from "../api/http";
import { coadaDecizii, FEL_DECIZIE, type Decizie } from "../lib/coada";
import { Ferestre, OpresteTot, useDetalii, type Detalii } from "./Ferestre";
import "../lucru.css";

/* Pagina «Acum»: un singur rând de decizii (una câte una, cu tastele A, R, L, →), ce lucrează echipa
   și, în dreapta, scopul, rulările, documentele. Echipa însăși stă în pagina «Echipa». */

type Valori = Record<string, Record<string, string>>;

/** Cardurile de permisiune și formular. `doar` arată un singur card (cel din rândul de decizii);
 *  `valori` ținute de părinte nu se pierd când treci la altă decizie și înapoi. */
export function PermissionCards({ ctx, doar, valori }: {
  ctx: ViewProps; doar?: string; valori?: [Valori, React.Dispatch<React.SetStateAction<Valori>>];
}) {
  const { snap, sid } = ctx;
  const local = React.useState<Valori>({});
  const [elicValues, setElicValues] = valori ?? local;
  const perms = snap.permissions.filter((p) => !doar || doar === attKey("perm", p.id));
  const elics = snap.elicitations.filter((el) => !doar || doar === attKey("elic", el.id));
  if (!perms.length && !elics.length) return null;
  return (
    <div>
      {perms.map((p) => (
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
            <button className="btn ok" data-tasta={doar ? "a" : undefined} onClick={() => ctx.act(
              () => ctx.api.decidePermission(sid, p.id, "allow_once"), "Permis o dată ✓")}><Icon name="check" className="s14" /> Permite o dată</button>
            <button className="btn bad" data-tasta={doar ? "r" : undefined} onClick={() => ctx.act(
              () => ctx.api.decidePermission(sid, p.id, "reject_once"), "Refuzat.")}><Icon name="x" className="s14" /> Refuză</button>
            <span className="note">fără decizie în timeout: refuz implicit</span>
          </div>
        </div>
      ))}
      {elics.map((el) => (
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
                <select aria-label={f.label} value={elicValues[el.id]?.[f.name] ?? (f.defaultValue != null ? String(f.defaultValue) : "")}
                  onChange={(e) => setElicValues((v) => ({ ...v, [el.id]: { ...v[el.id], [f.name]: e.target.value } }))}>
                  <option value="">— alege —</option>
                  {(f.options || []).map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
                </select>
              ) : f.type === "boolean" ? (
                <input type="checkbox" aria-label={f.label} checked={(elicValues[el.id]?.[f.name] ?? String(f.defaultValue ?? "false")) === "true"}
                  onChange={(e) => setElicValues((v) => ({ ...v, [el.id]: { ...v[el.id], [f.name]: String(e.target.checked) } }))} />
              ) : (
                <input type={f.type === "number" || f.type === "integer" ? "number" : "text"} aria-label={f.label}
                  style={f.type === "number" || f.type === "integer" ? { width: 120, flex: "none" } : { flex: 1 }}
                  className="inp" value={elicValues[el.id]?.[f.name] ?? (f.defaultValue != null ? String(f.defaultValue) : "")}
                  onChange={(e) => setElicValues((v) => ({ ...v, [el.id]: { ...v[el.id], [f.name]: e.target.value } }))} />
              )}
            </div>
          ))}
          <div className="acard-act">
            <button className="btn ok" data-tasta={doar ? "a" : undefined} onClick={() => {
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
            <button className="btn bad" data-tasta={doar ? "r" : undefined} onClick={() => ctx.act(
              () => ctx.api.answerElicitation(sid, el.id, {}, "decline"), "Refuzat.")}><Icon name="x" className="s14" /> Refuză</button>
            <button className="btn" onClick={() => ctx.act(
              () => ctx.api.answerElicitation(sid, el.id, {}, "cancel"), "Anulat.")}>Anulează</button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Textul unei decizii: întreg, strâns la câteva rânduri, cu «Arată tot». */
function TextLung({ text }: { text: string }) {
  const [tot, setTot] = React.useState(false);
  const lung = text.length > 320 || text.split("\n").length > 5;
  return (
    <>
      <div className={"atxt mdtext" + (lung && !tot ? " clamp-sm" : "")}
        dangerouslySetInnerHTML={{ __html: md(text, false, true) }} />
      {lung && <button className="arata" aria-expanded={tot} onClick={() => setTot(!tot)}>{tot ? "Restrânge" : "Arată tot"}</button>}
    </>
  );
}

function Cap({ ctx, d, children }: { ctx: ViewProps; d: Decizie; children?: React.ReactNode }) {
  const { snap } = ctx;
  return (
    <div className="acard-h">
      <Avatar handle={d.cine} color={colorOf(snap, d.cine)} small />
      <b className="actor" style={{ "--c": colorOf(snap, d.cine) } as React.CSSProperties}>{numeAfisat(snap, d.cine)}</b>
      {children}
      {d.at && <time>{rel(d.at)}</time>}
    </div>
  );
}

/** Card interactiv pentru întrebări de la agenți către owner (exclusiv în «Acum», fără dublare în chat). */
function CardIntrebareOwner({ ctx, d }: { ctx: ViewProps; d: Extract<Decizie, { fel: "intrebare_owner" }> }) {
  const { sid } = ctx;
  const q: IntrebareOwner = d.q;
  const [selectate, setSelectate] = React.useState<string[]>([]);
  const [custom, setCustom] = useCiorna(`acum:${sid}:${d.cheie}:custom`, "");
  const [busy, setBusy] = React.useState(false);

  const trimite = (sel: string[], txt = custom) => {
    const cleanTxt = txt.trim();
    if (!sel.length && !cleanTxt) {
      ctx.toast("Alege o variantă sau scrie un răspuns.");
      return;
    }
    setBusy(true);
    ctx.act(async () => {
      try {
        await ctx.api.answerOwnerQuestion(sid, q.id, {
          selectate: sel,
          custom: cleanTxt,
          actiune: "raspunde",
        });
      } finally {
        setBusy(false);
      }
    }, "Răspuns trimis agentului ✓");
  };

  const comutaOpt = (id: string) => {
    setSelectate((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const tipEticheta = q.tip === "da_nu" ? "da / nu"
    : q.tip === "multipla" ? "alegere multiplă"
    : q.tip === "scurt" ? "răspuns scurt"
    : "alege o variantă";

  return (
    <div className="acard qow" data-testid={`intrebare-owner-${q.id}`}>
      <Cap ctx={ctx} d={d}>
        <span className="vchip a"><Icon name="chat" className="s14" /> întrebare · {tipEticheta}</span>
      </Cap>
      <div className="atxt decizie-titlu"><b>{q.intrebare}</b></div>
      {q.detalii && <div className="atxt qow-detalii">{q.detalii}</div>}

      {q.tip === "da_nu" && (
        <div className="qow-opts qow-danu">
          {(q.optiuni.length ? q.optiuni : [{ id: "da", label: "Da" }, { id: "nu", label: "Nu" }]).map((o, i) => (
            <button key={o.id} type="button" disabled={busy}
              className={`btn ${o.id === "da" ? "ok" : o.id === "nu" ? "bad" : ""}`}
              data-tasta={i === 0 ? "a" : i === 1 ? "r" : undefined}
              onClick={() => trimite([o.id], "")}>
              {o.label}
            </button>
          ))}
        </div>
      )}

      {q.tip === "alegere" && (
        <div className="qow-opts">
          {q.optiuni.map((o, i) => (
            <button key={o.id} type="button" disabled={busy} className="qow-opt"
              onClick={() => trimite([o.id], "")}>
              <span className="qow-idx">{i + 1}</span>
              <span className="qow-opt-body">
                <b>{o.label}</b>
                {o.descriere && <small>{o.descriere}</small>}
              </span>
            </button>
          ))}
        </div>
      )}

      {q.tip === "multipla" && (
        <div className="qow-opts">
          {q.optiuni.map((o) => {
            const on = selectate.includes(o.id);
            return (
              <label key={o.id} className={`qow-opt qow-check${on ? " on" : ""}`}>
                <input type="checkbox" checked={on} disabled={busy} onChange={() => comutaOpt(o.id)} />
                <span className="qow-opt-body">
                  <b>{o.label}</b>
                  {o.descriere && <small>{o.descriere}</small>}
                </span>
              </label>
            );
          })}
        </div>
      )}

      {q.tip === "scurt" && q.optiuni.length > 0 && (
        <div className="qow-chips">
          {q.optiuni.map((o) => (
            <button key={o.id} type="button" disabled={busy} className="chip"
              onClick={() => trimite([o.id], "")}>{o.label}</button>
          ))}
        </div>
      )}

      {(q.permiteCustom || q.tip === "scurt") && (
        <div className="qow-custom">
          <input className="inp" disabled={busy}
            aria-label="Răspuns personalizat"
            placeholder={q.tip === "scurt" ? "Scrie răspunsul scurt…" : "Sau adaugă un răspuns personalizat…"}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                trimite(q.tip === "multipla" ? selectate : [], custom);
              }
            }} />
          <button type="button" className="btn pri" disabled={busy || (!custom.trim() && !(q.tip === "multipla" && selectate.length))}
            onClick={() => trimite(q.tip === "multipla" ? selectate : [], custom)}>
            Trimite
          </button>
        </div>
      )}

      {!q.permiteCustom && q.tip === "multipla" && (
        <div className="acard-act">
          <button type="button" className="btn pri" disabled={busy || !selectate.length}
            onClick={() => trimite(selectate, "")}>
            Trimite selecția ({selectate.length})
          </button>
        </div>
      )}

      <div className="acard-act">
        <span className="note">nu apare în chat · răspunsul merge direct la {q.de}</span>
        <span className="sp" />
        <button type="button" className="btn ghost sm" disabled={busy} onClick={() => ctx.act(
          () => ctx.api.answerOwnerQuestion(sid, q.id, { actiune: "anuleaza" }), "Întrebare anulată.")}>
          Anulează
        </button>
      </div>
    </div>
  );
}

/** Răspuns / deblocare rapidă direct din «Acum» pentru o întrebare sau un blocaj din chat. */
function CardMesajAtentie({ ctx, d }: { ctx: ViewProps; d: Extract<Decizie, { fel: "intrebare" | "blocaj" }> }) {
  const { sid } = ctx;
  const m = d.m;
  const blocaj = d.fel === "blocaj";
  const [raspuns, setRaspuns] = useCiorna(`acum:${sid}:${d.cheie}:raspuns`, "");
  const [busy, setBusy] = React.useState(false);

  const trimite = () => {
    const txt = raspuns.trim();
    if (!txt) { ctx.replyTo(m.n); return; }
    setBusy(true);
    ctx.act(async () => {
      try {
        await ctx.api.postMessage(sid, txt, blocaj ? "decizie" : "info", m.from, m.n, "owner");
        setRaspuns("");
      } finally {
        setBusy(false);
      }
    }, blocaj ? "Blocaj rezolvat — răspuns trimis ✓" : "Răspuns trimis ✓");
  };

  return (
    <div className="acard">
      <Cap ctx={ctx} d={d}>
        <span className={"vchip " + (blocaj ? "bad" : "warn")}>{blocaj && <Icon name="alert" className="s14" />}
          {blocaj ? "blocaj" : "întrebare"} · <button className="jump" onClick={() => ctx.jumpMsg(m.n)}>#{m.n}</button></span>
      </Cap>
      <TextLung text={m.text} />
      <div className="qow-custom">
        <input className="inp" disabled={busy}
          aria-label={blocaj ? "Răspuns de deblocare" : "Răspuns rapid"}
          placeholder={blocaj ? `Decizie pentru deblocarea lui ${m.from}…` : `Răspunde direct lui ${m.from}…`}
          value={raspuns}
          onChange={(e) => setRaspuns(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && raspuns.trim()) { e.preventDefault(); trimite(); } }} />
        <button type="button" className="btn pri" disabled={busy || !raspuns.trim()} onClick={trimite}>
          {blocaj ? "Deblochează" : "Trimite"}
        </button>
      </div>
      <div className="acard-act">
        <button className="btn" data-tasta="a" onClick={() => ctx.replyTo(m.n)}>
          <Icon name="chat" className="s14" /> Răspunde în chat</button>
        <button className="btn" onClick={() => ctx.jumpMsg(m.n)}>Vezi context</button>
      </div>
    </div>
  );
}

/** Rezolvare punctuală a unei recenzii cu obiecții direct din «Acum». */
function CardRecenzieAtentie({ ctx, d }: { ctx: ViewProps; d: Extract<Decizie, { fel: "recenzie" }> }) {
  const { sid } = ctx;
  const r = d.r;
  const [nota, setNota] = useCiorna(`acum:${sid}:${d.cheie}:nota`, "");
  const [busy, setBusy] = React.useState(false);

  const aproba = () => {
    setBusy(true);
    ctx.act(async () => {
      try {
        await ctx.api.addReview(sid, r.task || r.about, "ok", nota.trim() || "rezolvat și aprobat de owner din Acum", r.task || undefined);
        setNota("");
      } finally {
        setBusy(false);
      }
    }, "Recenzie marcată ca rezolvată ✓");
  };

  return (
    <div className="acard">
      <Cap ctx={ctx} d={d}>
        <span className={`vchip ${VCLS[r.verdict]}`}>{VL[r.verdict]}</span>
        <span className="atxt">pe <b>{r.task || r.about}</b></span>
      </Cap>
      <TextLung text={r.text || ""} />
      <div className="qow-custom">
        <input className="inp" disabled={busy}
          aria-label="Notă aprobare recenzie"
          placeholder="Notă opțională pentru închiderea obiecției…"
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); aproba(); } }} />
      </div>
      <div className="acard-act">
        <button type="button" className="btn ok" data-tasta="a" disabled={busy} onClick={aproba}>
          <Icon name="check" className="s14" /> Marchează rezolvat</button>
        <button type="button" className="btn" onClick={() => ctx.goTab("tablou")}>Vezi în Sarcini</button>
      </div>
    </div>
  );
}

/** Deblocare punctuală a unei sarcini blocate direct din «Acum». */
function CardSarcinaBlocata({ ctx, d }: { ctx: ViewProps; d: Extract<Decizie, { fel: "sarcina" }> }) {
  const { sid } = ctx;
  const t = d.t;
  const [nota, setNota] = useCiorna(`acum:${sid}:${d.cheie}:nota`, "");
  const [busy, setBusy] = React.useState(false);

  const schimba = (stare: "reluat" | "abandonat", mesaj: string) => {
    setBusy(true);
    ctx.act(async () => {
      try {
        await ctx.api.setTaskState(sid, t.id, stare, nota.trim() || `${stare} de owner din Acum`);
        setNota("");
      } finally {
        setBusy(false);
      }
    }, mesaj);
  };

  return (
    <div className="acard">
      <div className="acard-h">
        <span className="vchip bad"><Icon name="alert" className="s14" /> {t.id}</span>
        <b>{t.title}</b><span className="atxt">({t.lane})</span>
      </div>
      <div className="qow-custom">
        <input className="inp" disabled={busy}
          aria-label="Notă deblocare sarcină"
          placeholder="Instrucțiune sau motiv (opțional)…"
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); schimba("reluat", `Sarcina ${t.id} reluată ✓`); } }} />
      </div>
      <div className="acard-act">
        <button type="button" className="btn pri" data-tasta="a" disabled={busy}
          onClick={() => schimba("reluat", `Sarcina ${t.id} reluată ✓`)}>
          <Icon name="refresh" className="s14" /> Reia sarcina</button>
        <button type="button" className="btn bad" disabled={busy}
          onClick={() => schimba("abandonat", `Sarcina ${t.id} abandonată.`)}>
          <Icon name="x" className="s14" /> Abandonează</button>
        <button type="button" className="btn" onClick={() => ctx.goTab("tablou")}>Vezi în Sarcini</button>
      </div>
    </div>
  );
}

/** Cardul unei decizii, cu acțiunile ei. `data-tasta` leagă butoanele de tastele A și R. */
function CardDecizie({ ctx, d, valori }: {
  ctx: ViewProps; d: Decizie; valori: [Valori, React.Dispatch<React.SetStateAction<Valori>>];
}) {
  const { sid } = ctx;
  if (d.fel === "permisiune" || d.fel === "formular") return <PermissionCards ctx={ctx} doar={d.cheie} valori={valori} />;
  if (d.fel === "intrebare_owner") return <CardIntrebareOwner ctx={ctx} d={d} />;
  if (d.fel === "autentificare") {
    const metode = d.agent.authMethods || [];
    return (
      <div className="acard elic">
        <Cap ctx={ctx} d={d}><span className="vchip bad"><Icon name="lock" className="s14" />autentificare</span></Cap>
        <div className="atxt">Login-ul e al uneltei; niciun secret nu trece prin canal. Metodele de tip terminal se rulează manual.</div>
        <div className="acard-act">
          {metode.map((m, i) => (
            <button key={m.id} className="btn pri" data-tasta={i === 0 ? "a" : undefined} disabled={m.type === "terminal"}
              title={m.type === "terminal" ? "Metodă terminal — ruleaz-o manual în unealtă" : ""}
              onClick={() => ctx.act(() => ctx.api.authenticateAgent(sid, d.cine, m.id), "Autentificare pornită.")}>
              {m.name}{m.type === "terminal" ? " (terminal)" : ""}</button>
          ))}
          <button className="btn" onClick={() => ctx.openAgent?.(d.cine)}>Deschide agentul</button>
        </div>
      </div>
    );
  }
  if (d.fel === "plan") {
    const pl = d.pl;
    return (
      <div className="acard">
        <Cap ctx={ctx} d={d}>
          <span className={`vchip ${pl.status === "modificari_cerute" ? "warn" : ""}`}>
            <Icon name="file" className="s14" /> PLAN v{pl.version} · {pl.status === "modificari_cerute" ? "modificări cerute" : "așteaptă review"}</span>
          <code className="cmd">{pl.doc}</code>
          {pl.openComments > 0 && <span className="vchip warn">{pl.openComments} comentarii</span>}
        </Cap>
        <div className="atxt decizie-titlu"><b>{pl.title}</b></div>
        <div className="acard-act">
          <button className="btn pri" data-tasta="a" onClick={() => ctx.openDialog(<ProceedByDocDialog ctx={ctx} docName={pl.doc} />)}>
            <Icon name="play" className="s14" /> Proceed</button>
          <button className="btn" onClick={() => ctx.act(async () => {
            const plan = await ctx.api.planDetail(sid, pl.doc);
            ctx.openDialog(<RequestChangesDialog ctx={ctx} docName={pl.doc} plan={plan} onDone={ctx.refresh} />);
          })}>Cere modificări</button>
          <button className="btn" onClick={() => { ctx.openDoc(pl.doc); ctx.goTab("documente"); }}>
            <Icon name="file" className="s14" /> Revizuiește în Documente</button>
        </div>
      </div>
    );
  }
  if (d.fel === "acord") {
    const ap = d.ap;
    return (
      <div className="acard perm">
        <Cap ctx={ctx} d={d}>
          <span className="vchip warn"><Icon name="lock" className="s14" /> ACORD #{ap.id} · {ap.actionKind}</span>
          <code className="cmd">{ap.scope}</code>
        </Cap>
        {ap.reason && <div className="atxt decizie-titlu">{ap.reason}</div>}
        <div className="acard-act">
          <button className="btn ok" data-tasta="a" onClick={() => ctx.act(() => ctx.api.decideApproval(sid, ap.id, true), "Acord aprobat ✓")}>
            <Icon name="check" className="s14" /> Aprobă acord</button>
          <button className="btn bad" data-tasta="r" onClick={() => ctx.act(() => ctx.api.decideApproval(sid, ap.id, false), "Acord refuzat.")}>
            <Icon name="x" className="s14" /> Refuză</button>
        </div>
      </div>
    );
  }
  if (d.fel === "intrebare" || d.fel === "blocaj") return <CardMesajAtentie ctx={ctx} d={d} />;
  if (d.fel === "recenzie") return <CardRecenzieAtentie ctx={ctx} d={d} />;
  return <CardSarcinaBlocata ctx={ctx} d={d} />;
}

const scrieIntr = (el: HTMLElement) => ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable;

function Coada({ ctx }: { ctx: ViewProps }) {
  const { coada, amanate } = coadaDecizii(ctx.snap, ctx.dismissed);
  const valori = React.useState<Valori>({});
  const [ales, setAles] = React.useState<{ cheie: string; loc: number }>({ cheie: "", loc: 0 });
  const gasit = coada.findIndex((d) => d.cheie === ales.cheie);
  // ce ai decis dispare; următoarea vine pe același loc
  const loc = gasit >= 0 ? gasit : Math.min(ales.loc, Math.max(0, coada.length - 1));
  const d = coada[loc];
  React.useEffect(() => {
    if (d && (d.cheie !== ales.cheie || loc !== ales.loc)) setAles({ cheie: d.cheie, loc });
  }, [d, loc, ales]);
  const mergi = (i: number) => { if (coada[i]) setAles({ cheie: coada[i].cheie, loc: i }); };

  const amana = (chei: string[], mesaj: string) => {
    const inainte = ctx.dismissed;
    ctx.setDismissed(new Set([...inainte, ...chei]));
    ctx.toast(mesaj, "Anulează", () => ctx.setDismissed(inainte));
  };

  const radacina = React.useRef<HTMLDivElement>(null);
  const taste = React.useRef({ mergi, loc, n: coada.length });
  taste.current = { mergi, loc, n: coada.length };
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = radacina.current;
      const t = e.target as HTMLElement;
      // o tastă ținută apăsată nu decide cardurile unul după altul
      if (!el || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || scrieIntr(t)) return;
      // pagina ascunsă, dialog, meniu sau sertar deschis: tastele nu decid nimic pe la spate
      if (el.closest('[style*="display: none"]')
        || document.querySelector(".dlgscrim, .ctxmenu, .sertar, .palette, .sesmenu, .fly-proiecte, .chat-meniu")) return;
      // zona de lucru ascunsă (chat pe tot ecranul) sau alt panou pe telefon
      const corp = document.body.classList;
      if (corp.contains("work-hidden") || (corp.contains("telefon") && !corp.contains("mp-lucru"))) return;
      const k = e.key.toLowerCase();
      const apasa = (sel: string) => {
        const b = el.querySelector<HTMLButtonElement>(sel);
        if (!b || b.disabled) return;
        e.preventDefault();
        // cardul e derulat în afara ecranului (sus sau jos): întâi îl arătăm, decizia vine la a doua apăsare
        const r = el.getBoundingClientRect();
        const zona = el.closest(".workbody")?.getBoundingClientRect();
        const sus = zona?.top ?? 0;
        const jos = zona?.bottom ?? window.innerHeight;
        if (r.height && (r.bottom < sus + 40 || r.top > jos - 40)) { el.scrollIntoView?.({ block: "center" }); return; }
        b.click();
      };
      if (k === "a" || k === "r" || k === "l") apasa(`[data-tasta="${k}"]`);
      else if (e.key === "ArrowRight" && taste.current.n > 1) {
        e.preventDefault();
        taste.current.mergi((taste.current.loc + 1) % taste.current.n);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const att = pendingAttention(ctx.snap, ctx.dismissed);
  return (
    <section className="coada" aria-label="Cere atenția ta" id="coada">
      <div className="pg-sec">
        <h2>Cere atenția ta</h2>
        <span className={`vchip ${coada.length ? "warn" : "ok"}`}>{coada.length ? coada.length + " lucruri" : "ești la zi ✓"}</span>
        <span className="sp" />
        {att.allKeys.length > 0 && (
          <button className="btn ghost sm" title="Amână toate elementele afișate acum (permisiunile, formularele și acordurile rămân; se pot amâna individual cu L)"
            onClick={() => amana(att.allKeys, "Elementele non-blocante au fost amânate (permisiunile, formularele și acordurile rămân).")}><Icon name="check" className="s14" /> Curăță tot</button>
        )}
        {amanate > 0 && (
          <button className="btn ghost sm" title="Arată din nou ce ai amânat sau curățat"
            aria-label={`Afișează din nou elementele curățate (${amanate})`}
            onClick={() => ctx.setDismissed(new Set())}>Amânate ({amanate})</button>
        )}
      </div>
      {d ? (
        <>
          <div className="coada-card" ref={radacina}>
            <CardDecizie key={d.cheie} ctx={ctx} d={d} valori={valori} />
            <div className="coada-jos">
              <span className="coada-poz">{loc + 1} din {coada.length}</span>
              <span className="sp" />
              <button className="btn ghost sm" data-tasta="l" title="O pui deoparte; o găsești la «Amânate» (tasta L)"
                onClick={() => amana([d.cheie], "Amânat.")}>Mai târziu <kbd className="kbd">L</kbd></button>
              {coada.length > 1 && (
                <button className="btn ghost sm" title="Următoarea decizie (tasta →)"
                  onClick={() => mergi((loc + 1) % coada.length)}>Următoarea <kbd className="kbd">→</kbd></button>
              )}
            </div>
          </div>
          {coada.length > 1 && (
            <div className="coada-rest">
              {coada.map((x, i) => i === loc ? null : (
                <button key={x.cheie} className="coada-linie" data-cheie={x.cheie} onClick={() => mergi(i)}>
                  <Avatar handle={x.cine} color={colorOf(ctx.snap, x.cine)} small />
                  <span className={"vchip " + FEL_DECIZIE[x.fel].ton}>{FEL_DECIZIE[x.fel].nume}</span>
                  <span className="t">{x.titlu}</span>
                  {x.at && <time>{rel(x.at)}</time>}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="coada-gol">
          <b>Nu te mai așteaptă nimeni ✓</b>
          <span>Nicio întrebare, propunere neaprobată sau blocaj în așteptare. Când agenții au nevoie de tine, apare aici.</span>
        </div>
      )}
    </section>
  );
}

/** T3 (#192) — «De când ai plecat»: apare o singură dată după o absență peste pragul din setări
 *  (`canal.absentaPragMin`, implicit 15 min); fiecare rând sare la sursă; la închidere nu revine
 *  până la următoarea absență. Stă strâns, ca să nu împingă deciziile în jos. */
function DeCandAiPlecatCard({ ctx }: { ctx: ViewProps }) {
  const { sid } = ctx;
  const [summary, setSummary] = React.useState<AbsenceSummary | null>(null);
  const [deLaCheie, setDeLaCheie] = React.useState<string>("");

  React.useEffect(() => {
    let activ = true;
    const keyUltim = `canal.absentaUltim.${sid}`;
    const keyInchis = `canal.absentaInchis.${sid}`;
    const pragMin = Math.max(1, Number(localStorage.getItem("canal.absentaPragMin") || "15") || 15);
    const ultim = localStorage.getItem(keyUltim);
    const inchis = localStorage.getItem(keyInchis);

    if (!ultim) {
      localStorage.setItem(keyUltim, new Date().toISOString());
      return;
    }
    const tsUltim = Date.parse(ultim);
    if (Number.isNaN(tsUltim) || (Date.now() - tsUltim) < pragMin * 60_000 || inchis === ultim) {
      // cât owner-ul e prezent și activ (sub prag), actualizăm momentul ultimei prezențe
      const marcheazaPrezent = () => {
        if (document.visibilityState === "hidden") return;
        localStorage.setItem(keyUltim, new Date().toISOString());
      };
      const timer = window.setInterval(marcheazaPrezent, 60_000);
      window.addEventListener("pointerdown", marcheazaPrezent, { passive: true });
      window.addEventListener("keydown", marcheazaPrezent, { passive: true });
      return () => {
        window.clearInterval(timer);
        window.removeEventListener("pointerdown", marcheazaPrezent);
        window.removeEventListener("keydown", marcheazaPrezent);
      };
    }
    if (typeof ctx.api.getAbsenceSummary !== "function") return;
    ctx.api.getAbsenceSummary(sid, ultim)
      .then((res) => {
        if (!activ || !res) return;
        const total = res.decizii.length + res.sarciniTerminate.length + res.blocaje.length
          + res.permisiuni.length + res.livrariEsuate.length;
        if (total > 0) {
          setDeLaCheie(ultim);
          setSummary(res);
        }
      })
      .catch(() => { /* ruta backend poate lipsi temporar */ });
    return () => { activ = false; };
  }, [ctx.api, sid]);

  if (!summary) return null;

  const inchide = () => {
    if (deLaCheie) localStorage.setItem(`canal.absentaInchis.${sid}`, deLaCheie);
    localStorage.setItem(`canal.absentaUltim.${sid}`, new Date().toISOString());
    setSummary(null);
  };
  const total = summary.decizii.length + summary.sarciniTerminate.length + summary.blocaje.length
    + summary.permisiuni.length + summary.livrariEsuate.length;

  return (
    <section data-testid="de-cand-ai-plecat" aria-label="De când ai plecat" className="plecat">
      <details>
        <summary><b>De când ai plecat</b><span className="note">{total} {total === 1 ? "noutate" : "noutăți"} · din {rel(summary.deLa)}</span>
          <span className="sp" /><span className="btn sm">Arată</span></summary>
        <div className="plecat-lista">
          {summary.decizii.map((d) => (
            <button key={`dec-${d.n}`} type="button" data-testid={`absenta-decizie-${d.n}`} className="plecat-rand"
              onClick={() => ctx.jumpMsg(d.n)}>
              <span className="vb ok">decizie</span> #{d.n} ({d.de}): {d.text.slice(0, 120)}
            </button>
          ))}
          {summary.sarciniTerminate.map((t) => (
            <button key={`task-${t.id}`} type="button" data-testid={`absenta-sarcina-${t.id}`} className="plecat-rand"
              onClick={() => ctx.goTab("tablou")}>
              <span className="vb ok">făcut</span> <b>{t.id}</b> {t.titlu}
              {t.dovada && <span className="note"> — dovadă: {t.dovada.slice(0, 90)}</span>}
            </button>
          ))}
          {summary.blocaje.map((b, i) => (
            <button key={`blk-${b.n ?? b.task ?? i}`} type="button" className="plecat-rand"
              data-testid={`absenta-blocaj-${b.n ?? b.task ?? i}`}
              onClick={() => (b.n ? ctx.jumpMsg(b.n) : ctx.goTab("tablou"))}>
              <span className="vb bad">blocaj</span> {b.n ? `#${b.n} ` : ""}({b.de}): {b.text.slice(0, 120)}
            </button>
          ))}
          {summary.permisiuni.map((p) => (
            <button key={`perm-${p.id}`} type="button" data-testid={`absenta-permisiune-${p.id}`} className="plecat-rand"
              onClick={() => ctx.goTab("lucru")}>
              <span className="vb warn">permisiune{p.stare ? ` · ${p.stare}` : ""}</span> {p.handle}: {p.titlu}
            </button>
          ))}
          {summary.livrariEsuate.map((l) => (
            <button key={`liv-${l.n}-${l.handle}`} type="button" data-testid={`absenta-livrare-${l.n}-${l.handle}`}
              className="plecat-rand" onClick={() => ctx.jumpMsg(l.n)}>
              <span className="vb bad">livrare eșuată</span> #{l.n} → {l.handle}
              {l.motiv ? ` (${l.motiv})` : ""}
            </button>
          ))}
        </div>
      </details>
      <button type="button" className="ibtn plecat-x" data-testid="de-cand-ai-plecat-inchide"
        aria-label="Închide" title="Închide" onClick={inchide}><Icon name="x" className="s14" /></button>
    </section>
  );
}

type Fel = "gandire" | "actiune" | "plan" | "mesaj";
interface Linie { cheie: string; at: string; cine: string; fel: Fel; eticheta: string; text: string; diff?: string; viu?: boolean }

const FELURI: [Fel | "", string][] = [["", "Tot"], ["gandire", "Gândire"], ["actiune", "Unelte & diff"], ["plan", "Planuri"], ["mesaj", "Mesaje"]];

const eOprit = (a: AgentInstance) => a.status === "oprit" || a.status === "mort" || a.status === "eroare";

/** Textele lungi (comenzi, gândire) stau strânse; se desfac la cerere, în cutia lor cu derulare. */
function TextActivitate({ fel, text, diff }: { fel: Fel; text: string; diff?: string }) {
  const [tot, setTot] = React.useState(false);
  const comanda = fel === "actiune";
  const lung = text.length > (comanda ? 70 : 220) || text.split("\n").length > (comanda ? 1 : 3);
  return (
    <div className={fel === "gandire" ? "lucru-corp gand" : "lucru-corp"}>
      <div className={(comanda ? "cmd-linie" : "text-scurt") + (tot ? " tot" : "")}>{text}</div>
      {lung && (
        <button className="arata" aria-expanded={tot} onClick={() => setTot(!tot)}>{tot ? "Restrânge" : "Arată tot"}</button>
      )}
      {diff && <details><summary>modificarea</summary><pre className="diff-preview">{diff}</pre></details>}
    </div>
  );
}

/** O singură activitate pentru toți agenții, cea mai nouă sus: gândire, plan, unelte cu
 *  modificările lor, evenimente ACP și mesajele din canal. */
function Activitate({ ctx, detalii, faraGandire }: { ctx: ViewProps; detalii: Detalii; faraGandire: boolean }) {
  const { snap, sid } = ctx;
  const [cine, setCine] = React.useState("");
  const [fel, setFel] = React.useState<Fel | "">("");
  const [cate, setCate] = React.useState(15);
  React.useEffect(() => { setCine(""); setCate(15); }, [sid]);

  const linii: Linie[] = [];
  for (const a of snap.agents) {
    const d = detalii[a.handle];
    const gand = d?.thought || a.thought;
    if (a.turDe && !eOprit(a)) {
      linii.push({ cheie: "acum-" + a.handle, at: a.turDe, cine: a.handle, viu: true,
        fel: gand ? "gandire" : "actiune", eticheta: gand ? "gândește acum" : "în lucru",
        text: gand || a.unealta || "tur în curs" });
    }
    const plan = d?.plan?.length ? d.plan : a.plan;
    const pas = plan?.find((s) => s.status === "in_progress");
    if (pas && a.turDe) {
      linii.push({ cheie: "plan-" + a.handle, at: a.turDe, cine: a.handle, viu: true, fel: "plan",
        eticheta: `plan ${plan.filter((s) => s.status === "completed").length}/${plan.length}`, text: pas.text });
    }
    for (const t of d?.toolCalls?.length ? d.toolCalls : a.toolCalls || []) {
      linii.push({ cheie: `u-${a.handle}-${t.id}`, at: t.at, cine: a.handle, fel: "actiune",
        eticheta: t.status === "failed" ? "eșuat" : t.status === "in_progress" ? "rulează" : "unealtă",
        text: t.location ? `${t.title} — ${t.location}` : t.title,
        diff: t.diff ? `${t.diff.path}  +${t.diff.added} −${t.diff.removed}\n${t.diff.preview}` : undefined });
    }
    for (const e of d?.events?.length ? d.events : a.events || []) {
      linii.push({ cheie: `e-${a.handle}-${e.id}`, at: e.at, cine: a.handle,
        fel: e.type === "gandire" ? "gandire" : "actiune",
        eticheta: e.type === "gandire" ? "gândire" : e.type.replace(/_/g, " "), text: e.text });
    }
  }
  for (const m of snap.messages.filter((x) => snap.participants.some((p) => p.handle === x.from && p.kind !== "owner")).slice(-30)) {
    linii.push({ cheie: "m" + m.n, at: m.at, cine: m.from, fel: "mesaj", eticheta: `mesaj #${m.n}`,
      text: m.text.split("\n")[0].slice(0, 200) });
  }

  const autori = [...new Set(linii.map((l) => l.cine))].sort();
  const alese = linii.filter((l) => (!cine || l.cine === cine) && (!fel || l.fel === fel) && (!faraGandire || l.fel !== "gandire"))
    .sort((x, y) => Number(!!y.viu) - Number(!!x.viu) || String(y.at).localeCompare(String(x.at)));

  return (
    <section className="lucru-activitate" aria-label="Activitatea echipei">
      <div className="pg-sec">
        <h2>Ce lucrează echipa</h2>
        <span className="sp" />
        <select aria-label="Agentul arătat" value={cine} onChange={(e) => setCine(e.target.value)}>
          <option value="">toți agenții</option>
          {autori.map((h) => <option key={h} value={h}>{numeAfisat(snap, h)}</option>)}
        </select>
      </div>
      <div className="chips" role="group" aria-label="Felul activității">
        {FELURI.map(([id, eticheta]) => (
          <button key={id} className={`chip${fel === id ? " on" : ""}`} aria-pressed={fel === id}
            onClick={() => setFel(id)}>{eticheta}</button>
        ))}
      </div>
      {alese.slice(0, cate).map((l) => (
        <div key={l.cheie} className={"lucru-linie lucru-card " + l.fel + (l.viu ? " viu" : "")}
          style={{ "--c": colorOf(snap, l.cine) } as React.CSSProperties}>
          <div className="lucru-card-cap">
            <Avatar handle={l.cine} color={colorOf(snap, l.cine)} small />
            <button className="lucru-autor" title="Deschide agentul" onClick={() => ctx.openAgent?.(l.cine)}>{numeAfisat(snap, l.cine)}</button>
            <span className="vb">{l.eticheta}</span>
            <time className="lucru-cand">{rel(l.at)}</time>
          </div>
          <TextActivitate fel={l.fel} text={l.text} diff={l.diff} />
        </div>
      ))}
      {!alese.length && <div className="lucru-gol">Nicio activitate pe ce ai ales.</div>}
      {alese.length > cate && (
        <button className="btn lucru-invita" onClick={() => setCate(cate + 30)}>Arată mai multe ({alese.length - cate})</button>
      )}
    </section>
  );
}

/** Coloana din dreapta: scopul, rulările, progresul, documentele, subagenții. */
type Fisa = "scop" | "rulari" | "progres" | "documente" | "subagenti";

/** Fișele sesiunii: strânse într-un rând de butoane; cea aleasă se deschide dedesubt. */
function Context({ ctx }: { ctx: ViewProps }) {
  const { snap } = ctx;
  const pr = progress(snap.tasks);
  const docs = [...snap.docs].sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
  const [goalTot, setGoalTot] = React.useState(false);
  const goalLung = (snap.session.goal || "").length > 220;
  const [fisa, setFisa] = React.useState<Fisa | null>(null);
  const clasa = (f: Fisa) => "kard" + (fisa === f ? "" : " strans");
  const rulare = snap.activeRuns[0];
  const ultima = snap.runs[0];
  const picat = !!ultima?.endedAt && ultima.exitCode !== 0;
  const buton = (f: Fisa, titlu: string, val: React.ReactNode, ton = "") => (
    <button type="button" className={"fisa-b" + (fisa === f ? " on" : "") + (ton ? " " + ton : "")} aria-expanded={fisa === f}
      onClick={() => setFisa(fisa === f ? null : f)}><b>{titlu}</b> {val}</button>
  );
  return (
    <aside className="fise" aria-label="Sesiunea pe scurt">
      <div className="fise-rand">
        {buton("scop", "Scop", `${pr.done}/${pr.n} · ${pr.pct}%`)}
        {buton("rulari", "Rulează", rulare ? `${rulare.who || "extern"} · ${rulare.what || "build"}` : "nimic", rulare || snap.freeze ? "warn" : "")}
        {buton("progres", "Teste", !ultima ? "—" : !ultima.endedAt ? "în curs" : picat ? `✖ ${ultima.by}` : `✔ ${ultima.by}`, picat ? "warn" : "")}
        {buton("documente", "Documente", `${snap.docs.length}${ctx.unreadDocs.size ? ` · ${ctx.unreadDocs.size} noi` : ""}`)}
        {snap.subagents.length > 0 && buton("subagenti", "Subagenți", snap.subagents.length)}
      </div>
      <section className={clasa("scop")}>
        <div className="kard-cap"><h2>Scopul sesiunii</h2><span className="sp" />
          <button className="btn ghost sm" onClick={() => ctx.openDialog(<EditGoalDialog ctx={ctx} />)}>Editează</button></div>
        <div className={`atxt${goalLung && !goalTot ? " mdtext clamp-sm" : ""}`}>{snap.session.goal || "(nespecificat)"}</div>
        {goalLung && <button className="arata" onClick={() => setGoalTot(!goalTot)}>{goalTot ? "Restrânge" : "Arată tot"}</button>}
        <div className="note">faza: {snap.session.phase || "—"}{snap.freeze ? " · build înghețat" : ""}</div>
        <div className="bara"><i style={{ width: `${pr.pct}%` }} /></div>
        <button className="leg" onClick={() => ctx.goTab("tablou")}>{pr.done} din {pr.n} sarcini gata · {pr.pct}% →</button>
      </section>

      <section className={clasa("rulari")}>
        <div className="kard-cap"><h2>Rulează acum ({snap.activeRuns.length})</h2><span className="sp" />
          {snap.activeRuns.length > 0 && <span className="vchip warn">protecție build activă</span>}</div>
        {snap.activeRuns.map((ar, i) => (
          <div key={i} className="kard-rand-col">
            <span><span className="vb warn">{ar.what || "build"}</span> <b>{ar.who || "extern"}</b> {ar.source}
              {ar.pid ? <span className="vb">pid {ar.pid}</span> : null} <time className="note">{rel(ar.since)}</time></span>
            <code className="cmd">{ar.cmd}</code>
          </div>
        ))}
        {!snap.activeRuns.length && <div className="note">Nicio rulare în curs.</div>}
        <button className={`btn sm${snap.freeze ? " bad" : ""}`} onClick={() => ctx.openDialog(<FreezeDialog ctx={ctx} />)}>
          <Icon name={snap.freeze ? "play" : "pause"} className="s14" /> {snap.freeze ? "Deblochează build" : "Îngheață build"}</button>
      </section>

      <section className={clasa("progres")}>
        <div className="kard-cap"><h2>Progres plan &amp; rulări teste</h2></div>
        <div className="seg" role="img" aria-label={`Progres sarcini: ${pr.done} făcute, ${pr.wip} în lucru, ${pr.blk} blocate`}>
          {snap.tasks.map((t) => (
            <i key={t.id} title={`${t.id}: ${t.state}`} style={{ flex: 1 }}
              className={t.state === "facut" ? "d" : t.state === "blocaj" ? "b"
                : t.state === "in_lucru" || t.state === "reluat" ? "w" : "r"} />
          ))}
        </div>
        <div className="note">{pr.done} făcute · {pr.wip} în lucru · {pr.blk} blocate · {Math.max(0, pr.n - pr.done - pr.wip - pr.blk)} noi</div>
        {snap.runs.slice(0, 4).map((r) => (
          <div key={r.id} className="kard-rand-col">
            <span><span className={`vchip ${!r.endedAt ? "warn" : r.exitCode === 0 ? "ok" : "bad"}`}>
              {!r.endedAt ? "⏳ rulează" : r.exitCode === 0 ? "✔ exit 0" : "✖ exit " + r.exitCode}</span>
              <span className="note"> {r.by} · {r.durationS ? r.durationS.toFixed(1) + "s · " : ""}{rel(r.at)}</span></span>
            <code className="cmd">{r.command}</code>
          </div>
        ))}
        {!snap.runs.length && <div className="note">Nicio rulare prin `canal serial` încă.</div>}
      </section>

      <section className={clasa("documente")}>
        <div className="kard-cap"><h2>Ultimele documente</h2><span className="sp" />
          <button className="btn ghost sm" onClick={() => ctx.goTab("documente")}>Toate ({snap.docs.length}) →</button></div>
        {docs.slice(0, 5).map((d) => (
          <div key={d.name} className="kard-rand"
            onContextMenu={(e) => ctx.ctxMenu(e, d.name, [
              { label: "Deschide în Documente", icon: "file", fn: () => { ctx.openDoc(d.name); ctx.goTab("documente"); } },
              { label: "Copiază numele", icon: "copy", fn: () => navigator.clipboard?.writeText(d.name).then(() => ctx.toast("Copiat.")).catch(() => ctx.toast("Nu pot copia automat.")) },
            ])}>
            <button className="kard-doc" title={`${d.name} · ${kb(d.size)} · ${rel(d.mtime)} — citește în panoul lateral`}
              onClick={() => ctx.openDoc(d.name)}>
              <Icon name="file" className="s14" /><span>{d.name}</span>
              {ctx.unreadDocs.has(d.name) && <span className="vchip warn">NOU</span>}
            </button>
            <button className="ibtn" title="Copiază numele" aria-label={`Copiază numele ${d.name}`}
              onClick={() => navigator.clipboard.writeText(d.name).then(() => ctx.toast("Copiat.")).catch(() => ctx.toast("Nu pot copia automat."))}>
              <Icon name="copy" className="s14" /></button>
          </div>
        ))}
        {!docs.length && <div className="note">Niciun document atașat încă.</div>}
      </section>

      {snap.subagents.length > 0 && (
        <section className={clasa("subagenti")}>
          <div className="kard-cap"><h2>Subagenți activi ({snap.subagents.length})</h2></div>
          {snap.subagents.map((sa, i) => (
            <div key={i} className="kard-rand-col">
              <span><b>{sa.by}</b> → <b>{sa.name}</b> {sa.task && <span className="vb">{sa.task}</span>} <time className="note">{rel(sa.at)}</time></span>
              <span>{sa.files.length
                ? sa.files.map((f) => <code key={f} className="cmd">{f}</code>)
                : <span className="note">fără fișiere declarate</span>}</span>
            </div>
          ))}
        </section>
      )}
    </aside>
  );
}

export function AcumView({ ctx }: { ctx: ViewProps }) {
  const { coada } = coadaDecizii(ctx.snap, ctx.dismissed);
  const detalii = useDetalii(ctx);
  const [mod, setMod] = React.useState<"ferestre" | "flux">(() => (localStorage.getItem("canal.lucru") === "flux" ? "flux" : "ferestre"));
  const [faraGandire, setFaraGandire] = React.useState(() => localStorage.getItem("canal.faraGandire") === "1");
  const alege = (m: "ferestre" | "flux") => { setMod(m); localStorage.setItem("canal.lucru", m); };
  return (
    <div className="view on pagina lat" data-v="acum" onClick={mdClick(ctx.jumpMsg, ctx.toast)}>
      <div className="cap">
        <h1>Acum</h1>
        <span className="sub">{coada.length ? `${coada.length} ${coada.length === 1 ? "lucru te așteaptă" : "lucruri te așteaptă"}` : "ești la zi"}</span>
        <div className="seg-tabs" role="tablist" aria-label="Cum arată echipa">
          {([["ferestre", "Ferestre"], ["flux", "Flux comun"]] as const).map(([id, nume]) => (
            <button key={id} role="tab" aria-selected={mod === id} className={mod === id ? "on" : ""} onClick={() => alege(id)}>{nume}</button>
          ))}
        </div>
        <span className="sp" />
        <button className="btn ghost sm" aria-pressed={faraGandire} onClick={() => {
          setFaraGandire(!faraGandire); localStorage.setItem("canal.faraGandire", faraGandire ? "0" : "1");
        }}>{faraGandire ? "Arată gândirea" : "Ascunde gândirea"}</button>
        <OpresteTot ctx={ctx} />
      </div>
      <Context ctx={ctx} />
      <div className="lucru-grila">
        <div className="lucru-atentie">
          <DeCandAiPlecatCard key={ctx.sid} ctx={ctx} />
          <Coada ctx={ctx} />
        </div>
        <div className="lucru-principal">
          {mod === "ferestre"
            ? <Ferestre ctx={ctx} detalii={detalii} faraGandire={faraGandire} />
            : <Activitate ctx={ctx} detalii={detalii} faraGandire={faraGandire} />}
        </div>
      </div>
    </div>
  );
}
