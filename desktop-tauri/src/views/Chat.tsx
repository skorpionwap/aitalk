import { useMentiuni } from "../components/Mentiuni";
import { useCiorna, useOcupat } from "../lib/ciorne";
import React from "react";
import type { ViewProps } from "../components/context";
import type { DeliveryPreviewItem, Message, MessageDelivery, SearchHit } from "../api/types";
import { Avatar, Icon, SPRITE, TIPS, colorOf, isOwner, isOperationalNoise, mdClick, numeAfisat } from "../components/ui";
import { NewDocDialog, NewTaskDialog } from "../components/Dialogs";
import { ComentariuSelectie } from "../components/ComentariuSelectie";
import { esc, highlightHtml, md, rel } from "../lib/md";
import { MAX_ATAS, esteImagine, extrageImaginiDinClipboard, pregateste, type AtasLocal } from "../lib/atasamente";
import { deschideVizualizator, inregistreazaTrimitereAdnotare } from "../lib/vizualizator";
import { plural } from "../lib/plural";
import { useTelefon } from "../lib/telefon";

/* Coloana de chat — anatomia din prototipul aprobat: antet .chat-h cu „Canal #n”,
   filtre tip/autor păstrate, mesaje fără chenare (.msg grid avatar+conținut, pill
   de tip colorat, acțiuni la hover .m-a), bule owner pliabile (.msg.own .m-b),
   doclink-uri pe documentele din snapshot, composer pe trei rânduri (.crow2/.cbox/.crow3)
   cu send circular disabled până scrii, turnrail cu tick-uri la stânga logului.
   Lot 4: istoric pe fereastră (ultimele 200 din snapshot + „↑ încarcă mai vechi”),
   căutare în TOT istoricul cu panou de rezultate și ‹›/next-prev, panou de fir pe ↪. */

export interface ChatHandle { jump: (n: number) => void; reply: (n: number) => void }

const MAX_REZUMAT = 200;
const PAS_CAUTARE = 50;
const keyS = (sid: string, k: string) => `canal.cc.${k}.${sid}`;

/** Mesaje fixate de owner: doar pe acest calculator, câte o listă pe sesiune. */
interface Fixat { n: number; from: string; text: string }
const citesteFixate = (sid: string): Fixat[] => {
  try {
    const v = JSON.parse(localStorage.getItem(keyS(sid, "fixate")) || "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.n === "number") : [];
  } catch { return []; }
};

/** Răspunsurile pregătite din «+»: se pun în câmp, nu pleacă singure. */
const DE_GATA = ["De acord, continuă.", "Oprește-te și explică-mi pe scurt.", "Arată dovada: ce teste au trecut?"];

/** Numele documentelor din snapshot devin doclink-uri clickabile în textul randat. */
const FILE_SVG = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + (SPRITE.file || "") + "</svg>";
const escRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** O singură expresie pentru toate numele (cele lungi întâi), construită o dată pe set de documente, nu per mesaj. */
export function doclinkRx(docNames: string[]): RegExp | null {
  const nume = [...new Set(docNames.filter(Boolean))].sort((x, y) => y.length - x.length);
  return nume.length ? new RegExp("(?<![\\w./-])(" + nume.map(escRe).join("|") + ")(?![\\w.-])", "g") : null;
}
/** Doar în textul dintre etichete: atributele (href="…") și interiorul unor <a>/<button> existente rămân neatinse. */
export function injectDoclinks(html: string, docNames: string[], rx: RegExp | null = doclinkRx(docNames)): string {
  if (!rx) return html;
  let adanc = 0;
  return html.split(/(<[^>]*>)/).map((part) => {
    if (part.startsWith("<")) {
      const m = /^<(\/?)(a|button)\b/i.exec(part);
      if (m) adanc = Math.max(0, adanc + (m[1] ? -1 : 1));
      return part;
    }
    if (adanc > 0) return part;
    return part.replace(rx, (_m, n: string) => `<button class="doclink" data-doc="${esc(n)}">${FILE_SVG}${esc(n)}</button>`);
  }).join("");
}

/** `[[atasament:ID:nume]]` din text devine un buton care deschide imaginea sau fișierul. */
export function injectAtasamente(html: string): string {
  return html.replace(/\[\[atasament:(\d+):([^\]]*)\]\]/g,
    (_m, id: string, nume: string) => `<button class="doclink" data-atas="${id}">📎 ${nume}</button>`);
}

export function AtasDialog({ ctx, id, autor, msgN }: { ctx: ViewProps; id: number; autor?: string; msgN?: number }) {
  const [a, setA] = React.useState<{ name: string; mime: string; data: string; kind: string } | null>(null);
  const [eroare, setEroare] = React.useState("");
  /* atob/TextDecoder aruncă la o valoare invalidă: nu în render, ca să nu strice tot UI-ul */
  const continut = React.useMemo(() => {
    if (!a || a.kind === "imagine") return "";
    try { return new TextDecoder().decode(Uint8Array.from(atob(a.data), (c) => c.charCodeAt(0))); } catch { return null; }
  }, [a]);
  React.useEffect(() => {
    ctx.api.atasament(ctx.sid, id).then((x) => {
      if (x.kind !== "imagine") { setA(x); return; }
      // o imagine merge direct în vizualizator, fără fereastră intermediară
      ctx.closeDialog();
      deschideVizualizator([{ src: `data:${x.mime};base64,${x.data}`, alt: x.name, nume: x.name, mime: x.mime, autor, msgN }]);
    }).catch((e) => setEroare((e as Error).message));
  }, [ctx.api, ctx.sid, id]);
  return (
    <div>
      <h3>{a?.name ?? "Atașament"}</h3>
      {eroare && <div className="ddesc">{eroare}</div>}
      {a && a.kind !== "imagine" && (continut === null
        ? <div className="ddesc" role="alert">Conținutul atașamentului nu s-a putut decoda.</div>
        : <pre className="atas-txt">{continut}</pre>)}
      <div className="dfoot">
        <button className="btn pri" onClick={ctx.closeDialog}>Închide</button>
      </div>
    </div>
  );
}

const ora = (iso?: string) => {
  const d = new Date(iso || "");
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" });
};

/** Ora HH:MM extrasă direct din timestamp ISO (păstrează fusul furnizorului, determinist în teste). */
function oraIso(iso?: string): string {
  if (!iso) return "";
  const m = /T(\d{2}:\d{2})/.exec(iso);
  return m ? m[1] : ora(iso);
}

/** L4: eticheta și stilul stării de livrare pentru un agent pe un mesaj (onest, fără «primit» fals). */
function etichetaLivrare(d: MessageDelivery): { text: string; cls: string; esuat: boolean } {
  if (d.status === "esuat") {
    if (d.motiv === "cota") {
      const hhmm = oraIso(d.reiaDupa);
      return { text: hhmm ? `fără cotă până la ${hhmm}` : "fără cotă", cls: "bad", esuat: true };
    }
    return { text: d.motiv ? `eșuat (${d.motiv})` : "eșuat", cls: "bad", esuat: true };
  }
  if (d.status === "livrat") {
    return d.rezultat === "tacut"
      ? { text: "tăcut", cls: "", esuat: false }
      : { text: "livrat", cls: "ok", esuat: false };
  }
  if (d.status === "in_lucru") return { text: "în lucru", cls: "warn", esuat: false };
  if (d.status === "agent_oprit") return { text: "oprit (așteaptă pornirea)", cls: "", esuat: false };
  return { text: "în așteptare", cls: "", esuat: false };
}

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
  // reorganizare (brainstorming #2): filtrele stau într-un singur meniu, ca antetul să nu mai fie tăiat
  const [filtre, setFiltre] = React.useState(false);
  const filtreRef = React.useRef<HTMLDivElement>(null);
  const filtrePop = React.useRef<HTMLDivElement>(null);
  const chatRef = React.useRef<HTMLElement>(null);
  const nrFiltre = tipf.size + (who.size ? 1 : 0) + (hideOps ? 1 : 0) + (onlyNew ? 1 : 0);
  React.useEffect(() => {
    if (!filtre) return;
    const inchide = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) { if (e.key !== "Escape") return; e.stopPropagation(); }
      else if (filtreRef.current?.contains(e.target as Node)) return;
      setFiltre(false);
    };
    document.addEventListener("mousedown", inchide);
    document.addEventListener("keydown", inchide, true);
    return () => { document.removeEventListener("mousedown", inchide); document.removeEventListener("keydown", inchide, true); };
  }, [filtre]);
  // popover-ul de filtre nu iese din coloana de chat: înălțimea maximă = spațiul rămas până jos (cel mult 50vh)
  React.useLayoutEffect(() => {
    const pop = filtrePop.current, chat = chatRef.current;
    if (!filtre || !pop || !chat) return;
    const liber = chat.getBoundingClientRect().bottom - pop.getBoundingClientRect().top - 8;
    pop.style.maxHeight = Math.max(120, Math.min(liber, window.innerHeight * 0.5)) + "px";
  }, [filtre]);
  const stergeFiltrele = () => {
    setTipf(new Set()); setWho(new Set()); setOnlyNew(false); setHideOps(false);
    localStorage.setItem("canal.hideOps", "0");
  };
  const [lastSeen, setLastSeen] = React.useState(() => {
    const v = +(localStorage.getItem(keyS(sid, "lastSeen")) ?? -1);
    return v;
  });
  const [away, setAway] = React.useState(false);
  const [unseen, setUnseen] = React.useState(0);
  const [openLong, setOpenLong] = React.useState<Set<number>>(new Set());
  const [ownClamped, setOwnClamped] = React.useState<Set<number>>(new Set());
  const [hl, setHl] = React.useState<number | null>(null);
  const logRef = React.useRef<HTMLDivElement>(null);
  const prevMax = React.useRef<number>(-1);
  const seenTimer = React.useRef<number>(0);

  // composer (owner-ul scrie mereu ca «owner», fără selector inutil «Cine scrie»)
  const from = "owner";
  const [to, setTo] = useCiorna<string>(`chat:${ctx.sid}:to`, "toți");
  const [type, setType] = useCiorna<string>(`chat:${ctx.sid}:type`, "info");
  const [tipOpen, setTipOpen] = React.useState(false);
  const tipRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!tipOpen) return;
    const inchide = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) { if (e.key !== "Escape") return; e.stopPropagation(); }
      else if (tipRef.current?.contains(e.target as Node)) return;
      setTipOpen(false);
    };
    document.addEventListener("mousedown", inchide);
    document.addEventListener("keydown", inchide, true);
    return () => { document.removeEventListener("mousedown", inchide); document.removeEventListener("keydown", inchide, true); };
  }, [tipOpen]);
  const [replyToN, setReplyToN] = useCiorna<number | null>(`chat:${ctx.sid}:raspunsLa`, null);
  // Lot 6: mesaj privat — doar destinatarul din „către” îl vede (și owner); necesită destinatar unic
  const [privat, setPrivat] = useCiorna(`chat:${ctx.sid}:privat`, false);
  // #67: confirmarea cu notă (un mesaj odată) și notificările de prezență strânse în separatoare
  const [ackPentru, setAckPentru] = React.useState<number | null>(null);
  const [ackNota, setAckNota] = React.useState("");
  const [grupuriDeschise, setGrupuriDeschise] = React.useState<Set<number>>(() => new Set());
  // L4: chei de reluare livrare aflate în zbor (prevenție dublu-clic) + mesaje cu livrări extinse manual
  const [reincercari, setReincercari] = React.useState<Set<string>>(() => new Set());
  const [openLivrari, setOpenLivrari] = React.useState<Set<number>>(() => new Set());
  // Control unic «Destinatar» (redesign #344): un singur popover cu bife + preview + «Întreabă-i pe toți»
  const [preview, setPreview] = React.useState<DeliveryPreviewItem[]>([]);
  const [destOpen, setDestOpen] = React.useState(false);
  const [multi, setMulti] = useCiorna<Set<string>>(`chat:${ctx.sid}:multi`, new Set<string>());
  const destRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if ((to === "toți" || multi.size > 0) && privat) {
      setPrivat(false);
      ctx.toast("Mesaj privat dezactivat (necesită un singur destinatar).");
    }
  }, [to, multi, privat, ctx]);
  // curăță destinatarul sau selecția multiplă dacă un participant a fost eliminat
  React.useEffect(() => {
    const activi = new Set(snap.participants.filter((p) => p.status !== "eliminat").map((p) => p.handle));
    if (to !== "toți" && !activi.has(to)) {
      setTo("toți");
    }
    if (multi.size > 0) {
      const filtrat = [...multi].filter((h) => activi.has(h));
      if (filtrat.length !== multi.size) {
        if (filtrat.length === 0) { setMulti(new Set()); setTo("toți"); }
        else if (filtrat.length === 1) { setMulti(new Set()); setTo(filtrat[0]); }
        else { setMulti(new Set(filtrat)); setTo("toți"); }
      }
    }
  }, [snap.participants, to, multi]);
  React.useEffect(() => {
    if (!destOpen) return;
    const inchide = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) { if (e.key !== "Escape") return; e.stopPropagation(); }
      else if (destRef.current?.contains(e.target as Node)) return;
      setDestOpen(false);
    };
    document.addEventListener("mousedown", inchide);
    document.addEventListener("keydown", inchide, true);
    return () => { document.removeEventListener("mousedown", inchide); document.removeEventListener("keydown", inchide, true); };
  }, [destOpen]);
  const [text, setText] = React.useState(() => localStorage.getItem(keyS(sid, "draft")) || "");
  const agentsKey = snap.agents.map((a) => `${a.handle}:${a.status}:${a.trezire || ""}:${a.usage.contextUsed || ""}`).join("|");
  const multiKey = multi.size >= 2 ? [...multi].sort().join(",") : "";
  React.useEffect(() => {
    let activ = true;
    const t = window.setTimeout(() => {
      if (typeof ctx.api.previewDelivery !== "function") return;
      const doarPrev = multiKey ? multiKey.split(",") : undefined;
      ctx.api.previewDelivery(sid, to, text, type, from, replyToN ?? undefined, doarPrev)
        .then((list) => { if (activ) setPreview(list); })
        .catch(() => { /* ruta backend poate lipsi temporar — păstrăm starea curentă */ });
    }, text ? 100 : 0);
    return () => { activ = false; window.clearTimeout(t); };
  }, [ctx.api, sid, to, text, type, from, agentsKey, replyToN, multiKey]);
  const toggleDestinatar = (h: string) => {
    toInainteRef.current = null;
    const cur = multi.size > 0 ? new Set(multi) : (to !== "toți" ? new Set([to]) : new Set<string>());
    if (cur.has(h)) cur.delete(h); else cur.add(h);
    if (cur.size === 0) { setTo("toți"); setMulti(new Set()); }
    else if (cur.size === 1) { setTo([...cur][0]); setMulti(new Set()); }
    else { setTo("toți"); setMulti(cur); setPrivat(false); }
  };
  // „Întreabă agenții” din dock-ul de documente: citează în composer (chat unic)
  React.useEffect(() => {
    const onCompose = (e: Event) => {
      const detail = (e as CustomEvent<{ text?: string }>).detail;
      const txt = (detail?.text || "").trim();
      if (!txt) return;
      // citatul se adaugă la ciornă, nu o înlocuiește (și nu se dublează dacă e deja prezent)
      setText((vechi) => {
        if (vechi.includes(txt)) return vechi;
        const nou = vechi.trim() ? `${vechi.trimEnd()}\n${txt}` : txt;
        localStorage.setItem(keyS(sid, "draft"), nou);
        return nou;
      });
      taRef.current?.focus();
    };
    window.addEventListener("canal-compose", onCompose);
    return () => window.removeEventListener("canal-compose", onCompose);
  }, [sid]);
  const [drag, setDrag] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const taRef = React.useRef<HTMLTextAreaElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const atasRef = React.useRef<HTMLInputElement>(null);
  const [atas, setAtas] = useCiorna<AtasLocal[]>(`chat:${ctx.sid}:atas`, []);
  const [slashIdx, setSlashIdx] = React.useState(0);
  const agentTinta = to !== "toți" ? snap.agents.find((a) => a.handle === to) : undefined;
  const slashQ = text.startsWith("/") && !/\s/.test(text) ? text.slice(1).toLowerCase() : null;
  const sugestii = slashQ !== null && agentTinta
    ? agentTinta.slashCommands.filter((c) => c.name.toLowerCase().startsWith(slashQ)).slice(0, 8) : [];
  const alegeSlash = (nume: string) => {
    const next = `/${nume} `;
    setText(next); localStorage.setItem(keyS(sid, "draft"), next);
    requestAnimationFrame(() => { taRef.current?.focus(); taRef.current?.setSelectionRange(next.length, next.length); });
  };
  const adaugaAtas = async (fisiere: File[]) => {
    let nr = atas.length;
    for (let i = 0; i < fisiere.length; i++) {
      if (nr >= MAX_ATAS) {
        const ignorate = fisiere.length - i;
        ctx.toast(`Cel mult ${MAX_ATAS} atașamente pe mesaj; ${plural(ignorate, "fișier ignorat", "fișiere ignorate")}.`);
        return;
      }
      try { const a = await pregateste(fisiere[i]); nr++; setAtas((p) => (p.length >= MAX_ATAS ? p : [...p, a])); }
      catch (e) { ctx.toast((e as Error).message); }
    }
  };

  React.useEffect(() => {
    inregistreazaTrimitereAdnotare(async ({ file, autor, msgN, note, mesaj }) => {
      const a = await pregateste(file);
      const autorTinta = autor && autor !== "owner" ? autor : undefined;
      const destinatar = autorTinta || to || "toți";
      const parti: string[] = [];
      if (destinatar !== "toți") parti.push(`@${destinatar}`);
      if (mesaj) parti.push(mesaj);
      else if (!note.length) parti.push("Am marcat pe imagine.");
      if (note.length) parti.push(`Note pe imagine:\n${note.join("\n")}`);
      const textFinal = parti.join("\n\n").replace(/^(@[\w-]+)\n\n/, "$1 ");
      const cheie = globalThis.crypto?.randomUUID?.() || `adn-${Date.now()}-${Math.random()}`;
      await ctx.api.postMessage(
        sid,
        textFinal,
        "comentariu",
        destinatar,
        msgN,
        "owner",
        cheie,
        false,
        [{ name: a.name, mime: a.mime, data: a.data }],
      );
      ctx.toast(autorTinta ? `Imagine adnotată trimisă lui @${autorTinta}.` : "Imagine adnotată trimisă.");
      ctx.refresh();
    });
    return () => inregistreazaTrimitereAdnotare(null);
  }, [ctx.api, ctx.refresh, ctx.toast, sid, to]);

  // Lot 4: istoric pe fereastră — snapshotul aduce ultimele 200; paginile mai vechi
  // trăiesc aici (mesajele sunt append-only, deci paginile vechi nu se schimbă niciodată)
  const [older, setOlder] = React.useState<Message[]>([]);
  const [olderBusy, setOlderBusy] = React.useState(false);
  const [sres, setSres] = React.useState<{ total: number; hits: SearchHit[]; q: string } | null>(null);
  const [maiMulteBusy, setMaiMulteBusy] = React.useState(false);
  // citire: mărimea textului și mesaje compacte (rămân între porniri)
  const [marime, setMarime] = React.useState(() => Math.min(4, Math.max(-2, Number(localStorage.getItem("canal.chatMarime")) || 0)));
  const [compact, setCompact] = React.useState(() => localStorage.getItem("canal.chatCompact") === "1");
  const puneMarime = (v: number) => { const n = Math.min(4, Math.max(-2, v)); setMarime(n); localStorage.setItem("canal.chatMarime", String(n)); };
  const [fixate, setFixate] = React.useState<Fixat[]>(() => citesteFixate(sid));
  const comutaFixat = React.useCallback((m: Message) => setFixate((v) => {
    const n = v.some((x) => x.n === m.n) ? v.filter((x) => x.n !== m.n)
      : [...v, { n: m.n, from: m.from, text: m.text.replace(/\s+/g, " ").slice(0, 120) }];
    localStorage.setItem(keyS(sid, "fixate"), JSON.stringify(n));
    return n;
  }), [sid]);
  // separatorul «noi de aici»: rămâne unde erai când ai deschis sesiunea (sau când ai urcat în istoric)
  const [separator, setSeparator] = React.useState(() => +(localStorage.getItem(keyS(sid, "lastSeen")) ?? -1));
  // meniurile mici din chat (antet ⋯ și «+» din compozitor)
  const [meniu, setMeniu] = React.useState<"" | "citire" | "plus">("");
  React.useEffect(() => {
    if (!meniu) return;
    const inchide = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) { if (e.key !== "Escape") return; e.stopPropagation(); }
      else if ((e.target as HTMLElement).closest?.(".chat-meniu-wrap")) return;
      setMeniu("");
    };
    document.addEventListener("mousedown", inchide);
    document.addEventListener("keydown", inchide, true);
    return () => { document.removeEventListener("mousedown", inchide); document.removeEventListener("keydown", inchide, true); };
  }, [meniu]);
  const [sidx, setSidx] = React.useState(-1);
  const [thread, setThread] = React.useState<{ root: number; msgs: Message[] } | null>(null);

  // mesajele vizibile = paginile vechi + fereastra din snapshot, deduplicate și sortate
  const msgs = React.useMemo(() => {
    const map = new Map<number, Message>();
    // firul unui brainstorming se citește în «Idei», nu printre mesajele din chat
    for (const m of [...older, ...snap.messages]) if (!m.inFir) map.set(m.n, m);
    return [...map.values()].sort((a, b) => a.n - b.n);
  }, [older, snap.messages]);

  // încărcate, cu tot cu firele de brainstorming: numai ce lipsește de aici mai e «mai vechi»
  const incarcate = React.useMemo(() => new Set([...older, ...snap.messages].map((m) => m.n)).size, [older, snap.messages]);
  const msgsRef = React.useRef<Message[]>([]);
  msgsRef.current = msgs;
  const maxN = msgs.length ? Math.max(...msgs.map((m) => m.n)) : 0;
  const cheieDocs = snap.docs.map((d) => d.name).join("\n");
  const docNames = React.useMemo(() => (cheieDocs ? cheieDocs.split("\n") : []), [cheieDocs]);
  const docRx = React.useMemo(() => doclinkRx(docNames), [docNames]);
  // «acum 5m» se înnoiește singur: re-randare la 30 s (cheia intră în memo-ul mesajelor)
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    const t = window.setInterval(() => { if (!document.hidden) setTick((x) => x + 1); }, 30_000);
    return () => window.clearInterval(t);
  }, []);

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
      const added = snap.messages.filter((m) => !m.inFir && m.n > prevMax.current).length;
      const dinainte = prevMax.current;
      prevMax.current = maxN;
      if (away) { setUnseen((u) => { if (!u) setSeparator(dinainte); return u + added; }); }
      else scheduleSeen();
    }
  }, [maxN, snap.messages, away, scheduleSeen, onUnread]);

  // contorul din bara de jos (stare în App) se actualizează într-un efect, nu în interiorul unui updater de setState
  const onUnreadRef = React.useRef(onUnread);
  onUnreadRef.current = onUnread;
  React.useEffect(() => { onUnreadRef.current(unseen); }, [unseen]);

  React.useEffect(() => {
    const onVis = () => { if (!document.hidden && !away) scheduleSeen(); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [away, scheduleSeen]);

  const { shown, randuri } = React.useMemo(() => {
    const shown = msgs.filter((m) =>
      (!who.size || (who.has("__to_owner") ? (m.to === "owner" || /@owner\b/i.test(m.text || "")) : who.has(m.from))) &&
      (!tipf.size || tipf.has(m.type)) &&
      (!hideOps || !isOperationalNoise(m)) &&
      (!q || [m.text, m.from, m.to, m.n].some((f) => String(f || "").toLowerCase().includes(q))) &&
      (!onlyNew || m.n > lastSeen));
    // #67: saluturile, intrările și ieșirile consecutive se strâng într-un singur separator
    // pliabil; cu «fără zgomot» ele nu mai ajung aici deloc
    const randuri: ({ tip: "mesaj"; m: Message } | { tip: "grup"; ms: Message[] })[] = [];
    for (const m of shown) {
      if (isOperationalNoise(m)) {
        const ultimul = randuri[randuri.length - 1];
        if (ultimul && ultimul.tip === "grup") ultimul.ms.push(m);
        else randuri.push({ tip: "grup", ms: [m] });
      } else randuri.push({ tip: "mesaj", m });
    }
    return { shown, randuri };
  }, [msgs, who, tipf, hideOps, q, onlyNew, lastSeen]);

  // autoscroll la fund când nu e plecat în istoric (stick, ca web)
  // Cheia e numărul ULTIMULUI mesaj, nu lungimea listei: snapshotul ține doar ultimele 200, iar când
  // vine unul nou cel mai vechi iese, deci lungimea rămâne aceeași și chatul nu mai cobora.
  const shownLen = shown.length;
  const ultimN = shown.length ? shown[shown.length - 1].n : 0;
  React.useEffect(() => {
    const log = logRef.current;
    if (!log || away) return;
    log.scrollTop = log.scrollHeight;
    // conținutul își termină de așezat înălțimea după prima trecere (cod, imagini, carduri de documente)
    const t = requestAnimationFrame(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; });
    return () => cancelAnimationFrame(t);
  }, [shownLen, ultimN, away, sid]);

  // Lot 4: încarcă pagini mai vechi până când mesajul căutat e în fereastră (max 60 pagini)
  const ensureLoaded = React.useCallback(async (n: number): Promise<boolean> => {
    let cur = older;
    let guard = 0;
    const has = (list: Message[]) => list.some((m) => m.n === n) || snap.messages.some((m) => m.n === n);
    while (guard++ < 60 && !has(cur)) {
      const oldest = [...cur, ...snap.messages].map((m) => m.n).sort((a, b) => a - b)[0] ?? n;
      if (oldest <= 1) break;
      const prev = await ctx.api.messagesBefore(sid, oldest, 200);
      if (!prev.length) break;
      const map = new Map<number, Message>();
      for (const m of [...prev, ...cur]) map.set(m.n, m);
      cur = [...map.values()];
      setOlder(cur);
      msgsRef.current = [...cur, ...snap.messages].sort((x, y) => x.n - y.n);
    }
    return has(cur);
  }, [older, snap.messages, sid, ctx.api]);

  const jump = React.useCallback(async (n: number) => {
    // Lot 4: la un mesaj mai vechi decât fereastra, încarcă pagini înapoi până îl găsește
    // (max 60 pagini); doar dacă nu există niciodată în istoric spune „nu există”.
    const incarcat = await ensureLoaded(n);
    if (!incarcat) { ctx.toast("Mesajul #" + n + " nu există în istoricul sesiunii."); return; }
    setWho(new Set()); setTipf(new Set()); setQRaw(""); setOnlyNew(false);
    // un mesaj strâns într-un separator se arată întâi deschizând separatorul lui
    const toate = msgsRef.current; // după ensureLoaded: include paginile abia aduse, nu lista veche din closure
    const tinta = toate.find((x) => x.n === n);
    if (tinta && isOperationalNoise(tinta)) {
      let primul = n;
      for (let k = toate.indexOf(tinta) - 1; k >= 0 && isOperationalNoise(toate[k]); k--) primul = toate[k].n;
      setGrupuriDeschise((prev) => new Set(prev).add(primul));
    }
    setHl(n);
    requestAnimationFrame(() => {
      document.getElementById("m" + n)?.scrollIntoView({ block: "center", behavior: "smooth" });
      window.setTimeout(() => setHl(null), 2100);
    });
  }, [ensureLoaded, ctx.toast]);

  const loadOlder = async () => {
    // cel mai vechi încărcat, fie și din firul unui brainstorming: altfel pagina s-ar cere la nesfârșit
    const toate = [...older, ...snap.messages].map((m) => m.n);
    const oldest = toate.length ? Math.min(...toate) : 0;
    if (!oldest || olderBusy) return;
    setOlderBusy(true);
    try {
      const prev = await ctx.api.messagesBefore(sid, oldest, 200);
      setOlder((cur) => {
        const map = new Map<number, Message>();
        for (const m of [...prev, ...cur]) map.set(m.n, m);
        return [...map.values()];
      });
    } catch (e) { ctx.toast("Eroare: " + (e as Error).message); }
    setOlderBusy(false);
  };

  // Lot 4: căutare în tot istoricul — panou de rezultate cu ‹› / next-prev
  const runSearch = async () => {
    if (!qRaw.trim()) return;
    try {
      const r = await ctx.api.searchMessages(sid, { q: qRaw.trim(), limita: PAS_CAUTARE });
      setSres({ total: r.total, hits: r.rezultate, q: qRaw.trim() }); setSidx(-1);
      if (!r.total) ctx.toast("Nicio potrivire în tot istoricul.");
    } catch (e) { ctx.toast("Eroare: " + (e as Error).message); }
  };
  /** Potrivirile vin cele mai noi întâi; «mai multe» aduce pagina de dinainte. */
  const maiMulteRezultate = async () => {
    const ultim = sres?.hits[sres.hits.length - 1];
    if (!sres || !ultim || maiMulteBusy) return;
    setMaiMulteBusy(true);
    try {
      const r = await ctx.api.searchMessages(sid, { q: sres.q, limita: PAS_CAUTARE, inainte_de: ultim.n });
      setSres((v) => (v && v.q === sres.q ? { ...v, total: r.total, hits: [...v.hits, ...r.rezultate.filter((h) => h.n < ultim.n)] } : v));
    } catch (e) { ctx.toast("Eroare: " + (e as Error).message); }
    setMaiMulteBusy(false);
  };
  const goSresTo = async (i: number) => {
    if (!sres || !sres.hits.length) return;
    const idx = Math.max(0, Math.min(i, sres.hits.length - 1));
    setSidx(idx);
    const hit = sres.hits[idx];
    if (await ensureLoaded(hit.n)) jump(hit.n);
    else openThread(hit.n);
  };
  const goSres = (d: number) => {
    if (!sres || !sres.hits.length) return;
    const start = sidx < 0 ? (d > 0 ? 0 : sres.hits.length - 1) : sidx + d;
    void goSresTo(start);
  };

  // Lot 4: panoul firului — rădăcina și toate răspunsurile, chiar dacă nu sunt în fereastră
  const openThread = React.useCallback(async (n: number) => {
    try { setThread({ root: n, msgs: await ctx.api.threadMessages(sid, n) }); }
    catch (e) { ctx.toast("Eroare: " + (e as Error).message); }
  }, [ctx.api, ctx.toast, sid]);

  // turn navigator: tick → scrollIntoView + flash .hl 1100ms
  const tickTo = React.useCallback((n: number) => {
    document.getElementById("m" + n)?.scrollIntoView({ block: "center", behavior: "smooth" });
    setHl(n);
    window.setTimeout(() => setHl((cur) => (cur === n ? null : cur)), 1100);
  }, []);

  // «Răspunde» îl alege pe autorul mesajului ca destinatar (altfel răspunsul pleca «către toți»);
  // anularea sau trimiterea readuc destinatarul de dinainte, dacă nu l-ai schimbat tu între timp
  const toRef = React.useRef(to);
  toRef.current = to;
  const multiRef = React.useRef(multi);
  multiRef.current = multi;
  const toInainteRef = React.useRef<{ to: string; multi: string[] } | null>(null);
  const alegeDestinatar = (h: string) => { toInainteRef.current = null; setMulti(new Set()); setTo(h); };
  const renuntaLaRaspuns = () => {
    setReplyToN(null);
    if (toInainteRef.current !== null) {
      const prev = toInainteRef.current;
      toInainteRef.current = null;
      setTo(prev.to);
      setMulti(new Set(prev.multi));
    }
  };
  const reply = React.useCallback((n: number) => {
    setReplyToN(n);
    // și mesajele din paginile vechi: altfel răspunsul la ele pleca «către toți»
    const m = msgsRef.current.find((x) => x.n === n);
    const p = m ? snap.participants.find((x) => x.handle === m.from) : undefined;
    if (m && p && p.kind !== "owner" && p.status !== "eliminat" && m.from !== from) {
      if (toInainteRef.current === null) {
        toInainteRef.current = { to: toRef.current, multi: [...multiRef.current] };
      }
      setMulti(new Set());
      setTo(m.from);
    }
    taRef.current?.focus();
  }, [snap.messages, snap.participants, from]);

  // #67: separatorul de prezență se deschide și duce la primul mesaj strâns
  const deschideGrup = (n: number) => {
    setGrupuriDeschise((prev) => new Set(prev).add(n));
    requestAnimationFrame(() => tickTo(n));
  };
  const trimiteAck = React.useCallback((n: number) => {
    const nota = ackNota.trim();
    // nota se golește abia după ce a ajuns: la eroare rămâne în câmp
    ctx.act(async () => { await ctx.api.ack(sid, n, nota || undefined, from); setAckPentru(null); setAckNota(""); },
      nota ? "Confirmat cu notă ✓" : "Confirmat ✓");
  }, [ackNota, ctx, sid, from]);

  React.useImperativeHandle(ref, () => ({ jump, reply }), [jump, reply]);


  // #150: «@» deschide lista agenților
  const men = useMentiuni({
    text, ta: taRef, unulSingur: privat,
    detalii: (h) => {
      const p = snap.participants.find((x) => x.handle === h);
      return <><Avatar handle={h} color={p?.color} small /><span className="vb">{p?.status}</span></>;
    },
    handles: snap.participants.filter((p) => p.kind !== "owner" && p.status !== "eliminat" && p.handle !== from)
      .map((p) => p.handle),
    scrie: (next, cursor, alesi) => {
      setText(next);
      localStorage.setItem(keyS(sid, "draft"), next);
      // un singur menționat = el e destinatarul; mai mulți = mesaj comun cu «doar» = cei menționați
      if (alesi.length === 1) {
        alegeDestinatar(alesi[0]);
      } else if (alesi.length >= 2) {
        toInainteRef.current = null;
        setTo("toți");
        setMulti(new Set(alesi));
      } else {
        alegeDestinatar("toți");
      }
      requestAnimationFrame(() => { taRef.current?.focus(); taRef.current?.setSelectionRange(cursor, cursor); });
    },
  });

  // cheia de idempotență a încercării curente: retry-ul după o eroare de
  // rețea retrimite cu aceeași cheie și nu dublează mesajul
  // cheia e legată de conținut: un mesaj corectat după eroare e alt mesaj, nu o retrimitere
  const sendKeyRef = React.useRef({ cheie: "", semn: "" });
  // pe telefon tastatura n-are Shift+Enter: Enter face rând nou, trimiți cu butonul
  const enterRandNou = useTelefon() && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const send = async () => {
    let t = text.trim();
    const scris = text;
    if ((!t && !atas.length) || sending) return;
    if (atas.length && from !== "owner") { ctx.toast("Atașamentele le trimite doar owner-ul."); return; }
    // comanda slash a agentului ales: pleacă direct la el, nu ca mesaj în chatul comun
    const sl = /^\/([\w:.-]+)(?:\s+([\s\S]*))?$/.exec(t);
    if (sl && agentTinta && from === "owner" && !atas.length && agentTinta.slashCommands.some((c) => c.name === sl[1])) {
      setSending(true);
      try {
        await ctx.api.slashAgent(sid, agentTinta.handle, sl[1], (sl[2] ?? "").trim());
        ctx.toast(`/${sl[1]} trimis lui ${agentTinta.handle}.`);
        setText(""); localStorage.removeItem(keyS(sid, "draft"));
        if (taRef.current) taRef.current.style.height = "auto";
        ctx.refresh();
      } catch (e) { ctx.toast("Eroare: " + (e as Error).message); }
      setSending(false);
      return;
    }
    // destinatarul ales e adresare vizibilă pentru oricine, nu doar consilier:
    // `@handle` e adresare, trezirea vine din canalul de așteptare
    if (to !== "toți" && !new RegExp(`@${to.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i").test(t)) {
      t = `@${to} ` + t;
    }
    const doar = multi.size >= 2 ? [...multi] : undefined;
    const semn = JSON.stringify([t, type, to, replyToN, from, privat, doar, atas.map((a) => [a.name, a.data])]);
    if (sendKeyRef.current.semn !== semn) {
      sendKeyRef.current = { semn, cheie: globalThis.crypto?.randomUUID?.() || `ui-${Date.now()}-${Math.random()}` };
    }
    setSending(true);
    try {
      const atasPayload = atas.length ? atas.map(({ name, mime, data }) => ({ name, mime, data })) : undefined;
      if (doar !== undefined) {
        await ctx.api.postMessage(sid, t, type, to, replyToN ?? undefined, from, sendKeyRef.current.cheie, privat, atasPayload, doar);
      } else if (atasPayload) {
        await ctx.api.postMessage(sid, t, type, to, replyToN ?? undefined, from, sendKeyRef.current.cheie, privat, atasPayload);
      } else {
        await ctx.api.postMessage(sid, t, type, to, replyToN ?? undefined, from, sendKeyRef.current.cheie, privat);
      }
      sendKeyRef.current = { cheie: "", semn: "" };
      setAtas([]);
      // la trimitere multi fără răspuns, păstrăm subsetul selectat pentru follow-up
      // ce s-a scris cât mesajul era pe drum rămâne în casetă
      setText((acum) => (acum === scris ? "" : acum));
      if (taRef.current?.value === scris) localStorage.removeItem(keyS(sid, "draft"));
      renuntaLaRaspuns(); setPrivat(false); setAway(false);
      if (taRef.current) taRef.current.style.height = "auto";
      ctx.refresh();
    } catch (e) { ctx.toast("Eroare: " + (e as Error).message); }
    setSending(false);
  };

  // «Rezumă sesiunea»: doar dacă există un agent ollama activ; primul activ, numit în toast
  const agentRezumat = snap.agents.find((a) => a.preset === "ollama" && !["oprit", "mort", "eroare"].includes(a.status));
  const rezuma = () => {
    if (!agentRezumat) return;
    const h = agentRezumat.handle;
    const mai = snap.agents.filter((a) => a.preset === "ollama" && !["oprit", "mort", "eroare"].includes(a.status)).length > 1;
    ctx.toast(`Cer rezumatul lui ${h}…${mai ? " (primul agent ollama activ)" : ""}`);
    ctx.api.summarizeSession(sid, h, MAX_REZUMAT)
      .then((r) => { ctx.toast(`Rezumat postat de ${h}${r.n ? ` (#${r.n})` : ""}.`); ctx.refresh(); })
      .catch((e) => ctx.toast("Eroare la rezumat: " + (e as Error).message));
  };

  const replyMsg = replyToN != null ? msgs.find((m) => m.n === replyToN) : undefined;

  /* următorul mesaj pentru owner, după cel pe care ești (apoi de la capăt) */
  const ultimulSalt = React.useRef(0);
  const pentruMine = msgs.filter((m) => !isOwner(snap, m.from) && (m.to === "owner" || /@owner\b/i.test(m.text || "")));
  const urmatorulPentruMine = () => {
    if (!pentruMine.length) { ctx.toast("Niciun mesaj adresat ție în ce e încărcat."); return; }
    const tinta = pentruMine.find((m) => m.n > ultimulSalt.current) ?? pentruMine[0];
    ultimulSalt.current = tinta.n;
    void jump(tinta.n);
  };

  /* întrebările către owner fără răspuns de la el: au butoane de răspuns rapid */
  const raspunseDeOwner = React.useMemo(
    () => new Set(msgs.filter((m) => m.replyTo != null && isOwner(snap, m.from)).map((m) => m.replyTo!)),
    [msgs, snap]);
  const [raspunsRapid, setRaspunsRapid] = React.useState<Set<number>>(() => new Set());
  const raspundeRapid = React.useCallback((m: Message, cuvant: string) => {
    setRaspunsRapid((v) => new Set(v).add(m.n));
    void ctx.act(async () => {
      try {
        await ctx.api.postMessage(sid, `@${m.from} ${cuvant}`, "info", m.from, m.n, from,
          globalThis.crypto?.randomUUID?.() || `ui-${Date.now()}-${m.n}`, Boolean(m.privat));
      } catch (e) {
        setRaspunsRapid((v) => { const n = new Set(v); n.delete(m.n); return n; });
        throw e;
      }
    }, `Trimis «${cuvant}» lui ${m.from}.`);
  }, [ctx, sid, from]);

  /** Acțiunile unui mesaj: clic-dreapta sau «⋯» (pe telefon nu există clic-dreapta). */
  const meniuMesaj = React.useCallback((e: React.MouseEvent, m: Message) => {
    const myAck = m.acks.some((a) => a.by === from);
    const titlu = m.text.replace(/[#*`>\[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
    ctx.ctxMenu(e, `Mesaj #${m.n} · ${m.from}`, [
      { label: "Răspunde", icon: "chat", fn: () => reply(m.n) },
      { label: "Copiază textul", icon: "copy", fn: () => navigator.clipboard.writeText(m.text).then(() => ctx.toast("Copiat.")).catch(() => ctx.toast("Nu pot copia automat.")) },
      { label: "Fă sarcină din mesaj", icon: "kanban", fn: () => ctx.openDialog(
        <NewTaskDialog ctx={ctx} presetId={`M${m.n}`} presetTitle={titlu} presetText={`Din mesajul #${m.n} (${m.from}):\n${m.text}`} />) },
      { label: "Salvează ca document", icon: "file", fn: () => ctx.openDialog(
        <NewDocDialog ctx={ctx} presetName={`mesaj-${m.n}.md`} presetText={m.text} from={from} />, true) },
      { label: fixate.some((f) => f.n === m.n) ? "Scoate din fixate" : "Fixează sus", icon: "bookmark", fn: () => comutaFixat(m) },
      ...(m.type === "decizie" ? [{ label: "📌 Păstrează în Memorie", fn: () =>
        ctx.act(() => ctx.api.promoteMemory(sid, m.n), "Decizia a fost salvată în Memoria de proiect 📌") }] : []),
      ...(["propunere", "decizie"].includes(m.type) && !myAck ? [{ label: "✓ De acord", fn: () =>
        ctx.act(() => ctx.api.ack(sid, m.n, undefined, from), "Confirmat ✓") }] : []),
      "---",
      { label: "Filtrează după autor", icon: "users", fn: () => setWho(new Set([m.from])) },
    ]);
  }, [ctx, sid, from, reply, fixate, comutaFixat]);

  /* randează un mesaj; #67: acțiunile stau la fiecare mesaj care nu e al tău */
  const htmlCache = React.useRef(new Map<number, { text: string; q: string; docs: string; html: string }>());
  const randMesaj = React.useCallback((m: Message): React.ReactNode => {
    const isNew = m.n > lastSeen;
    const long = (m.text || "").length > 1100;
    const open = openLong.has(m.n);
    const clamped = ownClamped.has(m.n);
    const own = isOwner(snap, m.from);
    const myAck = m.acks.some((a) => a.by === from);
    const dcards = snap.docs.filter((d) => m.text && m.text.includes(d.name)).slice(0, 2);
    const color = colorOf(snap, m.from);
    // md + evidențiere + doclink-uri costă: se recalculează doar dacă s-a schimbat textul, căutarea sau lista de documente
    let ch = htmlCache.current.get(m.n);
    if (!ch || ch.text !== m.text || ch.q !== q || ch.docs !== cheieDocs) {
      ch = { text: m.text, q, docs: cheieDocs,
        html: injectAtasamente(injectDoclinks(highlightHtml(md(m.text, false, true), q), docNames, docRx)) };
      htmlCache.current.set(m.n, ch);
    }
    const html = ch.html;
    return (
      <article key={m.n} id={"m" + m.n}
        data-from={m.from}
        data-msg-n={String(m.n)}
        className={`msg${own ? " own" : ""}${hl === m.n ? " hl" : ""}`}
        style={{ "--c": color } as React.CSSProperties}
        onContextMenu={(e) => meniuMesaj(e, m)}>
        <Avatar handle={m.from} color={color} />
        <div style={{ minWidth: 0 }}>
          <div className="m-h">
            <b style={{ "--c": color } as React.CSSProperties}>{numeAfisat(snap, m.from)}</b>
            <span className={`tp ${m.type}`}>{m.type}</span>
            {m.privat && (
              <span className="tp ok" title="Mesaj privat: îl vedeți doar autorul, destinatarul și owner-ul">
                🔒 privat</span>
            )}
            {isNew && <span className="newdot" title="mesaj nou" />}
            <span className="m-dest" style={{ fontSize: 12, color: "var(--dim2)", whiteSpace: "nowrap" }}>→ {m.to} · #{m.n}</span>
            <time title={m.at}>{rel(m.at)}</time>
          </div>
          <div className={`m-b${own ? (clamped ? " clamp1" : "") : (long && !open ? " mdtext clamp" : " mdtext")}`}
            style={own && open ? { maxHeight: "none" } : undefined}
            title={own ? "Clic pentru a plia / extinde" : undefined}
            onClick={own ? (e) => {
              if ((e.target as HTMLElement).closest("button,a")) return;
              setOwnClamped((prev) => { const n = new Set(prev); n.has(m.n) ? n.delete(m.n) : n.add(m.n); return n; });
            } : undefined}
            dangerouslySetInnerHTML={{ __html: html }} />
          {m.type === "întrebare" && !own && (m.to === "owner" || /@owner\b/i.test(m.text || ""))
            && !raspunseDeOwner.has(m.n) && !raspunsRapid.has(m.n) && (
            <div className="rapid" role="group" aria-label={`Răspuns rapid la #${m.n}`}>
              <button className="btn sm ok" onClick={() => raspundeRapid(m, "Da.")}>Da</button>
              <button className="btn sm" onClick={() => raspundeRapid(m, "Nu.")}>Nu</button>
              <button className="btn sm ghost" onClick={() => reply(m.n)}>Scriu eu…</button>
            </div>
          )}
          <div className="m-a">
              {m.replyTo != null && (
                <button title="Arată firul de discuție (rădăcina și toate răspunsurile)"
                  onClick={() => openThread(m.replyTo!)}>↪ #{m.replyTo}</button>
              )}
              <button onClick={() => reply(m.n)}><Icon name="chr" className="s14" />Răspunde</button>
              {["propunere", "decizie"].includes(m.type) && !myAck && (
                <button className="ackbtn" onClick={() => ctx.act(() => ctx.api.ack(sid, m.n, undefined, from), "Confirmat ✓")}>✓ de acord</button>
              )}
              {!own && !["propunere", "decizie"].includes(m.type) && !myAck && (
                <button className="ackbtn" aria-expanded={ackPentru === m.n}
                  title="Confirmă că ai văzut mesajul, fără răspuns în canal; poți adăuga o notă"
                  onClick={() => { setAckPentru(ackPentru === m.n ? null : m.n); setAckNota(""); }}>✓ ack</button>
              )}
              <button title="Copiază textul mesajului"
                onClick={() => navigator.clipboard.writeText(m.text).then(() => ctx.toast("Copiat.")).catch(() => ctx.toast("Nu pot copia automat."))}>
                <Icon name="copy" className="s14" />Copiază</button>
              <button title="Mai multe: fă sarcină, salvează ca document, fixează" aria-label={`Mai multe pentru mesajul #${m.n}`}
                onClick={(e) => meniuMesaj(e, m)}><Icon name="dots" className="s14" /></button>
              {ackPentru === m.n && (
                <span className="ack-nota">
                  <input aria-label="Notă la confirmare" placeholder="notă (opțional)" value={ackNota} autoFocus
                    onChange={(e) => setAckNota(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); trimiteAck(m.n); } }} />
                  <button className="ackbtn" onClick={() => trimiteAck(m.n)}>Trimite</button>
                  <button title="Anulează" aria-label="Anulează confirmarea" onClick={() => setAckPentru(null)}><Icon name="x" className="s14" /></button>
                </span>
              )}
              {m.type === "decizie" && (
                <button className="ackbtn" title="Păstrează în Memoria de proiect pentru toate sesiunile"
                  onClick={() => ctx.act(() => ctx.api.promoteMemory(sid, m.n), "Decizia a fost salvată în Memoria de proiect 📌")}>📌 Memorie</button>
              )}
              {(() => {
                const mq = m.text?.match(/Întrebare oarbă #(\d+):/);
                if (!mq || typeof ctx.api.getBlindQuestion !== "function") return null;
                const qid = Number(mq[1]);
                return (
                  <button type="button" data-testid={`intrebare-stare-${qid}`}
                    title="Vezi starea întrebării oarbe și răspunsurile (după dezvăluire)"
                    onClick={() => ctx.act(async () => {
                      const det = await ctx.api.getBlindQuestion(sid, qid);
                      if (!det) { ctx.toast(`Întrebarea oarbă #${qid} nu a fost găsită.`); return; }
                      ctx.openDialog(<IntrebareOarbaStatusDialog det={det} onClose={ctx.closeDialog} />);
                    })}>🔒 Stare #{qid}</button>
                );
              })()}
              {long && !open && (
                <button onClick={() => setOpenLong((prev) => new Set(prev).add(m.n))}>⋯ arată tot</button>
              )}
              {dcards.map((d) => (
                <button key={d.name} title={`Deschide ${d.name}`} onClick={() => ctx.openDoc(d.name)}>
                  <Icon name="file" className="s14" />{dcards.length > 1 ? d.name.slice(0, 18) : "Deschide"}</button>
              ))}
              {m.livrari && m.livrari.length > 0 && (() => {
                const extins = openLivrari.has(m.n);
                const livrate = m.livrari.filter((d) => d.status === "livrat").length;
                const esuate = m.livrari.filter((d) => d.status === "esuat").length;
                return (
                  <button type="button" data-testid={`toggle-livrari-${m.n}`}
                    aria-expanded={extins}
                    title="Arată sau ascunde starea livrării per agent"
                    onClick={() => setOpenLivrari((prev) => {
                      const next = new Set(prev);
                      if (next.has(m.n)) next.delete(m.n); else next.add(m.n);
                      return next;
                    })}>
                    {esuate > 0 ? `⚠ ${esuate} eșuat` : `livrări ${livrate}/${m.livrari.length}`}
                  </button>
                );
              })()}
            </div>
          {m.acks.length > 0 && (
            <div className="acksrow">✓ {m.acks.map((a) => numeAfisat(snap, a.by) + (a.note ? ` (${a.note})` : "")).join(" · ")}</div>
          )}
          {m.livrari && m.livrari.length > 0 && (() => {
            const extins = openLivrari.has(m.n);
            const vizibile = extins ? m.livrari : m.livrari.filter((d) => d.status === "esuat");
            if (vizibile.length === 0) return null;
            return (
              <div data-testid={`livrari-msg-${m.n}`}
                style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center",
                  marginTop: 5, fontSize: 11.5, color: "var(--dim2)" }}>
                {vizibile.map((d) => {
                  const info = etichetaLivrare(d);
                  const cheie = `${m.n}:${d.handle}`;
                  const busy = reincercari.has(cheie);
                  return (
                    <span key={d.handle} data-testid={`livrare-${m.n}-${d.handle}`}
                      className={`vb${info.cls ? " " + info.cls : ""}`}
                      style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <b>{numeAfisat(snap, d.handle)}</b>: {info.text}
                      {info.esuat && (
                        <button type="button" className="btn sm" data-testid={`reincearca-${m.n}-${d.handle}`}
                          disabled={busy}
                          style={{ height: 20, padding: "0 6px", fontSize: 11 }}
                          onClick={() => {
                            setReincercari((p) => new Set(p).add(cheie));
                            ctx.act(async () => {
                              try {
                                const r = await ctx.api.retryDelivery(sid, d.handle, m.n);
                                ctx.toast(r.reluate ? `Reluat pentru ${d.handle}.` : `Nimic de reluat pentru ${d.handle}.`);
                              } finally {
                                setReincercari((p) => { const n = new Set(p); n.delete(cheie); return n; });
                              }
                            });
                          }}>Reîncearcă</button>
                      )}
                    </span>
                  );
                })}
              </div>
            );
          })()}
        </div>
      </article>
    );
    // tick: «acum 5m» se înnoiește; compozitorul (text, destinatar, atașamente) NU e printre dependențe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSeen, openLong, ownClamped, snap, from, q, docNames, docRx, cheieDocs, hl, ackPentru, ackNota, reincercari, openLivrari, sid, ctx,
    reply, openThread, trimiteAck, tick, meniuMesaj, raspunseDeOwner, raspunsRapid, raspundeRapid]);

  /* lista de mesaje e memoizată: la tastare în compozitor elementele rămân aceleași și React sare peste ele */
  const primulNou = separator >= 0
    ? randuri.findIndex((r) => r.tip === "mesaj" && r.m.n > separator && !isOwner(snap, r.m.from)) : -1;
  const listaMesaje = React.useMemo(() => randuri.map((r, i) => {
    const rand = r.tip === "grup"
      ? (grupuriDeschise.has(r.ms[0].n) ? r.ms.map(randMesaj) : (
        <button key={"grup-" + r.ms[0].n} type="button" className="prez-grup" aria-expanded={false}
          title="Saluturi, intrări și ieșiri din sesiune, strânse laolaltă (clic ca să le vezi)"
          onClick={() => deschideGrup(r.ms[0].n)}>
          <Icon name="users" className="s14" />
          <span>{r.ms.length} notific{r.ms.length === 1 ? "are" : "ări"} de prezență · {ora(r.ms[0].at)}{r.ms.length > 1 ? "–" + ora(r.ms[r.ms.length - 1].at) : ""}</span>
          <Icon name="chd" className="s14" />
        </button>))
      : randMesaj(r.m);
    return i === primulNou && i > 0
      ? <React.Fragment key="nou"><div className="sep-nou" role="separator"><span>mesaje noi de aici</span></div>{rand}</React.Fragment>
      : rand;
  }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [randuri, grupuriDeschise, randMesaj, primulNou]);

  const etichetaFiltre: { id: string; text: string; scoate: () => void }[] = [
    ...[...tipf].map((t) => ({ id: "t-" + t, text: "tip: " + t, scoate: () => setTipf((v) => { const n = new Set(v); n.delete(t); return n; }) })),
    ...[...who].map((w) => ({ id: "w-" + w, text: w === "__to_owner" ? "către mine" : "autor: " + w, scoate: () => setWho(new Set()) })),
    ...(onlyNew ? [{ id: "noi", text: "doar noi", scoate: () => setOnlyNew(false) }] : []),
    ...(hideOps ? [{ id: "zgomot", text: "fără zgomot", scoate: () => { setHideOps(false); localStorage.setItem("canal.hideOps", "0"); } }] : []),
  ];

  const dragDepthRef = React.useRef(0);
  const areFisiere = (dt: DataTransfer | null | undefined) => {
    if (!dt) return false;
    return Array.from(dt.types ?? []).includes("Files") || (dt.files?.length ?? 0) > 0;
  };
  const trateazaDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDrag(false);
    const toate = Array.from(e.dataTransfer?.files ?? []);
    // un singur document: deschidem dialogul lui; mai multe (sau imagini): toate devin atașamente
    if (toate.length === 1 && !esteImagine(toate[0])) {
      const f = toate[0];
      ctx.openDialog(<NewDocDialog ctx={ctx} presetName={f.name} presetText={await f.text()} from={from} />, true);
    } else if (toate.length) void adaugaAtas(toate);
  };
  const trateazaPaste = (e: React.ClipboardEvent) => {
    const poze = extrageImaginiDinClipboard(e.clipboardData);
    if (poze.length) {
      e.preventDefault();
      e.stopPropagation();
      void adaugaAtas(poze);
    }
  };

  return (
    <section className={"chat" + (compact ? " compact" : "") + (drag ? " chat-pane drop" : "")} ref={chatRef} aria-label="Canalul sesiunii"
      style={{ position: "relative", "--chat-marime": marime + "px" } as React.CSSProperties}
      onPaste={(e) => {
        if ((e.target as HTMLElement).closest?.("textarea, input")) return;
        trateazaPaste(e);
      }}
      onDragEnter={(e) => {
        if (!areFisiere(e.dataTransfer)) return;
        e.preventDefault();
        dragDepthRef.current++;
        setDrag(true);
      }}
      onDragOver={(e) => {
        if (!areFisiere(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!areFisiere(e.dataTransfer)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDrag(false);
      }}
      onDrop={(e) => void trateazaDrop(e)}>
      <div className="chat-h" style={{ position: "relative", overflow: "visible" }}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest("input, textarea") || !agentRezumat) return;
          ctx.ctxMenu(e, "Canal", [{
            label: `Rezumă ultimele ${MAX_REZUMAT} de mesaje cu ${agentRezumat.handle}`, icon: "chat", fn: rezuma,
          }]);
        }}>
        <span className="ct" title="Canalul sesiunii"><Icon name="chat" />Canal<em>{msgs.length} {msgs.length === 1 ? "mesaj" : "mesaje"}</em></span>
        <div className="searchrow" style={{ display: "flex", flex: 1, minWidth: 0 }}>
          <input placeholder="Caută în tot istoricul… (Enter = toate potrivirile, ‹› între ele)" value={qRaw}
            style={{ height: 26, background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, padding: "0 9px", outline: "none", fontSize: 12.5, minWidth: 0, flex: 1 }}
            onChange={(e) => setQRaw(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && qRaw.trim()) { void runSearch(); }
              if (e.key === "Escape") { setSres(null); setSidx(-1); }
            }} />
        </div>
        <div ref={filtreRef}>
          <button className={`chip${nrFiltre ? " on" : ""}`} aria-expanded={filtre} title="Filtrează mesajele"
            onClick={() => setFiltre((v) => !v)}>Filtre{nrFiltre ? ` (${nrFiltre})` : ""}</button>
          <div ref={filtrePop} style={{ display: filtre ? "grid" : "none", gap: 10, position: "absolute", left: 8, right: 8, top: "100%",
            zIndex: 40, maxHeight: "50vh", overflowY: "auto", padding: 12, background: "var(--panel)",
            border: "1px solid var(--line)", borderRadius: 12, boxShadow: "0 8px 24px rgba(0,0,0,.18)" }}>
        <div className="chips" role="group" aria-label="Filtre pe tipul mesajului" style={{ flexWrap: "wrap", overflow: "visible" }}>
          <button className={`chip${tipf.size ? "" : " on"}`}
            onClick={() => setTipf(new Set())}>Toți</button>
          {TIPS.map((t) => (
            <button key={t} className={`chip${tipf.has(t) ? " on" : ""}`}
              onClick={() => setTipf((prev) => { const n = new Set(prev); n.has(t) ? n.delete(t) : n.add(t); return n; })}>{t}</button>
          ))}
        </div>
        <div className="chips" role="group" aria-label="Filtre pe autor" style={{ flexWrap: "wrap", overflow: "visible" }}>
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
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center" }}>
          <label style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 12.5, color: "var(--dim2)", whiteSpace: "nowrap" }}
            title="Ascunde mesajele scurte de prezență/intrare/eliminare">
            <input type="checkbox" checked={hideOps} onChange={(e) => {
              setHideOps(e.target.checked);
              localStorage.setItem("canal.hideOps", e.target.checked ? "1" : "0");
            }} /> fără zgomot</label>
          <label style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 12.5, color: "var(--dim2)", whiteSpace: "nowrap" }}>
            <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> noi</label>
            <button className="btn sm" style={{ marginLeft: "auto" }} disabled={!nrFiltre}
              onClick={stergeFiltrele}>Șterge filtrele</button>
          </div>
          </div>
        </div>
        <div className="chat-meniu-wrap">
          <button className="ibtn" title="Citire: următorul pentru mine, rezumat, mărimea textului" aria-label="Mai multe pentru chat"
            aria-expanded={meniu === "citire"} onClick={() => { setFiltre(false); setMeniu((v) => (v === "citire" ? "" : "citire")); }}>
            <Icon name="dots" />
          </button>
          {meniu === "citire" && (
            <div className="chat-meniu" role="menu" aria-label="Chat">
              <button role="menuitem" onClick={() => { setMeniu(""); urmatorulPentruMine(); }}>
                <Icon name="at" className="s14" />Următorul mesaj pentru mine{pentruMine.length > 0 && <em>{pentruMine.length}</em>}</button>
              <button role="menuitem" disabled={!agentRezumat}
                title={agentRezumat ? undefined : "Pornește un agent local (Ollama) ca să poți cere rezumate"}
                onClick={() => { setMeniu(""); rezuma(); }}>
                <Icon name="chat" className="s14" />{agentRezumat
                  ? `Rezumă ultimele ${MAX_REZUMAT} de mesaje cu ${agentRezumat.handle}` : "Rezumă (cere un agent local)"}</button>
              <div className="chat-meniu-rand">
                <span>Mărimea textului</span>
                <button className="btn sm" aria-label="Text mai mic" disabled={marime <= -2} onClick={() => puneMarime(marime - 1)}>A−</button>
                <button className="btn sm" aria-label="Text mai mare" disabled={marime >= 4} onClick={() => puneMarime(marime + 1)}>A+</button>
              </div>
              <button role="menuitemcheckbox" aria-checked={compact} onClick={() => {
                setCompact(!compact); localStorage.setItem("canal.chatCompact", compact ? "0" : "1");
              }}><Icon name="check" className={"s14" + (compact ? "" : " nevazut")} />Mesaje compacte</button>
            </div>
          )}
        </div>
      </div>

      {etichetaFiltre.length > 0 && (
        <div className="filtre-active" role="group" aria-label="Filtre active">
          {etichetaFiltre.map((f) => (
            <button key={f.id} className="chip on" title={`Scoate filtrul ${f.text}`} onClick={f.scoate}>{f.text} ×</button>
          ))}
          <span className="sp" />
          <button className="btn sm ghost" onClick={stergeFiltrele}>Șterge filtrele</button>
        </div>
      )}
      {fixate.length > 0 && (
        <div className="fixate" role="group" aria-label="Mesaje fixate">
          {fixate.map((f) => (
            <span key={f.n} className="fixat">
              <button title={`Sari la mesajul #${f.n}`} onClick={() => void jump(f.n)}>
                <Icon name="bookmark" className="s14" /><b>{f.from}</b> {f.text}</button>
              <button aria-label={`Scoate din fixate #${f.n}`} title="Scoate din fixate"
                onClick={() => comutaFixat({ n: f.n } as Message)}>×</button>
            </span>
          ))}
        </div>
      )}

      {sres && (
        <div style={{ maxHeight: 240, overflow: "auto", borderBottom: "1px solid var(--line)", background: "var(--panel)", padding: "6px 8px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
            <b style={{ fontSize: 12.5 }}>{plural(sres.total, "rezultat", "rezultate")} în tot istoricul</b>
            <button className="btn sm" disabled={!sres.hits.length} title="Potrivirea anterioară" onClick={() => goSres(-1)}>‹</button>
            <span style={{ fontSize: 12.5, color: "var(--dim2)" }}>
              {sres.hits.length ? `${Math.min(sidx + 1, sres.hits.length)}/${sres.hits.length}` : "0/0"}</span>
            <button className="btn sm" disabled={!sres.hits.length} title="Potrivirea următoare" onClick={() => goSres(1)}>›</button>
            <button className="btn sm" style={{ marginLeft: "auto" }}
              onClick={() => { setSres(null); setSidx(-1); }}>✕ Închide</button>
          </div>
          {sres.hits.map((h, i) => (
            <button key={h.n} onClick={() => goSresTo(i)}
              style={{ display: "block", width: "100%", textAlign: "left", padding: "5px 7px", borderRadius: 8,
                background: i === sidx ? "var(--chrome)" : "transparent", border: 0, cursor: "pointer" }}>
              <b style={{ color: colorOf(snap, h.from), fontSize: 12.5 }}>{h.privat ? "🔒 " : ""}#{h.n} {h.from}</b>
              <span style={{ fontSize: 12, color: "var(--dim2)" }}> · {h.type} · {rel(h.ts)}</span>
              <div style={{ fontSize: 12.5, color: "var(--dim)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {(h.text || "").replace(/\s+/g, " ").slice(0, 140)}</div>
            </button>
          ))}
          {!sres.hits.length && <div style={{ fontSize: 12.5, color: "var(--dim)" }}>Nicio potrivire.</div>}
          {sres.hits.length > 0 && sres.hits.length < sres.total && (
            <button className="btn sm" disabled={maiMulteBusy} onClick={() => void maiMulteRezultate()}>
              {maiMulteBusy ? "Se încarcă…" : `Mai multe (încă ${sres.total - sres.hits.length})`}</button>
          )}
        </div>
      )}

      <div className="logwrap">
      <div className="log" ref={logRef}
        onClick={(e) => {
          const dl = (e.target as HTMLElement).closest<HTMLElement>("[data-doc]");
          if (dl && dl.dataset.doc) { ctx.openDoc(dl.dataset.doc); return; }
          const at = (e.target as HTMLElement).closest<HTMLElement>("[data-atas]");
          if (at?.dataset.atas) {
            const msgEl = at.closest<HTMLElement>("[data-from]");
            const msgN = msgEl?.dataset.msgN ? Number(msgEl.dataset.msgN) : undefined;
            ctx.openDialog(<AtasDialog ctx={ctx} id={Number(at.dataset.atas)} autor={msgEl?.dataset.from} msgN={msgN} />, true);
            return;
          }
          mdClick(jump, ctx.toast)(e);
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 50;
          if (atBottom && !document.hidden) { setAway(false); scheduleSeen(); }
          else setAway(true);
        }}>
        {snap.counts.c > incarcate && (
          <button className="btn sm" style={{ margin: "8px auto", display: "block" }} disabled={olderBusy}
            onClick={loadOlder}>
            {olderBusy ? "Se încarcă…" : `↑ Încarcă mai vechi (rămân ${snap.counts.c - incarcate})`}
          </button>
        )}
        <div className="turnrail" aria-label="Navigare între mesaje">
          {randuri.map((r) => r.tip === "grup" ? (
            <button key={"grup-" + r.ms[0].n} type="button" tabIndex={-1}
              title={`${r.ms.length} notific${r.ms.length === 1 ? "are" : "ări"} de prezență`}
              aria-label={`Arată ${r.ms.length} notificări de prezență`}
              onClick={() => deschideGrup(r.ms[0].n)}><i /></button>
          ) : (
            <button key={r.m.n} type="button" tabIndex={-1}
              title={`${r.m.from} · ${(r.m.text || "").replace(/\s+/g, " ").slice(0, 64)}`}
              aria-label={`Sari la mesajul #${r.m.n} de la ${r.m.from}`}
              onClick={() => tickTo(r.m.n)}><i /></button>
          ))}
        </div>
        {listaMesaje}
        {!shown.length && (
          <div className="empty">{snap.messages.length ? "Niciun mesaj pe filtrele curente." : "Niciun mesaj încă."}</div>
        )}
      </div>

      {thread && (
        <div className="thread-panel" role="dialog" aria-label={`Firul mesajului #${thread.root}`}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 10px", borderBottom: "1px solid var(--line)" }}>
            <b style={{ fontSize: 13 }}>Fir #{thread.root}</b>
            <span style={{ fontSize: 12, color: "var(--dim2)" }}>{thread.msgs.length} mesaje</span>
            <button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => setThread(null)}>✕ Închide</button>
          </div>
          <div style={{ overflow: "auto", padding: "6px 10px" }}>
            {thread.msgs.map((m) => (
              <div key={m.n} data-from={m.from} data-msg-n={String(m.n)} style={{ padding: "6px 0", borderBottom: "1px dashed var(--line)" }}>
                <div style={{ display: "flex", gap: 6, alignItems: "baseline" }}>
                  <b style={{ color: colorOf(snap, m.from), fontSize: 12.5 }}>{m.from}</b>
                  <span className={`tp ${m.type}`} style={{ fontSize: 11 }}>{m.type}</span>
                  <span style={{ fontSize: 11.5, color: "var(--dim2)" }}>#{m.n}</span>
                  <time style={{ fontSize: 11.5, color: "var(--dim2)", marginLeft: "auto" }}>{rel(m.at)}</time>
                </div>
                {/* textul întreg: firul nu mai taie mesajele lungi */}
                <div className="mdtext" style={{ fontSize: 12.5, lineHeight: 1.45, wordBreak: "break-word" }}
                  onClick={(e) => {
                    const dl = (e.target as HTMLElement).closest<HTMLElement>("[data-doc]");
                    if (dl?.dataset.doc) { ctx.openDoc(dl.dataset.doc); return; }
                    const at = (e.target as HTMLElement).closest<HTMLElement>("[data-atas]");
                    if (at?.dataset.atas) { ctx.openDialog(<AtasDialog ctx={ctx} id={Number(at.dataset.atas)} autor={m.from} msgN={m.n} />, true); return; }
                    mdClick(jump, ctx.toast)(e);
                  }}
                  dangerouslySetInnerHTML={{ __html: injectAtasamente(md(m.text || "", false, true)) }} />
                <div className="row">
                  <button className="btn sm" onClick={() => { setThread(null); void jump(m.n); }}>↑ sari la mesaj</button>
                  <button className="btn sm" onClick={async () => {
                    setThread(null);
                    if (!(await ensureLoaded(m.n))) return;
                    reply(m.n);
                  }}>Răspunde</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {away && (
        <button className="newpill" title="Mergi la ultimul mesaj" onClick={() => {
          setAway(false);
          if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
          markSeen();
        }}>↓ {unseen > 0 ? plural(unseen, "mesaj nou", "mesaje noi") : "La ultimul mesaj"}</button>
      )}
      </div>

      <ComentariuSelectie snap={snap} msgs={msgs} sid={sid} from={from} log={logRef}
        api={ctx.api} toast={ctx.toast} refresh={ctx.refresh} />

      <footer className={`composer${drag ? " drop" : ""}`}>
        <div className="cbox">
          <div className="crow2">
            <div ref={destRef} className="cdrop">
              {(() => {
                const activePrev = preview.filter((it) => it.acum);
                const secDoar = multi.size === 0 && to === "toți" && activePrev.length === 1
                  && Boolean(activePrev[0].secretar || snap.secretar === activePrev[0].handle)
                  ? activePrev[0] : null;
                const eticheta = multi.size >= 2
                  ? `${multi.size} aleși`
                  : to !== "toți"
                    ? `${snap.secretar === to ? "⭐ " : ""}${to}`
                    : secDoar
                      ? `toți (⭐ ${secDoar.handle})`
                      : "toți";
                const titluBtn = multi.size >= 2
                  ? `Mesaj comun, livrat doar la: ${[...multi].join(", ")}`
                  : secDoar
                    ? `toți (răspunde doar secretarul ${secDoar.handle})`
                    : "Alege destinatarul (sau mai mulți)";
                return (
                  <button type="button" className="cdrop-btn" aria-label="Destinatar" data-testid="destinatar-btn"
                    data-value={to} aria-expanded={destOpen} title={titluBtn}
                    onClick={() => { setTipOpen(false); setDestOpen((v) => !v); }}>
                    <span>{eticheta}</span>
                    <span className="chev" aria-hidden="true">▾</span>
                  </button>
                );
              })()}
              {destOpen && (() => {
                const byHandle = new Map(preview.map((it) => [it.handle, it]));
                const participanti = snap.participants.filter((p) => p.status !== "eliminat" && p.handle !== from);
                const eToToti = multi.size === 0 && to === "toți";
                return (
                  <div className="cdrop-pop" data-testid="destinatar-popover" role="menu" aria-label="Alege destinatarul"
                    style={{ minWidth: 260 }}>
                    <button type="button" role="menuitem" className={`cdrop-item${eToToti ? " on" : ""}`}
                      data-testid="dest-opt-toti"
                      onClick={() => { alegeDestinatar("toți"); setDestOpen(false); }}>
                      <span className="cdrop-name">toți</span>
                      <span className="cdrop-meta">mesaj comun</span>
                    </button>
                    {participanti.map((p) => {
                      const info = byHandle.get(p.handle);
                      const eSec = Boolean(info?.secretar || snap.secretar === p.handle);
                      const bifa = multi.size > 0 ? multi.has(p.handle) : to === p.handle;
                      const nota = [
                        info?.avertisment || (info?.motiv && info.motiv !== "chat comun" && info.motiv !== "destinatar" ? info.motiv : ""),
                        info?.context || "",
                      ].filter(Boolean).join(" · ");
                      return (
                        <button key={p.handle} type="button" role="menuitemcheckbox" aria-checked={bifa}
                          data-testid={`dest-opt-${p.handle}`}
                          className={`cdrop-item${bifa ? " on" : ""}`}
                          onClick={() => toggleDestinatar(p.handle)}>
                          <span className="cdrop-l">
                            <input type="checkbox" readOnly checked={bifa} tabIndex={-1} />
                            <span className="cdrop-name">
                              {eSec ? "⭐ " : ""}{numeAfisat(snap, p.handle)}
                            </span>
                          </span>
                          {nota && (
                            <span className={`cdrop-meta${info?.avertisment ? " warn" : ""}`}>{nota}</span>
                          )}
                        </button>
                      );
                    })}
                    <hr className="cdrop-sep" />
                    <button type="button" role="menuitem" className="cdrop-item" data-testid="intreaba-pe-toti-btn"
                      title="Întrebare oarbă într-un singur pas: fiecare model răspunde sigilat, dezvăluire simultană"
                      onClick={() => { setDestOpen(false); ctx.openDialog(<IntreabaPeTotiDialog ctx={ctx} />); }}>
                      <span className="cdrop-name">Întreabă-i pe toți (sigilat)</span>
                    </button>
                  </div>
                );
              })()}
            </div>
            <div ref={tipRef} className="cdrop">
              <button type="button" className="cdrop-btn" aria-label="Tipul mesajului" data-testid="tip-mesaj-btn"
                aria-expanded={tipOpen} title="Tip mesaj"
                onClick={() => { setDestOpen(false); setTipOpen((v) => !v); }}>
                <span>{type}</span>
                <span className="chev" aria-hidden="true">▾</span>
              </button>
              {tipOpen && (
                <div className="cdrop-pop" data-testid="tip-mesaj-popover" role="menu" aria-label="Alege tipul mesajului"
                  style={{ minWidth: 150 }}>
                  {["info", "decizie", "întrebare", "propunere", "blocaj"].map((tOpt) => (
                    <button key={tOpt} type="button" role="menuitemradio" aria-checked={type === tOpt}
                      data-testid={`tip-opt-${tOpt}`}
                      className={`cdrop-item${type === tOpt ? " on" : ""}`}
                      onClick={() => { setType(tOpt); setTipOpen(false); }}>
                      <span className="cdrop-name">{tOpt}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button className="ibtn priv-toggle" disabled={to === "toți" || multi.size > 0}
              title={to === "toți" || multi.size > 0
                ? "Mesaj privat — alege un singur destinatar"
                : privat ? "Mesajul va fi PRIVAT: îl vedeți doar tu și destinatarul. Dezactivează"
                  : "Trimite mesajul doar destinatarului ales (privat)"}
              aria-label="Mesaj privat" aria-pressed={privat}
              onClick={() => setPrivat((p) => !p)}>
              <Icon name="lock" className="s14" />
              privat<span className="sr-legacy">{privat ? "🔒 Privat: da" : "🔒 Privat: nu"}</span>
            </button>
          </div>
          {replyToN != null && (
            <div style={{ display: "flex", padding: "9px 12px 0", alignItems: "center" }}>
              <span className="rchip">răspunzi lui #{replyToN}{replyMsg ? ` · ${replyMsg.from}` : ""}
                <button title="Anulează răspunsul" aria-label="Anulează răspunsul"
                  onClick={renuntaLaRaspuns}><Icon name="x" className="s14" /></button>
              </span>
            </div>
          )}
          {men.meniu}
          {sugestii.length > 0 && (
            <div className="slash-meniu" role="listbox" aria-label={`Comenzile lui ${to}`}>
              {sugestii.map((c, i) => (
                <div key={c.name} role="option" aria-selected={i === slashIdx % sugestii.length}
                  className={"slash-opt" + (i === slashIdx % sugestii.length ? " sel" : "")}
                  onMouseDown={(e) => { e.preventDefault(); alegeSlash(c.name); }}>
                  <b>/{c.name}</b>{c.inputHint ? <i> {c.inputHint}</i> : null}
                  <span>{c.description}</span>
                </div>
              ))}
            </div>
          )}
          {slashQ !== null && !agentTinta && (
            <div className="slash-nota">Alege un agent ca destinatar (nu «toți») ca să folosești comenzile lui.</div>
          )}
          {atas.length > 0 && (
            <div className="atas-tray" aria-label="Atașamente">
              <span className="vb" style={{ fontSize: 11 }}>
                pentru: {multi.size >= 2 ? [...multi].join(", ") : to}
              </span>
              {atas.map((a, i) => (
                <span className="atas-chip" key={i} title={a.name}>
                  {a.previzualizare ? <img alt="" src={a.previzualizare} /> : <Icon name="file" className="s14" />}
                  <span className="atas-nume">{a.name}</span>
                  <button aria-label={`Scoate ${a.name}`} onClick={() => setAtas((p) => p.filter((_, j) => j !== i))}>×</button>
                </span>
              ))}
            </div>
          )}
          <textarea id="ptext" ref={taRef} rows={2} value={text}
            placeholder={`Scrie ca ${from}… (${enterRandNou ? "Enter = rând nou, trimiți cu butonul" : "Enter = trimite · Shift+Enter = rând nou"} · lipește/trage poze sau .md)`}
            onChange={(e) => {
              setText(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = Math.min(130, e.target.scrollHeight) + "px";
              localStorage.setItem(keyS(sid, "draft"), e.target.value);
              men.urmareste(e.target.value, e.target.selectionStart ?? e.target.value.length);
            }}
            onPaste={trateazaPaste}
            onBlur={(e) => { if (!e.relatedTarget) men.inchide(); }}
            onKeyDown={(e) => {
              if (sugestii.length) {
                if (e.key === "ArrowDown") { e.preventDefault(); setSlashIdx((i) => (i + 1) % sugestii.length); return; }
                if (e.key === "ArrowUp") { e.preventDefault(); setSlashIdx((i) => (i + sugestii.length - 1) % sugestii.length); return; }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && text !== `/${sugestii[slashIdx % sugestii.length].name}`)) {
                  e.preventDefault(); alegeSlash(sugestii[slashIdx % sugestii.length].name); return;
                }
              }
              if (men.tasta(e)) return;
              // Enter care confirmă o compoziție IME (japoneză, chineză…) nu trimite mesajul
              if (e.key === "Enter" && !e.shiftKey && !enterRandNou && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
            }} />
          <div className="crow3">
            <div className="chat-meniu-wrap">
              <button className="ibtn" title="Întrebare sigilată, comenzi, răspunsuri pregătite" aria-label="Mai multe la scris"
                aria-expanded={meniu === "plus"} onClick={() => setMeniu((v) => (v === "plus" ? "" : "plus"))}>
                <Icon name="plus" />
              </button>
              {meniu === "plus" && (
                <div className="chat-meniu sus" role="menu" aria-label="La scris">
                  <button role="menuitem" onClick={() => { setMeniu(""); ctx.openDialog(<IntreabaPeTotiDialog ctx={ctx} />); }}>
                    <Icon name="lock" className="s14" />Întrebare oarbă către toți…</button>
                  <button role="menuitem" disabled={!agentTinta?.slashCommands?.length}
                    title={!agentTinta ? "Alege întâi un agent ca destinatar"
                      : !agentTinta.slashCommands?.length ? "Agentul nu anunță comenzi slash" : undefined}
                    onClick={() => {
                      setMeniu("");
                      setText((vechi) => {
                        const nou = vechi.trim() ? vechi : "/";
                        localStorage.setItem(keyS(sid, "draft"), nou);
                        return nou;
                      });
                      requestAnimationFrame(() => taRef.current?.focus());
                    }}>
                    <Icon name="terminal" className="s14" />Comandă slash…</button>
                  <hr />
                  {DE_GATA.map((g) => (
                    <button key={g} role="menuitem" onClick={() => {
                      setMeniu("");
                      const next = text.trim() ? `${text.trimEnd()}\n${g}` : g;
                      setText(next); localStorage.setItem(keyS(sid, "draft"), next);
                      requestAnimationFrame(() => taRef.current?.focus());
                    }}>{g}</button>
                  ))}
                </div>
              )}
            </div>
            <button className="ibtn" title="Menționează unul sau mai mulți agenți (sau scrie @)" aria-label="Menționează un agent"
              onClick={() => {
                const ta = taRef.current;
                const start = ta?.selectionStart ?? text.length;
                const spatiu = start > 0 && !/\s/.test(text[start - 1]) ? " " : "";
                // cu destinatar deja ales îl menționează direct; pe «toți» deschide lista
                const semn = spatiu + (to !== "toți" ? `@${to} ` : "@");
                const next = text.slice(0, start) + semn + text.slice(ta?.selectionEnd ?? start);
                setText(next);
                localStorage.setItem(keyS(sid, "draft"), next);
                men.urmareste(next, start + semn.length);
                requestAnimationFrame(() => { ta?.focus(); ta?.setSelectionRange(start + semn.length, start + semn.length); });
              }}><Icon name="at" /></button>
            <button className="ibtn" title="Încarcă document .md / .txt" aria-label="Atașează un document"
              onClick={() => fileRef.current?.click()}>
              <Icon name="clip" /><span className="sr-legacy">📎 Doc</span>
            </button>
            <button className="ibtn" title="Atașează o imagine sau un fișier text la mesaj (merge direct la agent)" aria-label="Atașează imagine sau fișier la mesaj"
              onClick={() => atasRef.current?.click()}><Icon name="img" /></button>
            <input ref={atasRef} type="file" multiple className="hidden"
              accept="image/png,image/jpeg,image/webp,image/gif,.md,.txt,.json,.csv,.log,.diff,.patch,.py,.ts,.tsx,.js,.rs,.toml,.yaml,.yml,.html,.css,.sh,.sql"
              onChange={(e) => { void adaugaAtas(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            <span className="crow-hint">{enterRandNou ? "@mențiune" : "Enter trimite · @mențiune"}</span>
            <input ref={fileRef} type="file" className="hidden" accept=".md,.txt,.json,.csv,.log,.diff,.patch"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) ctx.openDialog(<NewDocDialog ctx={ctx} presetName={f.name} presetText={await f.text()} from={from} />, true);
                e.target.value = "";
              }} />
            <button className="sendbtn" disabled={(!text.trim() && !atas.length) || sending} title="Trimite mesajul"
              aria-label="Trimite mesajul" onClick={send}>
              <Icon name="send" className="s15" /><span className="sr-legacy">Trimite</span>
            </button>
          </div>
          {(() => {
            const secIndisp = preview.find((it) => (it.secretar || snap.secretar === it.handle)
              && (Boolean(it.avertisment) || (!it.acum && it.motiv && /(oprit|fără cotă)/i.test(it.motiv))));
            const msg = secIndisp ? (secIndisp.avertisment || secIndisp.motiv) : null;
            return msg ? (
              <div style={{ padding: "3px 10px 6px" }}>
                <span data-testid="avertisment-secretar" className="vb warn" style={{ fontSize: 11.5 }}>
                  ⚠ {msg}
                </span>
              </div>
            ) : null;
          })()}
        </div>
      </footer>
    </section>
  );
});

/** T4 (#191) — dialog «Întreabă-i pe toți»: întrebare oarbă într-un singur pas. */
function IntreabaPeTotiDialog({ ctx }: { ctx: ViewProps }) {
  const [ocupat, odata] = useOcupat();
  const [qText, setQText] = React.useState("");
  const [termen, setTermen] = React.useState("10");
  const trimite = () => {
    const t = qText.trim();
    if (!t) return;
    const min = Math.max(1, Number(termen) || 10);
    odata(() => ctx.act(async () => {
      const r = await ctx.api.createBlindQuestion(ctx.sid, t, min);
      ctx.closeDialog();
      ctx.toast(`Întrebare oarbă #${r.id} trimisă (termen ${min} min).`);
    }));
  };
  return (
    <div>
      <h3>Întreabă-i pe toți (răspunsuri sigilate)</h3>
      <p className="ddesc">Fiecare model răspunde fără să-i vadă pe ceilalți; răspunsurile se dezvăluie odată sau la termen.</p>
      <div className="field">
        <label>Întrebare</label>
        <textarea data-testid="intrebare-oarba-text" rows={3} value={qText}
          placeholder="Ex.: Ce variantă alegem pentru cache?"
          onChange={(e) => setQText(e.target.value)} />
      </div>
      <div className="field">
        <label>Termen limită (minute)</label>
        <input data-testid="intrebare-oarba-termen" type="number" min={1} max={120}
          value={termen} onChange={(e) => setTermen(e.target.value)} />
      </div>
      <div className="dfoot">
        <button type="button" className="btn ghost" onClick={ctx.closeDialog}>Anulează</button>
        <button type="button" className="btn pri" data-testid="intrebare-oarba-trimite"
          disabled={ocupat || !qText.trim()} onClick={trimite}>Trimite întrebare oarbă</button>
      </div>
    </div>
  );
}

function IntrebareOarbaStatusDialog({ det, onClose }: {
  det: import("../api/types").BlindQuestionDetail; onClose: () => void;
}) {
  return (
    <div data-testid="intrebare-oarba-status">
      <h3>Întrebare oarbă #{det.id} — {det.stare === "dezvaluita" ? "dezvăluită" : "sigilată"}</h3>
      <p className="ddesc">{det.text}</p>
      <div className="dbody" style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
        {det.stare === "dezvaluita" ? (
          <>
            {det.raspunsuri.length > 0 ? det.raspunsuri.map((r) => (
              <div key={r.de} className="item"><div className="itmain"><b>{r.de}</b>: {r.text}</div></div>
            )) : <div style={{ color: "var(--dim)" }}>Niciun răspuns.</div>}
            {det.lipsesc.length > 0 && (
              <div style={{ color: "var(--dim)" }}>Lipsesc: {det.lipsesc.join(", ")}</div>
            )}
          </>
        ) : (
          <div style={{ color: "var(--dim)" }}>
            Răspunsurile sunt sigilate până răspund toți sau expiră termenul ({det.termenMin} min).
          </div>
        )}
      </div>
      <div className="dfoot">
        <button type="button" className="btn pri" onClick={onClose}>Închide</button>
      </div>
    </div>
  );
}
