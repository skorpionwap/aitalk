import { useOcupat } from "../lib/ciorne";
import React from "react";
import type { ViewProps } from "../components/context";
import type { BrainstormItem } from "../api/types";
import { PHASES_BRAINSTORM } from "../api/types";
import { Avatar, Icon, colorOf, mdClick } from "../components/ui";
import { md, rel } from "../lib/md";
import { AsistentBs } from "./AsistentBs";
import { BrainstormDecizieModal } from "./BrainstormDecizieModal";
import { NewTaskDialog } from "../components/Dialogs";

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

/** În runda oarbă owner-ul depune doar propuneri; după dezvăluire, orice alt tip de element
 *  (nucleul nu mai primește propuneri noi după dezvăluire). */
const inRundaOarba = (faza: string) => faza === "incadrare" || faza === "generare";
const tipuriDupăFaza = (faza: string): string[] =>
  inRundaOarba(faza) ? ["propunere"] : Object.keys(TYPE_LABEL).filter((t) => t !== "propunere");

/** Ce urmează după fiecare fază, spus lângă fazele brainstormingului. */
const URMEAZA: Record<string, string> = {
  incadrare: "se deschide runda oarbă: fiecare depune fără să-i vadă pe ceilalți",
  generare: "toate propunerile sigilate se dezvăluie deodată",
  cartografiere: "începe atacul: contraargumente și apărări",
  atac: "ideile se pot combina în variante hibride",
  polenizare: "un participant care nu e autor scrie sinteza",
  sinteza: "decizi tu și închizi",
  decizie: "decizia intră în memoria proiectului",
};

const citesteCiorna = (cheie: string): string => {
  try { return localStorage.getItem(cheie) || ""; } catch { return ""; }
};

/** Text care nu se pierde la schimbarea paginii sau la repornire: se ține în localStorage, pe cheie. */
function useCiorna(cheie: string): [string, (v: string) => void] {
  const [stare, setStare] = React.useState(() => ({ cheie, v: citesteCiorna(cheie) }));
  const v = stare.cheie === cheie ? stare.v : citesteCiorna(cheie);
  const scrie = React.useCallback((nou: string) => {
    setStare({ cheie, v: nou });
    try {
      if (nou) localStorage.setItem(cheie, nou); else localStorage.removeItem(cheie);
    } catch { /* stocarea nu e disponibilă: ciorna ține doar cât pagina */ }
  }, [cheie]);
  return [v, scrie];
}

/** Elementul în lucru din formularul «Adaugă». */
interface ElementNou { tip: string; text: string; tinta: string; parinti: string; dovada: string }
const ELEMENT_GOL: ElementNou = { tip: "", text: "", tinta: "", parinti: "", dovada: "" };

function citesteElement(brut: string): ElementNou {
  if (!brut) return ELEMENT_GOL;
  try { return { ...ELEMENT_GOL, ...(JSON.parse(brut) as Partial<ElementNou>) }; }
  catch { return ELEMENT_GOL; }
}

/** «#1, #2» → [1, 2] */
const numere = (text: string): number[] => [...new Set((text.match(/\d+/g) || []).map(Number))];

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
  const [, odata] = useOcupat();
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
        <button className="btn pri" disabled={!text.trim()} onClick={() => odata(() => ctx.act(async () => {
          await ctx.api.brainstormAddItem(ctx.sid, bsId, "contraargument", text.trim(), target, evidence || undefined);
          ctx.closeDialog();
        }, "Contraargument publicat în brainstorming."))}>Publică contraargumentul</button>
      </div>
    </div>
  );
}

export function BrainstormView({ ctx }: { ctx: ViewProps }) {
  const [, odata] = useOcupat();
  const { snap, sid } = ctx;
  const bs = snap.brainstorm;
  const [title, setTitle] = React.useState("");
  const [problem, setProblem] = React.useState("");
  const [constraints, setConstraints] = React.useState("");
  const [criteria, setCriteria] = React.useState("");
  const [level, setLevel] = React.useState<"complet" | "minimal">("complet");
  const [threshold, setThreshold] = React.useState<"mare" | "mic">("mare");
  const [anonymous, setAnonymous] = React.useState(false);
  const cheieElement = `canal.bs.element.${sid}.${bs?.id ?? 0}`;
  const [elementBrut, scrieElement] = useCiorna(cheieElement);
  const element = citesteElement(elementBrut);
  const schimbaElement = (p: Partial<ElementNou>) => scrieElement(JSON.stringify({ ...element, ...p }));
  const [mesajFir, setMesajFir] = useCiorna(`canal.bs.fir.${sid}.${bs?.id ?? 0}`);
  const [decision, setDecision] = useCiorna(`canal.bs.decizie.${sid}.${bs?.id ?? 0}`);
  const [faraContra, setFaraContra] = React.useState(false);
  const [confirmaInchidere, setConfirmaInchidere] = React.useState(false);
  const radacina = React.useRef<HTMLDivElement>(null);
  const lipit = React.useRef<HTMLDivElement>(null);
  const ideeCurenta = React.useRef(-1);
  const comenzi = React.useRef<{ avanseaza: () => void; pas: (d: number) => void }>({ avanseaza: () => {}, pas: () => {} });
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
  // «Brainstorming nou» ține doar pentru brainstormingul pe care l-ai avut în față când ai apăsat
  React.useEffect(() => {
    setNou(false); setFaraContra(false); setConfirmaInchidere(false); ideeCurenta.current = -1;
    // un element început și netrimis își redeschide formularul
    setFormular(!!citesteElement(citesteCiorna(cheieElement)).text);
  }, [sid, bs?.id, cheieElement]);

  React.useEffect(() => {
    if (!confirmaInchidere) return;
    const t = window.setTimeout(() => setConfirmaInchidere(false), 6000);
    return () => window.clearTimeout(t);
  }, [confirmaInchidere]);

  // Shift+→ avansează, J / K merg la ideea următoare / anterioară — doar cu pagina în față
  React.useEffect(() => {
    const tasta = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const el = radacina.current;
      if (!el || el.closest('[style*="display: none"]')) return;
      const corp = document.body.classList;
      if (corp.contains("work-hidden") || (corp.contains("telefon") && !corp.contains("mp-lucru"))) return;
      const tinta = e.target as HTMLElement | null;
      if (tinta?.closest?.("input,textarea,select,[contenteditable='true']")) return;
      if (document.querySelector(".dlgscrim,.ctxmenu,.sertar,.sesmenu,.fly-proiecte")) return;
      if (e.shiftKey && e.key === "ArrowRight") { e.preventDefault(); comenzi.current.avanseaza(); }
      else if (!e.shiftKey && e.key.toLowerCase() === "j") comenzi.current.pas(1);
      else if (!e.shiftKey && e.key.toLowerCase() === "k") comenzi.current.pas(-1);
    };
    window.addEventListener("keydown", tasta);
    return () => window.removeEventListener("keydown", tasta);
  }, []);

  // săriturile din pagină lasă loc barei lipite de sus, oricât de înaltă ar fi
  React.useLayoutEffect(() => {
    const h = lipit.current?.offsetHeight;
    if (h) radacina.current?.style.setProperty("--bs-lipit", `${h + 10}px`);
  });

  // meniul «···» din rândul fix se închide la clic în afara lui
  React.useEffect(() => {
    const inchide = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) menuRef.current.open = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menuRef.current?.open) { menuRef.current.open = false; e.stopPropagation(); }
    };
    document.addEventListener("mousedown", inchide);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", inchide); document.removeEventListener("keydown", esc, true); };
  }, []);

  // decizia se deschide singură abia când se ajunge la sinteză (nu la fiecare refresh SSE)
  React.useEffect(() => {
    if (bs && (bs.phase === "sinteza" || bs.phase === "decizie")) setDecizieDeschisa(true);
  }, [bs?.id, bs?.phase]);

  // a doua confirmare la avansare expiră dacă owner-ul nu o dă
  React.useEffect(() => {
    if (!confirmaAvans) return;
    const t = window.setTimeout(() => setConfirmaAvans(false), 6000);
    return () => window.clearTimeout(t);
  }, [confirmaAvans]);

  if (!bs || nou) {
    return (
      <div className="view on" data-v="brainstorm" ref={radacina}>
        {bs && (
          <button className="btn ghost sm" onClick={() => setNou(false)}>‹ Înapoi la «{bs.title}»</button>
        )}
        <details className="panel" open>
          <summary><span className="lbl"><Icon name="bulb" className="s14" />Brainstorming nou</span><Icon name="chd" className="s14 chev" /></summary>
          <div className="pbody">
            <p className="bs-intro">
              Dezacord structurat, nu consens rapid: rundă oarbă cu propuneri sigilate, cartografiere pe familii,
              atac cu contraargumente și steelman, raport minoritar păstrat în memorie.</p>
            <div className="row"><input className="inp bs-grow" placeholder="Titlu" value={title}
              onChange={(e) => setTitle(e.target.value)} /></div>
            <div className="row"><textarea className="bs-ta" rows={2} placeholder="Problema…"
              value={problem} onChange={(e) => setProblem(e.target.value)} /></div>
            <div className="row">
              <input className="inp bs-grow" placeholder="Constrângeri" value={constraints} onChange={(e) => setConstraints(e.target.value)} />
              <input className="inp bs-grow" placeholder="Criterii de decizie" value={criteria} onChange={(e) => setCriteria(e.target.value)} />
            </div>
            <fieldset className="bs-tipuri" aria-label="Tipul brainstormingului">
              <legend className="lbl">Tip</legend>
              <label className={"bs-tip" + (level === "complet" ? " on" : "")}>
                <input type="radio" name="bs-nivel" value="complet" checked={level === "complet"}
                  onChange={() => setLevel("complet")} />
                <span>
                  <b>Complet</b>
                  <small>Toate fazele: încadrare → generare oarbă → cartografiere → atac → polenizare → sinteză → decizie.</small>
                </span>
              </label>
              <label className={"bs-tip" + (level === "minimal" ? " on" : "")}>
                <input type="radio" name="bs-nivel" value="minimal" checked={level === "minimal"}
                  onChange={() => setLevel("minimal")} />
                <span>
                  <b>Minimal</b>
                  <small>Rapid: rundă oarbă sigilată → cartografiere → contraargument obligatoriu → decizie.</small>
                </span>
              </label>
            </fieldset>
            <div className="row bs-opts">
              <label className="camp">
                <span>Prag:</span>
                <select className="inp" aria-label="Pragul brainstormingului" value={threshold}
                  onChange={(e) => setThreshold(e.target.value === "mic" ? "mic" : "mare")}>
                  <option value="mare">Mare (runda oarbă sigilată)</option>
                  <option value="mic">Mic (propuneri vizibile direct)</option>
                </select>
              </label>
              <label className="chk">
                <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
                Anonim temporar (ascunde autorii până după atac)
              </label>
            </div>
            <div className="row">
              <button className="btn pri" disabled={!title.trim()} onClick={() => odata(() => ctx.act(
                async () => {
                  await ctx.api.brainstormCreate(sid, title.trim(), problem, constraints, criteria,
                    { level, threshold, anonymous });
                  setTitle(""); setProblem(""); setConstraints(""); setCriteria("");
                  setLevel("complet"); setThreshold("mare"); setAnonymous(false);
                },
                `Brainstorming ${level} pornit — faza de încadrare.`))}><Icon name="bulb" />Pornește brainstormingul</button>
            </div>
            {snap.brainstorms.length > 0 && (
              <div className="bs-anterioare">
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
  // fazele în care se așteaptă ceva de la fiecare
  const cuContributii = laGenerare || bs.phase === "atac" || bs.phase === "polenizare";
  const lipsescNume = dep?.lipsesc?.length ? dep.lipsesc.join(", ") : "";
  const depuneriIncomplete = cuContributii && !!dep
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

  const dezvaluit = !inRundaOarba(bs.phase) && !inchis;
  const tipuriNoi = tipuriDupăFaza(bs.phase);
  const tipElement = tipuriNoi.includes(element.tip) ? element.tip : tipuriNoi[0];
  const cereTinta = tipElement === "contraargument" || tipElement === "steelman" || tipElement === "sinteza";
  const tintaElement = cereTinta ? numere(element.tinta)[0] : undefined;
  const parintiElement = tipElement === "hibrid" ? numere(element.parinti) : undefined;
  const lipsesteLaElement = !element.text.trim() ? "Scrie textul întâi."
    : tipElement === "contraargument" && tintaElement == null ? "Alege ținta (#id)."
    : tipElement === "sinteza" && tintaElement == null && revealed.some((i) => i.type === "propunere") ? "Alege ideea câștigătoare (#id)."
    : parintiElement && parintiElement.length < 2 ? "Un hibrid are cel puțin doi părinți (#1, #2)."
    : tipElement === "raport_minoritar" && !element.dovada.trim() ? "Raportul minoritar cere dovada care te-ar convinge."
    : "";

  const cuContra = revealed.some((i) => i.type === "contraargument");
  const cuMinoritar = revealed.some((i) => i.type === "raport_minoritar");
  const minimal = bs.level === "minimal";
  const fazaDecizie = minimal ? !inRundaOarba(bs.phase) : bs.phase === "sinteza" || bs.phase === "decizie";
  const piedicaDecizie = !fazaDecizie
    ? (minimal ? "Închiderea cu decizie se poate după dezvăluire." : "Închiderea cu decizie se poate după sinteză.")
    : cuContra && !cuMinoritar ? "A existat dezacord: adaugă întâi un raport minoritar."
    : !cuContra && minimal ? "Lipsește contraargumentul (obligatoriu la nivel minimal)."
    : !cuContra && !faraContra ? "Lipsește contraargumentul: adaugă unul sau bifează că nimeni n-a găsit."
    : "";

  const laVedere = (el: Element | null, bloc: ScrollLogicalPosition = "start") => {
    requestAnimationFrame(() => (el as HTMLElement | null)?.scrollIntoView?.({ block: bloc, behavior: "smooth" }));
  };
  const sari = (id: string) => {
    if (id === "bs-problema") { schimbaProblema(true, true); return; }
    if (id === "bs-decizie") setDecizieDeschisa(true);
    const el = radacina.current?.querySelector("#" + id) ?? null;
    if (el instanceof HTMLDetailsElement) el.open = true;
    laVedere(el);
  };
  const mergiLaIdee = (id: number) => {
    const panou = radacina.current?.querySelector("#bs-propuneri");
    if (panou instanceof HTMLDetailsElement) panou.open = true;
    setDeschise((prev) => new Set(prev).add(id));
    requestAnimationFrame(() => {
      const el = radacina.current?.querySelector(`.bs-row[data-id="${id}"]`) as HTMLElement | null;
      if (!el) return;
      radacina.current?.querySelectorAll(".bs-row.hl").forEach((x) => x.classList.remove("hl"));
      el.classList.add("hl");
      el.scrollIntoView?.({ block: "start", behavior: "smooth" });
    });
  };
  const pasIdee = (d: number) => {
    const n = vizibile.length;
    if (!n) return;
    const urmator = ideeCurenta.current < 0 ? (d > 0 ? 0 : n - 1) : (ideeCurenta.current + d + n) % n;
    ideeCurenta.current = urmator;
    mergiLaIdee(vizibile[urmator].id);
  };
  comenzi.current = { avanseaza: () => { if (!inchis) avanseaza(); }, pas: pasIdee };

  const incepeElement = (p: Partial<ElementNou>) => {
    schimbaElement(p);
    setFormular(true);
    const panou = radacina.current?.querySelector("#bs-propuneri");
    if (panou instanceof HTMLDetailsElement) panou.open = true;
    requestAnimationFrame(() => {
      const camp = radacina.current?.querySelector(".bs-formular textarea") as HTMLTextAreaElement | null;
      camp?.scrollIntoView?.({ block: "center", behavior: "smooth" });
      camp?.focus({ preventScroll: true });
    });
  };
  const parintiDeCombinat = (id: number) =>
    [...new Set([...(element.tip === "hibrid" ? numere(element.parinti) : []), id])].map((n) => "#" + n).join(", ");
  const alegeDecizie = (i: BrainstormItem) => {
    const randNou = `Alegem ideea #${i.id} (${i.author}): ${primaLinie(i.text)}`;
    setDecision(decision.trim() ? `${decision.trim()}\n${randNou}` : randNou);
    sari("bs-decizie");
  };
  const discuta = (i: BrainstormItem) => {
    setMesajFir(`Despre ideea #${i.id}: „${primaLinie(i.text)}” — `);
    sari("bs-discutie");
    requestAnimationFrame(() => (radacina.current?.querySelector("#bs-discutie textarea") as HTMLTextAreaElement | null)?.focus({ preventScroll: true }));
  };
  const trimiteInFir = () => {
    const text = mesajFir.trim();
    if (!text) return;
    odata(() => ctx.act(async () => { await ctx.api.brainstormPost(sid, bs.id, text); setMesajFir(""); }, "Trimis în brainstorming."));
  };
  const notifica = () => {
    const cine = dep?.lipsesc ?? [];
    ctx.act(() => ctx.api.brainstormRecall(sid, bs.id), `Am cerut din nou: ${cine.join(", ")}.`);
  };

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
              {t != null && <button className="bs-salt" title={`Sari la #${t}`} onClick={() => mergiLaIdee(t)}>→ #{t}</button>}
              {i.parents?.length ? <span>genealogie: din {i.parents.map((p) => "#" + p).join(" + ")}</span> : null}
              {i.family && <span>{i.family}</span>}
              {i.at && <time>{rel(i.at)}</time>}
            </div>
            <div className="atxt mdtext" dangerouslySetInnerHTML={{ __html: md(i.text, false, true) }} />
            {i.convictionEvidence && (
              <div className="bs-note bs-dovada">
                Dovadă care m-ar convinge: {i.convictionEvidence}
              </div>
            )}
            <div className="acard-act bs-act">
              {i.type === "propunere" && !inchis && (
                <>
                  <span className="note">genealogie: {i.family ? i.family : i.parents?.length ? "din " + i.parents.map((p) => "#" + p).join(" + ") : "rădăcină"}</span>
                  <button className="btn ghost bs-dr"
                    onClick={() => ctx.openDialog(<CounterArgumentDialog ctx={ctx} bsId={bs.id} target={i.id} />)}>
                    Atacă constructiv</button>
                </>
              )}
              {dezvaluit && i.type === "propunere" && (
                <button className="btn ghost sm" onClick={() => incepeElement({ tip: "steelman", tinta: `#${i.id}` })}>Steelman</button>
              )}
              {dezvaluit && (
                <button className="btn ghost sm" title="Începe un hibrid cu această idee ca părinte"
                  onClick={() => incepeElement({ tip: "hibrid", parinti: parintiDeCombinat(i.id) })}>Combină</button>
              )}
              <button className="btn ghost sm" onClick={() => discuta(i)}>Discută</button>
              {dezvaluit && <button className="btn ghost sm" onClick={() => alegeDecizie(i)}>Alege ca decizie</button>}
            </div>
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
      style={{ overflow: "visible" }} ref={radacina}>
      {/* ── partea fixă: rândul cu avansarea, fazele și săriturile rămân sus la derulare ── */}
      <div className="bs-lipit" ref={lipit}>
      <div className="bs-bar" role="region" aria-label="Brainstorming">
        <h1><Icon name="bulb" className="s20" />Idei</h1>
        <b className="bs-bar-title" title={bs.title}>{bs.title}</b>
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
        {cuContributii && !!dep?.lipsesc?.length && (
          <button className="btn sm" title={`Cere-le din nou contribuția: ${lipsescNume}`} onClick={notifica}>
            Cere din nou celor care lipsesc
          </button>
        )}
        {!inchis && (
          <details className="bs-menu" ref={menuRef}>
            <summary title="Mai multe opțiuni" aria-label="Mai multe opțiuni"><Icon name="dots" /></summary>
            <div className="bs-menu-body">
              {laGenerare && (
                <label className="bs-meniu-label" title="Când au depus toți participanții, propunerile se dezvăluie singure">
                  <input type="checkbox" checked={Boolean(bs.auto)}
                    onChange={(e) => ctx.act(() => ctx.api.brainstormAuto(sid, bs.id, e.target.checked),
                      e.target.checked ? "Dezvăluire automată pornită." : "Dezvăluire automată oprită.")} />
                  dezvăluire automată
                </label>
              )}
              {bs.threshold && <span className="bs-meniu-nota">prag de sigilare: {bs.threshold}</span>}
              <button className="bs-meniu-rand" onClick={() => setNou(true)}>Brainstorming nou…</button>
              <button className="bs-meniu-rand bad" title="Contribuțiile rămân consultabile; nimic nu intră în memorie"
                onClick={() => {
                  if (!confirmaInchidere) { setConfirmaInchidere(true); return; }
                  setConfirmaInchidere(false);
                  if (menuRef.current) menuRef.current.open = false;
                  ctx.act(() => ctx.api.brainstormAbandon(sid, bs.id, "închis de owner"), `#${bs.id} închis fără decizie.`);
                }}>
                {confirmaInchidere ? "Sigur? Apasă din nou" : "Închide fără decizie"}
              </button>
            </div>
          </details>
        )}
        {!inchis && !inRundaOarba(bs.phase) && pas?.actiune !== "decide" && (
          <button className="btn" onClick={() => sari("bs-decizie")}>Decid acum</button>
        )}
        {inchis ? (
          <button className="btn pri" onClick={() => setNou(true)}><Icon name="bulb" /><span>Brainstorming nou</span></button>
        ) : pas ? (
          <button className={"btn pri" + (confirmaAvans ? " confirming" : "")}
            title={depuneriIncomplete ? "Nu au depus toți participanții: prima apăsare doar întreabă (Shift + →)" : "Fazele se succed strict (Shift + →)"}
            onClick={avanseaza}>
            <span>{confirmaAvans
              ? `Nu au depus toți (${lipsescNume || `${dep?.depuse} din ${dep?.asteptate}`}). Avansezi oricum?`
              : `▶ ${pas.eticheta}`}</span>
          </button>
        ) : null}
      </div>

      <div className="bs-faze">
        <ol className="stepper" aria-label="Fazele brainstormingului">
          {PHASES_BRAINSTORM.map((ph, i) => (
            <li key={ph} aria-current={i === phaseIdx ? "step" : undefined}
              className={"step-p" + (i < phaseIdx ? " done" : i === phaseIdx ? " cur" : "")}>{ph}</li>
          ))}
        </ol>
        {URMEAZA[bs.phase] && <span className="bs-urmeaza">Urmează: {URMEAZA[bs.phase]}</span>}
      </div>
      <nav className="bs-sarituri" aria-label="Sari în pagină">
        <button onClick={() => sari("bs-problema")}>Problema</button>
        <button onClick={() => sari("bs-propuneri")}>Propuneri ({principal.length})</button>
        <button onClick={() => sari("bs-sinteza")}>Sinteză</button>
        <button onClick={() => sari("bs-discutie")}>Discuție ({bs.fir?.length ?? 0})</button>
        {(bs.predictions.length > 0 || bs.calibration.length > 0) && <button onClick={() => sari("bs-predictii")}>Predicții</button>}
        {!inchis && <button onClick={() => sari("bs-decizie")}>Decizie</button>}
        <span className="bs-sp" />
        <button title="Ideea anterioară (K)" disabled={!vizibile.length} onClick={() => pasIdee(-1)}>‹ ideea</button>
        <button title="Ideea următoare (J)" disabled={!vizibile.length} onClick={() => pasIdee(1)}>ideea ›</button>
      </nav>
      </div>

      {altele.length > 0 && !inchis && (
        <div className="bs-dubla" role="alert">
          <b>Mai sunt deschise {altele.length === 1 ? "încă un brainstorming" : `încă ${altele.length} brainstorminguri`}.</b>{" "}
          Agenții lucrează în cel mai nou (#{bs.id}); ce au depus în celelalte nu apare aici. Unifică-le sau închide-le.
          {altele.map((b) => (
            <div key={b.id} className="row bs-dubla-rand">
              <span className="bs-dubla-titlu">#{b.id} «{b.title}» ({b.phase})</span>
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

      {bs.decision && (
        <div className="atxt bs-decizie" role="status">
          <Icon name="check" className="s14" />Decizie: {bs.decision}
          <button className="btn sm" onClick={() => ctx.openDialog(
            <NewTaskDialog ctx={ctx} presetId={`B${bs.id}`} presetTitle={primaLinie(bs.decision!).slice(0, 80)}
              presetText={`Din brainstormingul #${bs.id} «${bs.title}».\nDecizie: ${bs.decision}`} />)}>
            Fă sarcină din decizie
          </button>
        </div>
      )}

      {/* ── problema: în zona derulabilă, pliabilă, deschisă implicit ── */}
      <details className="panel" id="bs-problema" open={problemaDeschisa}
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
            <div className="atxt bs-constr">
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
            {bs.threshold && <span className="vb">prag sigilare {bs.threshold}</span>}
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
      <details className="panel" id="bs-propuneri" open>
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
            <span className="bs-sp" />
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
                <span className="cnt">{inRundaOarba(bs.phase) ? "în runda oarbă se depun doar propuneri" : "propunerile noi intră în runda următoare"}</span>
              </summary>
              <div className="pbody">
                <div className="row">
                  <select aria-label="Tipul elementului" value={tipElement} onChange={(e) => schimbaElement({ tip: e.target.value })}>
                    {tipuriNoi.map((k) => <option key={k} value={k}>{TYPE_LABEL[k]}</option>)}
                  </select>
                  {cereTinta && (
                    <input className="inp bs-tinta" aria-label="Ținta" value={element.tinta}
                      placeholder={tipElement === "sinteza" ? "câștigătoarea #id" : "ținta #id"}
                      onChange={(e) => schimbaElement({ tinta: e.target.value })} />
                  )}
                  {tipElement === "hibrid" && (
                    <input className="inp bs-tinta" aria-label="Părinții hibridului" placeholder="părinți #1, #2"
                      value={element.parinti} onChange={(e) => schimbaElement({ parinti: e.target.value })} />
                  )}
                </div>
                <div className="row">
                  <textarea className="bs-ta" rows={3} placeholder="Textul elementului…"
                    value={element.text} onChange={(e) => schimbaElement({ text: e.target.value })} />
                </div>
                <div className="row">
                  <input className="inp bs-grow" placeholder="Dovadă care te-ar convinge de contrariu (obligatorie la raport minoritar)"
                    value={element.dovada} onChange={(e) => schimbaElement({ dovada: e.target.value })} />
                  <button className="btn pri" disabled={!!lipsesteLaElement} title={lipsesteLaElement} onClick={() => odata(() => ctx.act(async () => {
                    const argumente = [sid, bs.id, tipElement, element.text.trim(), tintaElement, element.dovada || undefined] as const;
                    if (parintiElement) await ctx.api.brainstormAddItem(...argumente, parintiElement);
                    else await ctx.api.brainstormAddItem(...argumente);
                    scrieElement(""); setFormular(false);
                  }, "Item adăugat."))}>Adaugă</button>
                  <button className="btn ghost" onClick={() => { scrieElement(""); setFormular(false); }}>Anulează</button>
                </div>
                {!!element.text.trim() && !!lipsesteLaElement && <div className="bs-note">{lipsesteLaElement}</div>}
              </div>
            </details>
          )}

          {vizibile.map((i) => rand(i, false, new Set()))}
          {!vizibile.length && (
            <div className="bs-gol">
              {principal.length ? "Niciun element pe filtrele alese." : "Niciun item dezvăluit încă."}
            </div>
          )}
        </div>
      </details>

      {/* ── sinteza de ne-autor ── */}
      <details className="panel" id="bs-sinteza">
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
            <div className="bs-gol sm">
              Sinteza se scrie la faza de sinteză, de către un participant care nu e autorul variantei câștigătoare.</div>
          )}
        </div>
      </details>

      {/* ── predicții & calibrare (doar cu date) ── */}
      {(bs.predictions.length > 0 || bs.calibration.length > 0) && (
        <details className="panel" id="bs-predictii" open>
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
              <table className="mx bs-calib">
                <thead><tr><th>Autor</th><th>Punctate</th><th>Brier ↓</th><th>Prob. medie</th><th>Frecvență reală</th></tr></thead>
                <tbody>
                  {bs.calibration.map((c) => (
                    <tr key={c.author}>
                      <td className="bs-calib-autor" style={{ color: colorOf(snap, c.author) }}>{c.author}</td>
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

      {/* ── firul brainstormingului: cererile pe faze și discuția, separate de chat ── */}
      <details className="panel" id="bs-discutie" open>
        <summary>
          <span className="lbl"><Icon name="chat" className="s14" />Discuție</span>
          <span className="cnt">{bs.fir?.length ? `${bs.fir.length} mesaje` : "încă nimic"}</span>
        </summary>
        <div className="pbody">
          {(bs.fir ?? []).map((m) => (
            <div key={m.n} className="item">
              <Avatar handle={m.from} color={colorOf(snap, m.from)} />
              <div className="itmain">
                <div className="ithead"><b>{m.from}</b>{m.to !== "toți" && <span className="vb">→ {m.to}</span>}<time>{rel(m.at)}</time></div>
                <div className="atxt mdtext" dangerouslySetInnerHTML={{ __html: md(m.text, false, true) }} />
              </div>
            </div>
          ))}
          {!inchis && (
            <div className="row">
              <textarea className="bs-ta" rows={2} aria-label="Mesaj în brainstorming"
                placeholder="Scrie în brainstorming (Enter = trimite); nu apare în chat" value={mesajFir}
                onChange={(e) => setMesajFir(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); trimiteInFir(); } }} />
              <button className="btn pri" disabled={!mesajFir.trim()} onClick={trimiteInFir}>Trimite</button>
            </div>
          )}
        </div>
      </details>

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
            <p className="bs-intro sm">
              Decizia se scrie în memoria de proiect împreună cu rapoartele minoritare —
              dezacordul nu se șterge, se păstrează cu dovada care l-ar răsturna.</p>
            <div className="row">
              <textarea className="bs-ta" rows={3} placeholder="Decizia + motivul…"
                value={decision} onChange={(e) => setDecision(e.target.value)} />
            </div>
            {!cuContra && !minimal && fazaDecizie && (
              <label className="bs-meniu-label">
                <input type="checkbox" checked={faraContra} onChange={(e) => setFaraContra(e.target.checked)} />
                Declar că nimeni n-a găsit un contraargument
              </label>
            )}
            {piedicaDecizie && <div className="bs-note" role="note">{piedicaDecizie}</div>}
            <div className="row">
              {fazaDecizie && cuContra && !cuMinoritar && (
                <button className="btn" onClick={() => incepeElement({ tip: "raport_minoritar" })}>Scrie raportul minoritar</button>
              )}
              <button className="btn" onClick={() => ctx.openDialog(
                <BrainstormDecizieModal ctx={ctx} bs={bs} initialDecision={decision}
                  cuContra={cuContra} piedicaDecizie={piedicaDecizie}
                  onDecisionChange={setDecision} />, true)}>
                <Icon name="bulb" className="s14" />Ecran de decizie &amp; sinteză
              </button>
              <span className="bs-note">Ciorna se păstrează până închizi.</span>
              <span className="bs-sp" />
              <button className="btn pri" disabled={!decision.trim() || !!piedicaDecizie}
                onClick={() => ctx.act(async () => {
                  if (cuContra) await ctx.api.brainstormDecide(sid, bs.id, decision.trim());
                  else await ctx.api.brainstormDecide(sid, bs.id, decision.trim(), "", true);
                  setDecision("");
                }, "Decizie înregistrată în memorie.")}>⚖ Decide și închide</button>
            </div>
          </div>
        </details>
      )}
    </div>
  );
}
