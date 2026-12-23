import React from "react";
import type { ViewProps } from "../components/context";
import type { BrainstormItem } from "../api/types";
import { PHASES_BRAINSTORM } from "../api/types";
import { Avatar, Icon, colorOf, mdClick } from "../components/ui";
import { md, rel } from "../lib/md";
import { AsistentBs } from "./AsistentBs";

/* 🧠 Brainstorming — un singur rând fix (#96, după brainstorming #3): titlu · fază cu puncte de
   progres · depuneri · buton de avansare. Problema, constrângerile, criteriile și contorul stau în
   zona derulabilă, pliabile de owner (alegerea se ține minte) și deschise dintr-un click din rând.
   Propunerile sunt rânduri compacte; contraargumentele, steelman-urile și schimbările de poziție
   stau sub ținta lor. Fazele stricte, runda oarbă, raportul minoritar, predicțiile și calibrarea
   rămân neschimbate: nicio funcție nu se pierde (regula owner-ului #292). */

const TYPE_LABEL: Record<string, string> = {
  propunere: "💡 propunere", contraargument: "⚔ contraargument", steelman: "🛡 steelman",
  hibrid: "🧬 hibrid", sinteza: "🧩 sinteză", raport_minoritar: "🗣 raport minoritar",
  experiment: "🧪 experiment", premortem: "⚰ premortem", pozitie_schimbata: "🔄 poziție schimbată",
};

const CLS_TIP: Record<string, string> = {
  contraargument: "bad", raport_minoritar: "warn", hibrid: "ok", sinteza: "aub", pozitie_schimbata: "warn",
};

const CONTOR: Record<string, (n: number) => string> = {
  propuneri: (n) => (n === 1 ? "propunere" : "propuneri"),
  contraargumente: (n) => (n === 1 ? "contraargument" : "contraargumente"),
  hibrizi: (n) => (n === 1 ? "hibrid" : "hibrizi"),
  rapoarte_minoritare: (n) => (n === 1 ? "raport minoritar" : "rapoarte minoritare"),
  pozitii_schimbate: (n) => (n === 1 ? "poziție schimbată" : "poziții schimbate"),
  familii: (n) => (n === 1 ? "familie" : "familii"),
};

/** În runda oarbă owner-ul depune doar propuneri; după dezvăluire, orice tip de element. */
const tipuriDupăFaza = (faza: string): string[] =>
  faza === "generare" ? ["propunere"] : Object.keys(TYPE_LABEL);

const primaLinie = (text: string): string =>
  (text.trim().split("\n")[0] || "").replace(/[*_`#>]+/g, " ").replace(/\s+/g, " ").trim();

/** Ținta unui element: cea declarată sau, la schimbările de poziție, «La #n» din text. */
function tintaDe(i: BrainstormItem): number | undefined {
  if (i.target != null) return i.target;
  if (i.type === "pozitie_schimbata") {
    const m = /^\s*\**\s*La\s+#(\d+)/i.exec(i.text || "");
    if (m) return +m[1];
  }
  return undefined;
}

const cheieProblema = (sid: string) => `canal.bs.problema.${sid}`;

/** Contraargument din dialog (pattern openDlg): steelman-first în descriere. */
function CounterArgumentDialog({ ctx, bsId, target }: {
  ctx: ViewProps; bsId: number; target: number;
}) {
  const [text, setText] = React.useState("");
  const [evidence, setEvidence] = React.useState("");
  return (
    <div>
      <h3>Contraargument la #{target}</h3>
      <p className="ddesc">Steelman întâi: formulează cel mai puternic argument al adversarului, abia apoi atacul.</p>
      <div className="dbody">
        <div className="frow2">
          <label>Contraargumentul tău</label>
          <textarea rows={3} value={text} autoFocus onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="frow2">
          <label>Dovadă care te-ar convinge de contrariu (opțional)</label>
          <input type="text" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
        </div>
      </div>
      <div className="dfoot">
        <button className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button className="btn pri" disabled={!text.trim()} onClick={() => ctx.act(async () => {
          await ctx.api.brainstormAddItem(ctx.sid, bsId, "contraargument", text.trim(), target, evidence || undefined);
          ctx.closeDialog();
        }, "Contraargument publicat în brainstorming.")}>Publică contraargumentul</button>
      </div>
    </div>
  );
}

export function BrainstormView({ ctx }: { ctx: ViewProps }) {
  const { snap, sid } = ctx;
  const bs = snap.brainstorm;
  const [title, setTitle] = React.useState("");
  const [problem, setProblem] = React.useState("");
  const [constraints, setConstraints] = React.useState("");
  const [criteria, setCriteria] = React.useState("");
  const [itemType, setItemType] = React.useState("propunere");
  const [itemText, setItemText] = React.useState("");
  const [itemTarget, setItemTarget] = React.useState("");
  const [evidence, setEvidence] = React.useState("");
  const [decision, setDecision] = React.useState("");
  const [problemaTot, setProblemaTot] = React.useState(false);
  const [autor, setAutor] = React.useState("");
  const [tip, setTip] = React.useState("");
  const [deschise, setDeschise] = React.useState<Set<number>>(() => new Set());
  const [formular, setFormular] = React.useState(false);
  const [confirmaAvans, setConfirmaAvans] = React.useState(false);
  const [decizieDeschisa, setDecizieDeschisa] = React.useState(false);
  const [problemaDeschisa, setProblemaDeschisa] = React.useState(
    () => localStorage.getItem(cheieProblema(sid)) !== "0");
  const [nou, setNou] = React.useState(false);
  const menuRef = React.useRef<HTMLDetailsElement>(null);

  // meniul «···» din rândul fix se închide la clic în afara lui
  React.useEffect(() => {
    const inchide = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) menuRef.current.open = false;
    };
    document.addEventListener("mousedown", inchide);
    return () => document.removeEventListener("mousedown", inchide);
  }, []);

  // decizia se deschide singură abia când se ajunge la sinteză
  React.useEffect(() => {
    if (bs && (bs.phase === "sinteza" || bs.phase === "decizie")) setDecizieDeschisa(true);
  }, [bs?.phase, bs]);

  // a doua confirmare la avansare expiră dacă owner-ul nu o dă
  React.useEffect(() => {
    if (!confirmaAvans) return;
    const t = window.setTimeout(() => setConfirmaAvans(false), 6000);
    return () => window.clearTimeout(t);
  }, [confirmaAvans]);

  if (!bs || bs.phase === "inchis" && nou) {
    return (
      <div className="view on" data-v="brainstorm">
        <details className="panel" open>
          <summary><span className="lbl"><Icon name="bulb" className="s14" />Brainstorming nou</span><Icon name="chd" className="s14 chev" /></summary>
          <div className="pbody">
            <p style={{ fontSize: 14, color: "var(--dim)", margin: "0 0 8px" }}>
              Dezacord structurat, nu consens rapid: rundă oarbă cu propuneri sigilate, cartografiere pe familii,
              atac cu contraargumente și steelman, raport minoritar păstrat în memorie.</p>
            <div className="row"><input className="inp" placeholder="Titlu" style={{ flex: 1 }} value={title}
              onChange={(e) => setTitle(e.target.value)} /></div>
            <div className="row"><textarea rows={2} placeholder="Problema…" style={{ width: "100%", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}
              value={problem} onChange={(e) => setProblem(e.target.value)} /></div>
            <div className="row">
              <input className="inp" placeholder="Constrângeri" style={{ flex: 1 }} value={constraints} onChange={(e) => setConstraints(e.target.value)} />
              <input className="inp" placeholder="Criterii de decizie" style={{ flex: 1 }} value={criteria} onChange={(e) => setCriteria(e.target.value)} />
            </div>
            <div className="row">
              <button className="btn pri" disabled={!title.trim()} onClick={() => ctx.act(
                () => ctx.api.brainstormCreate(sid, title.trim(), problem, constraints, criteria),
                "Brainstorming pornit — faza de încadrare.")}>🧠 Pornește brainstormingul</button>
            </div>
            {snap.brainstorms.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div className="lbl">Anterioare</div>
                {snap.brainstorms.map((b) => (
                  <div key={b.id} className="item"><div className="itmain">
                    <div className="ithead"><b>{b.title}</b><span className="vb">{b.phase}</span><time>{rel(b.at)}</time></div>
                  </div></div>
                ))}
              </div>
            )}
          </div>
        </details>
      </div>
    );
  }

  const phaseIdx = PHASES_BRAINSTORM.indexOf(bs.phase as never);
  const nextPhase = PHASES_BRAINSTORM[phaseIdx + 1];
  const inchis = bs.phase === "inchis";
  const sealed = bs.items.filter((i) => i.sealed && !i.text);
  const families = [...new Set(bs.items.map((i) => i.family).filter(Boolean))] as string[];
  const revealed = bs.items.filter((i) => i.text);
  const synthesis = revealed.filter((i) => i.type === "sinteza");

  const atasateDe = (id: number) => revealed.filter((i) => tintaDe(i) === id && i.id !== id);
  // toți urmașii unui element, la orice adâncime; lista de vizitați oprește un cerc de ținte
  const urmasii = (id: number, vazuti: Set<number> = new Set([id])): BrainstormItem[] =>
    atasateDe(id).filter((a) => !vazuti.has(a.id))
      .flatMap((a) => { const v = new Set(vazuti).add(a.id); return [a, ...urmasii(a.id, v)]; });
  // rădăcinile sunt elementele fără o țintă vizibilă; restul stau sub ele. Un element care nu
  // ajunge la nicio rădăcină (un cerc de ținte) devine el însuși rând principal, ca să nu dispară
  const principal: BrainstormItem[] = [];
  const atins = new Set<number>();
  const adaugaRadacina = (r: BrainstormItem) => {
    principal.push(r);
    for (const d of urmasii(r.id)) atins.add(d.id);
  };
  for (const i of revealed) {
    const t = tintaDe(i);
    if (!(t != null && t !== i.id && revealed.some((p) => p.id === t))) adaugaRadacina(i);
  }
  for (const i of revealed) if (!atins.has(i.id) && !principal.includes(i)) adaugaRadacina(i);
  const trece = (i: BrainstormItem) => (!autor || i.author === autor) && (!tip || i.type === tip);
  // la un filtru, rândul rămâne vizibil și când doar un răspuns de-al lui trece filtrul,
  // ca răspunsul să aibă unde să stea
  const vizibile = principal.filter((p) => trece(p) || urmasii(p.id).some(trece));
  const toateDeschise = vizibile.length > 0
    && vizibile.every((p) => [p, ...urmasii(p.id)].every((x) => deschise.has(x.id)));
  const comuta = (id: number) => setDeschise((prev) => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const extindeTot = () => {
    if (toateDeschise) { setDeschise(new Set()); return; }
    const all = new Set<number>();
    for (const p of vizibile) {
      all.add(p.id);
      for (const a of urmasii(p.id)) all.add(a.id);
    }
    setDeschise(all);
  };

  const schimbaProblema = (deschis: boolean, deruleaza = false) => {
    setProblemaDeschisa(deschis);
    try { localStorage.setItem(cheieProblema(sid), deschis ? "1" : "0"); }
    catch { /* stocarea nu e disponibilă: alegerea nu se ține minte */ }
    if (deschis && deruleaza) {
      requestAnimationFrame(() => document.getElementById("bs-problema")?.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
  };

  // ── avansarea în fază ──
  const dep = bs.depuneri;
  const laGenerare = bs.phase === "generare";
  const lipsescNume = dep?.lipsesc?.length ? dep.lipsesc.join(", ") : "";
  const depuneriIncomplete = laGenerare && !!dep
    && (!!dep.lipsesc?.length || (dep.depus == null && dep.depuse < dep.asteptate));
  const depusi = dep?.depus != null ? (dep.depus?.length ?? dep.depuse) : dep?.depuse;
  const pas = bs.pasUrmator ?? (nextPhase && !inchis
    ? { actiune: "faza" as const, faza: nextPhase, eticheta: `Avansează la ${nextPhase}` } : null);
  const avanseaza = () => {
    if (!pas) return;
    if (pas.actiune === "decide") {
      setDecizieDeschisa(true);
      requestAnimationFrame(() => document.getElementById("bs-decizie")?.scrollIntoView({ behavior: "smooth", block: "start" }));
      return;
    }
    // la generare, avansarea dezvăluie runda oarbă: nu se face peste cineva care n-a depus, fără a doua confirmare
    if (depuneriIncomplete && !confirmaAvans) { setConfirmaAvans(true); return; }
    setConfirmaAvans(false);
    ctx.act(() => ctx.api.brainstormAdvance(sid, bs.id, pas.faza), pas.eticheta);
  };

  const autori = [...new Set(revealed.map((i) => i.author))];
  const autoriSigilati = [...new Set(sealed.map((i) => i.author))]
    .map((a) => `${a} ×${sealed.filter((i) => i.author === a).length}`).join(" · ");
  const tipuri = [...new Set(revealed.map((i) => i.type))];
  const problemaLunga = (bs.problem || "").length > 420;
  const contor = (Object.entries(bs.counter || {}) as [string, unknown][])
    .filter(([k, v]) => CONTOR[k] && typeof v === "number" && v > 0);

  const rand = (i: BrainstormItem, copil: boolean, drum: Set<number>): React.ReactNode => {
    const open = deschise.has(i.id);
    // răspunsurile stau sub ținta lor la orice adâncime; la filtru, un răspuns care nu trece
    // rămâne doar dacă duce mai departe unul care trece, ca firul să nu se piardă
    const atas = atasateDe(i.id).filter((a) => !drum.has(a.id) && (trece(a) || urmasii(a.id).some(trece)));
    const t = tintaDe(i);
    return (
      <div key={i.id} className={"bs-row" + (copil ? " copil" : "")} data-id={i.id}>
        <button className="bs-row-head" aria-expanded={open} onClick={() => comuta(i.id)}
          title={copil ? `${TYPE_LABEL[i.type] || i.type} la #${t}` : undefined}>
          <Avatar handle={i.author} color={colorOf(snap, i.author)} small />
          <span className={"vchip " + (CLS_TIP[i.type] || "")}>{TYPE_LABEL[i.type] || i.type}</span>
          <b className="mono">#{i.id}</b>
          <span className="bs-first">{primaLinie(i.text)}</span>
          {!open && atas.length > 0 && (
            <span className="vb" title={atas.map((a) => `#${a.id} ${TYPE_LABEL[a.type] || a.type}`).join("\n")}>
              {atas.length} {atas.length === 1 ? "răspuns" : "răspunsuri"}
            </span>
          )}
          <Icon name="chr" className="s14 bs-chev" />
        </button>
        {open && (
          <div className="bs-row-body">
            <div className="bs-meta">
              {t != null && <span>→ #{t}</span>}
              {i.parents?.length ? <span>genealogie: din {i.parents.map((p) => "#" + p).join(" + ")}</span> : null}
              {i.family && <span>{i.family}</span>}
              {i.at && <time>{rel(i.at)}</time>}
            </div>
            <div className="atxt mdtext" dangerouslySetInnerHTML={{ __html: md(i.text, false, true) }} />
            {i.convictionEvidence && (
              <div className="bs-note" style={{ marginTop: 4, fontSize: 13 }}>
                Dovadă care m-ar convinge: {i.convictionEvidence}
              </div>
            )}
            {i.type === "propunere" && !inchis && (
              <div className="acard-act">
                <span className="note">genealogie: {i.family ? i.family : i.parents?.length ? "din " + i.parents.map((p) => "#" + p).join(" + ") : "rădăcină"}</span>
                <button className="btn ghost" style={{ marginLeft: "auto" }}
                  onClick={() => ctx.openDialog(<CounterArgumentDialog ctx={ctx} bsId={bs.id} target={i.id} />)}>
                  Atacă constructiv</button>
              </div>
            )}
          </div>
        )}
        {atas.map((a) => rand(a, true, new Set(drum).add(i.id)))}
      </div>
    );
  };

  // doi agenți au putut deschide fiecare câte un brainstorming: agenții lucrează în cel mai nou, tu îl vezi pe el
  const altele = snap.brainstorms.filter((b) => b.phase !== "inchis" && b.id !== bs.id);

  return (
    <div className="view on" data-v="brainstorm" onClick={mdClick(ctx.jumpMsg, ctx.toast)}
      style={{ overflow: "visible" }}>
      {altele.length > 0 && !inchis && (
        <div className="bs-dubla" role="alert" style={{ margin: "8px 12px", padding: "8px 12px", borderRadius: 10,
          border: "1px solid var(--warn)", background: "var(--warn-soft)", fontSize: 13 }}>
          <b>Mai sunt deschise {altele.length === 1 ? "încă un brainstorming" : `încă ${altele.length} brainstorminguri`}.</b>{" "}
          Agenții lucrează în cel mai nou (#{bs.id}); ce au depus în celelalte nu apare aici. Unifică-le sau închide-le.
          {altele.map((b) => (
            <div key={b.id} className="row" style={{ marginTop: 6, alignItems: "center" }}>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>#{b.id} «{b.title}» ({b.phase})</span>
              <button className="btn" title={`Mută contribuțiile lui #${b.id} în #${bs.id} și închide #${b.id}`}
                onClick={() => ctx.act(() => ctx.api.brainstormMerge(sid, b.id, bs.id), `#${b.id} unificat în #${bs.id}.`)}>
                Unifică în #{bs.id}</button>
              <button className="btn" title="Îl închide fără decizie; contribuțiile rămân consultabile"
                onClick={() => ctx.act(() => ctx.api.brainstormAbandon(sid, b.id, "duplicat"), `#${b.id} închis fără decizie.`)}>
                Închide #{b.id}</button>
            </div>
          ))}
        </div>
      )}
      {/* ── rândul fix: singurul care nu derulează ── */}
      <div className="bs-bar" role="region" aria-label="Brainstorming">
        <h1><Icon name="bulb" className="s20" />Idei</h1>
        <b className="bs-bar-title" title={bs.title}>{bs.title}</b>
        <span className={"bs-faza bs-faza-nr" + (inchis ? " inchis" : "")}
          title={PHASES_BRAINSTORM.map((ph, i) => `${i + 1}. ${ph}`).join("\n")}>
          <span className="bs-dots" aria-hidden="true">
            {PHASES_BRAINSTORM.map((ph, i) => (
              <i key={ph} className={i < phaseIdx ? "done" : i === phaseIdx ? "cur" : ""} />
            ))}
          </span>
          {phaseIdx + 1}/{PHASES_BRAINSTORM.length} · {bs.phase}
        </span>
        {dep && (
          <span className="bs-faza"
            title={[dep.depus?.length ? `au depus: ${dep.depus.join(", ")}` : "",
              dep.lipsesc?.length ? `lipsesc: ${dep.lipsesc.join(", ")}` : ""].filter(Boolean).join("\n")}>
            {depusi}/{dep.asteptate} au depus
          </span>
        )}
        <button className="ibtn" aria-pressed={problemaDeschisa} aria-label="Arată sau ascunde problema"
          title={problemaDeschisa ? "Ascunde problema" : "Arată problema: derulează la ea"}
          onClick={() => schimbaProblema(!problemaDeschisa, true)}>
          <Icon name="file" />
        </button>
        {laGenerare && (
          <details className="bs-menu" ref={menuRef}>
            <summary title="Mai multe opțiuni" aria-label="Mai multe opțiuni"><Icon name="dots" /></summary>
            <div className="bs-menu-body">
              <label className="bs-meniu-label" title="Când au depus toți participanții, propunerile se dezvăluie singure">
                <input type="checkbox" checked={Boolean(bs.auto)}
                  onChange={(e) => ctx.act(() => ctx.api.brainstormAuto(sid, bs.id, e.target.checked),
                    e.target.checked ? "Dezvăluire automată pornită." : "Dezvăluire automată oprită.")} />
                dezvăluire automată
              </label>
            </div>
          </details>
        )}
        {inchis ? (
          <button className="btn pri" onClick={() => setNou(true)}><span>🧠 Brainstorming nou</span></button>
        ) : pas ? (
          <button className={"btn pri" + (confirmaAvans ? " confirming" : "")}
            title={depuneriIncomplete ? "Nu au depus toți participanții: prima apăsare doar întreabă" : "Fazele se succed strict"}
            onClick={avanseaza}>
            <span>{confirmaAvans
              ? `Nu au depus toți (${lipsescNume || `${dep?.depuse} din ${dep?.asteptate}`}). Avansezi oricum?`
              : `▶ ${pas.eticheta}`}</span>
          </button>
        ) : null}
      </div>

      <ol className="stepper" aria-label="Fazele brainstormingului">
        {PHASES_BRAINSTORM.map((ph, i) => (
          <li key={ph} aria-current={i === phaseIdx ? "step" : undefined}
            className={"step-p" + (i < phaseIdx ? " done" : i === phaseIdx ? " cur" : "")}>{ph}</li>
        ))}
      </ol>

      {bs.decision && (
        <div className="atxt bs-decizie" role="status">
          <Icon name="check" className="s14" />Decizie: {bs.decision}
        </div>
      )}

      {/* ── problema: în zona derulabilă, pliabilă, deschisă implicit ── */}
      <details className="panel bs-problema" id="bs-problema" open={problemaDeschisa}
        onToggle={(e) => {
          const deschis = e.currentTarget.open;
          if (deschis !== problemaDeschisa) schimbaProblema(deschis);
        }}>
        <summary className="bs-trunch">
          <span className="lbl"><Icon name="file" className="s14" />Problema</span>
          <span className="cnt">cu constrângerile, criteriile și traseul</span>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody">
          <div className={"atxt mdtext" + (problemaLunga && !problemaTot ? " clamp-sm" : "")}
            dangerouslySetInnerHTML={{ __html: md(bs.problem || "(fără descriere a problemei)", false, true) }} />
          {problemaLunga && (
            <button className="btn ghost sm" onClick={() => setProblemaTot(!problemaTot)}>
              {problemaTot ? "▴ Mai puțin" : "⋯ Arată tot"}
            </button>
          )}
          {(bs.constraints || bs.criteria) && (
            <div className="atxt" style={{ color: "var(--dim)", fontSize: 13, marginTop: 4 }}>
              {bs.constraints && <>Constrângeri: {bs.constraints} </>}
              {bs.criteria && <>· Criterii: {bs.criteria}</>}
            </div>
          )}
          <div className="bs-traseu" aria-label="Traseul brainstormingului">
            Traseu: {PHASES_BRAINSTORM.map((ph, i) => (
              <React.Fragment key={ph}>
                {i > 0 && " → "}
                <b className={i < phaseIdx ? "gata" : i === phaseIdx ? "acum" : ""}>{ph}</b>
              </React.Fragment>
            ))}
          </div>
          <div className="bs-chips">
            {bs.anonymous && <span className="vb warn">anonim</span>}
            {bs.threshold != null && <span className="vb">prag sigilare {bs.threshold}</span>}
            {contor.map(([k, v]) => <span key={k} className="vb">{v as number} {CONTOR[k](v as number)}</span>)}
          </div>
        </div>
      </details>

      {/* ── runda oarbă: un singur rând, cu lista de id-uri pliabilă ── */}
      {sealed.length > 0 && (
        <details className="panel">
          <summary className="bs-trunch">
            <span className="lbl"><Icon name="lock" className="s14" />Rundă oarbă: {sealed.length} {sealed.length === 1 ? "propunere sigilată" : "propuneri sigilate"}</span>
            <span className="cnt" title={`${autoriSigilati ? `${autoriSigilati} · ` : ""}se dezvăluie simultan la ieșirea din generare`}>{autoriSigilati ? `${autoriSigilati} · ` : ""}se dezvăluie simultan la ieșirea din generare</span>
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody bs-chips">
            <span className="bs-note">Textul apare la dezvăluire, ca nimeni să nu ancoreze pe ceilalți.</span>
            {sealed.map((i) => (
              <span key={i.id} className="vb"
                title={bs.anonymous ? "Autorul e ascuns până după atac" : `Propunere #${i.id} de ${i.author}`}>
                #{i.id}{bs.anonymous ? "" : ` · ${i.author}`}
              </span>
            ))}
          </div>
        </details>
      )}

      {!inchis && ["cartografiere", "atac", "polenizare", "sinteza", "decizie"].includes(bs.phase) && (
        <AsistentBs ctx={ctx} bid={bs.id}
          onDecizie={(text) => { setDecision(text); setDecizieDeschisa(true); }} />
      )}

      {/* ── propuneri & itemi: rânduri compacte, cu filtre ── */}
      <details className="panel" open>
        <summary className="bs-trunch">
          <span className="lbl"><Icon name="bulb" className="s14" />Propuneri &amp; itemi ({revealed.length})</span>
          <span className="cnt" title={families.length > 0 ? `familii: ${families.join(", ")}` : "fără familii încă"}>{families.length > 0 ? `familii: ${families.join(", ")}` : "fără familii încă"}</span>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody">
          <div className="bs-lista-hd">
            <Icon name="filter" className="s14" />
            <select aria-label="Filtru pe autor" value={autor} onChange={(e) => setAutor(e.target.value)}>
              <option value="">toți autorii</option>
              {autori.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
            <select aria-label="Filtru pe tip" value={tip} onChange={(e) => setTip(e.target.value)}>
              <option value="">toate tipurile</option>
              {tipuri.map((t) => <option key={t} value={t}>{TYPE_LABEL[t] || t}</option>)}
            </select>
            <span className="cnt">{autor || tip ? `${vizibile.length} din ${principal.length} afișate` : `${principal.length} rânduri`}</span>
            <span style={{ flex: 1 }} />
            <button className="btn sm" onClick={extindeTot} disabled={vizibile.length === 0}>
              {toateDeschise ? "▴ Strânge tot" : "▾ Extinde tot"}
            </button>
            {!inchis && !formular && (
              <button className="btn sm pri" onClick={() => setFormular(true)}>
                <Icon name="plus" className="s14" />Adaugă
              </button>
            )}
          </div>

          {!inchis && formular && (
            <details className="panel bs-formular" open>
              <summary>
                <span className="lbl"><Icon name="plus" className="s14" />Element nou</span>
                <span className="cnt">{laGenerare ? "în runda oarbă se depun doar propuneri" : "orice tip de element"}</span>
                <button className="btn ghost sm" onClick={(e) => { e.preventDefault(); setFormular(false); }}>Anulează</button>
              </summary>
              <div className="pbody">
                <div className="row">
                  <select aria-label="Tipul elementului" value={itemType} onChange={(e) => setItemType(e.target.value)}>
                    {tipuriDupăFaza(bs.phase).map((k) => <option key={k} value={k}>{TYPE_LABEL[k]}</option>)}
                  </select>
                  {["contraargument", "steelman"].includes(itemType) && (
                    <input className="inp" placeholder="ținta #id" style={{ width: 110 }} value={itemTarget}
                      onChange={(e) => setItemTarget(e.target.value)} />
                  )}
                </div>
                <div className="row">
                  <textarea rows={3} placeholder="Textul elementului…"
                    style={{ width: "100%", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}
                    value={itemText} onChange={(e) => setItemText(e.target.value)} />
                </div>
                <div className="row">
                  <input className="inp" placeholder="Dovadă care te-ar convinge de contrariu (obligatorie la raport minoritar)"
                    style={{ flex: 1 }} value={evidence} onChange={(e) => setEvidence(e.target.value)} />
                  <button className="btn pri" disabled={!itemText.trim()} onClick={() => ctx.act(async () => {
                    await ctx.api.brainstormAddItem(sid, bs.id, itemType, itemText.trim(),
                      itemTarget ? +itemTarget.replace("#", "") : undefined, evidence || undefined);
                    setItemText(""); setEvidence(""); setFormular(false);
                  }, "Item adăugat.")}>Adaugă</button>
                </div>
              </div>
            </details>
          )}

          {vizibile.map((i) => rand(i, false, new Set()))}
          {!vizibile.length && (
            <div style={{ color: "var(--dim)", fontSize: 14 }}>
              {principal.length ? "Niciun element pe filtrele alese." : "Niciun item dezvăluit încă."}
            </div>
          )}
        </div>
      </details>

      {/* ── sinteza de ne-autor ── */}
      <details className="panel">
        <summary>
          <span className="lbl"><Icon name="chat" className="s14" />Sinteză de ne-autor</span>
          <span className="cnt">{synthesis.length ? `${synthesis.length} sinteze` : "încă nimic"}</span>
          <Icon name="chd" className="s14 chev" />
        </summary>
        <div className="pbody">
          {synthesis.map((i) => (
            <div key={i.id} className="cmt">
              <div className="ch"><b style={{ "--c": colorOf(snap, i.author) } as React.CSSProperties}>{i.author}</b>· sinteza de ne-autor · <time>{rel(i.at)}</time></div>
              <div className="cc">{i.text}</div>
            </div>
          ))}
          {!synthesis.length && (
            <div style={{ color: "var(--dim)", fontSize: 13.5 }}>
              Sinteza se scrie la faza de sinteză, de către un participant care nu e autorul variantei câștigătoare.</div>
          )}
        </div>
      </details>

      {/* ── predicții & calibrare (doar cu date) ── */}
      {(bs.predictions.length > 0 || bs.calibration.length > 0) && (
        <details className="panel" open>
          <summary>
            <span className="lbl">Predicții &amp; calibrare</span>
            <span className="cnt">{bs.predictions.length} deschise</span>
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody">
            {bs.predictions.map((p) => (
              <div key={p.id} className="acard">
                <div className="acard-h">
                  <Avatar handle={p.author} color={colorOf(snap, p.author)} small />
                  <b className="actor" style={{ "--c": colorOf(snap, p.author) } as React.CSSProperties}>{p.author}</b>
                  <span className="vchip warn">{Math.round(p.probability * 100)}%</span>
                  <span className="note">termen {p.due}</span>
                </div>
                <div className="atxt">{p.text}</div>
              </div>
            ))}
            {bs.calibration.length > 0 && (
              <table className="mx" style={{ marginTop: 10 }}>
                <thead><tr><th>Autor</th><th>Punctate</th><th>Brier ↓</th><th>Prob. medie</th><th>Frecvență reală</th></tr></thead>
                <tbody>
                  {bs.calibration.map((c) => (
                    <tr key={c.author}>
                      <td style={{ color: colorOf(snap, c.author), fontWeight: 600 }}>{c.author}</td>
                      <td>{c.scored}</td><td>{c.brier.toFixed(3)}</td>
                      <td>{c.avgProb != null ? Math.round(c.avgProb * 100) + "%" : "—"}</td>
                      <td>{c.realFreq != null ? Math.round(c.realFreq * 100) + "%" : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </details>
      )}

      {/* ── decizia owner-ului: pliată până la sinteză ── */}
      {!inchis && (
        <details className="panel" id="bs-decizie" open={decizieDeschisa}
          onToggle={(e) => setDecizieDeschisa(e.currentTarget.open)}>
          <summary>
            <span className="lbl"><Icon name="check" className="s14" />Decizia owner-ului</span>
            {!decizieDeschisa && <span className="cnt">pliată până la sinteză</span>}
            <Icon name="chd" className="s14 chev" />
          </summary>
          <div className="pbody">
            <p style={{ fontSize: 13.5, color: "var(--dim)", margin: "0 0 8px" }}>
              Decizia se scrie în memoria de proiect împreună cu rapoartele minoritare —
              dezacordul nu se șterge, se păstrează cu dovada care l-ar răsturna.</p>
            <div className="row">
              <textarea rows={3} placeholder="Decizia + motivul…" style={{ width: "100%", background: "var(--panel2)", border: "1px solid var(--line)", borderRadius: 8, padding: 8 }}
                value={decision} onChange={(e) => setDecision(e.target.value)} />
            </div>
            <button className="btn pri" disabled={!decision.trim()}
              onClick={() => ctx.act(async () => {
                await ctx.api.brainstormDecide(sid, bs.id, decision.trim());
                setDecision("");
              }, "Decizie înregistrată în memorie.")}>⚖ Decide și închide</button>
          </div>
        </details>
      )}
    </div>
  );
}
