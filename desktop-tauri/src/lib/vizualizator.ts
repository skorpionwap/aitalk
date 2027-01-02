// Vizualizator interactiv de imagini (lightbox fullscreen) pentru chat, documente și planuri.
// Funcționează peste orice <img> hidratat de lib/imagini.ts și din dialogul de atașamente.
// Instrumente: zoom cu rotița mouse-ului ancorat la cursor, pan/drag, +/−, Potrivește, 1:1,
// rotire ±90°, schimbare fundal (întunecat / grilă transparență / deschis), copiere, descărcare,
// navigare galerie (←/→), editare/adnotare pe canvas și trimitere înapoi către agentul autor.
import {
  CULORI_ADNOTARE,
  GROSIMI_ADNOTARE,
  deseneazaAdnotari,
  exportaImagineAdnotata,
  extrageNoteText,
  punctInImagine,
  urmatorulNumarNota,
  type Adnotare,
  type UnealtaAdnotare,
} from "./adnotare";

export interface ElementImagine {
  src: string;
  alt?: string;
  nume?: string;
  mime?: string;
  /** Agentul care a trimis imaginea în chat (folosit pentru trimiterea directă înapoi). */
  autor?: string;
  /** Numărul mesajului din chat din care provine imaginea. */
  msgN?: number;
}

export interface PayloadTrimitereAdnotare {
  file: File;
  autor?: string;
  msgN?: number;
  note: string[];
  mesaj: string;
}

type HandlerTrimitere = (p: PayloadTrimitereAdnotare) => Promise<void>;

let handlerTrimitere: HandlerTrimitere | null = null;

/** Înregistrează callback-ul (din Chat) care trimite imaginea adnotată înapoi către agent. */
export function inregistreazaTrimitereAdnotare(fn: HandlerTrimitere | null) {
  handlerTrimitere = fn;
}

const MIN_SCARA = 0.05;
const MAX_SCARA = 8;
const PAS_ZOOM = 1.25;

let curent: { inchide: () => void } | null = null;

/** Închide vizualizatorul activ, dacă există. */
export function inchideVizualizator() {
  if (curent) curent.inchide();
}

/** Întoarce dacă vizualizatorul este deschis acum. */
export function vizualizatorDeschis(): boolean {
  return curent !== null;
}

function numeFisier(el: ElementImagine, cuPrefixAdnotat = false): string {
  const baza = (el.nume || el.alt || "imagine").trim().replace(/[\\/:*?"<>|\r\n]+/g, "_").slice(0, 80) || "imagine";
  if (cuPrefixAdnotat) {
    const faraExt = baza.replace(/\.(png|jpe?g|webp|gif)$/i, "");
    return `adnotat-${faraExt || "imagine"}.png`;
  }
  if (/\.(png|jpe?g|webp|gif)$/i.test(baza)) return baza;
  const ext = el.mime === "image/jpeg" || /^data:image\/jpeg/.test(el.src) ? ".jpg"
    : el.mime === "image/webp" || /^data:image\/webp/.test(el.src) ? ".webp"
    : el.mime === "image/gif" || /^data:image\/gif/.test(el.src) ? ".gif"
    : ".png";
  return baza + ext;
}

function dataUrlLaBlob(src: string): Blob | null {
  const m = src.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  try {
    const bin = atob(m[2]);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return new Blob([buf], { type: m[1] });
  } catch {
    return null;
  }
}

async function copiazaImagine(img: HTMLImageElement, src: string, adnotari: Adnotare[], rot: number): Promise<boolean> {
  try {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return false;
    let blob: Blob | null = null;
    if (adnotari.length && img.naturalWidth > 0) {
      const out = await exportaImagineAdnotata(img, adnotari, rot, "imagine.png");
      blob = out.blob;
    } else if (src.startsWith("data:image/png;base64,")) {
      blob = dataUrlLaBlob(src);
    } else if (typeof document !== "undefined" && img.naturalWidth > 0) {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext("2d");
      if (g) {
        g.drawImage(img, 0, 0);
        blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
      }
    }
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function buton(cls: string, eticheta: string, titlu: string, fn: () => void, testId?: string): HTMLButtonElement {
  const b = el("button", cls, eticheta);
  b.type = "button";
  b.title = titlu;
  b.setAttribute("aria-label", titlu);
  if (testId) b.dataset.testid = testId;
  b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
  return b;
}

const UNELTE: { id: UnealtaAdnotare; eticheta: string; titlu: string }[] = [
  { id: "mana", eticheta: "✋ Mână", titlu: "Mută / trage imaginea" },
  { id: "creion", eticheta: "✎ Creion", titlu: "Desen liber" },
  { id: "marker", eticheta: "🖍 Subliniază", titlu: "Evidențiator / subliniere" },
  { id: "cerc", eticheta: "◯ Cerc", titlu: "Încercuiește o zonă" },
  { id: "dreptunghi", eticheta: "▭ Zonă", titlu: "Marchează o zonă dreptunghiulară" },
  { id: "sageata", eticheta: "↗ Săgeată", titlu: "Trage o săgeată" },
  { id: "text", eticheta: "T Comentariu", titlu: "Adaugă un comentariu text pe imagine" },
];

/** Deschide vizualizatorul interactiv pentru o listă de imagini, la indexul dat. */
export function deschideVizualizator(lista: ElementImagine[], indexStart = 0): () => void {
  if (!lista.length) return () => {};
  inchideVizualizator();

  const focusAnterior = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let idx = Math.max(0, Math.min(lista.length - 1, indexStart));
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let rot = 0;
  let fundal: "dark" | "checker" | "light" = "dark";
  let statusTimer = 0;
  let trage = false;
  let aMiscat = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragTx = 0;
  let dragTy = 0;

  // Stare editare / adnotare
  let editMode = false;
  let unealta: UnealtaAdnotare = "creion";
  let culoare = CULORI_ADNOTARE[0].cod;
  let grosime: number = GROSIMI_ADNOTARE[1].factor;
  let adnotari: Adnotare[] = [];
  let refacere: Adnotare[] = [];
  let inDesen: Adnotare | null = null;
  let activTextInput: HTMLInputElement | null = null;
  let trimitereInCurs = false;

  const overlay = el("div", "imgv-overlay");
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Vizualizator de imagini");
  overlay.tabIndex = -1;
  overlay.dataset.fundal = fundal;

  // Antet
  const head = el("div", "imgv-head");
  const titluWrap = el("div", "imgv-title-wrap");
  const titlu = el("div", "imgv-title");
  const meta = el("div", "imgv-meta");
  titluWrap.append(titlu, meta);

  const headRight = el("div", "imgv-head-actions");
  const bInchide = buton("imgv-btn imgv-close", "×", "Închide (Esc)", () => inchide(), "imgv-close");
  headRight.append(bInchide);
  head.append(titluWrap, headRight);

  // Scenă (imagine + canvas suprapus cu aceeași transformare)
  const stage = el("div", "imgv-stage");
  const img = el("img", "imgv-img");
  img.draggable = false;
  const canvas = el("canvas", "imgv-canvas");
  canvas.dataset.testid = "imgv-canvas";
  stage.append(img, canvas);

  // Navigări galerie
  const bPrev = buton("imgv-nav imgv-prev", "‹", "Imaginea anterioară (←)", () => mergi(-1), "imgv-prev");
  const bNext = buton("imgv-nav imgv-next", "›", "Imaginea următoare (→)", () => mergi(1), "imgv-next");
  if (lista.length > 1) {
    stage.append(bPrev, bNext);
  }

  // Toast mic în interiorul vizualizatorului
  const msg = el("div", "imgv-msg");
  msg.setAttribute("aria-live", "polite");
  const arataMesaj = (text: string) => {
    msg.textContent = text;
    msg.classList.add("on");
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => msg.classList.remove("on"), 1800);
  };

  // Bara de adnotare (apare în modul Editează)
  const editBar = el("div", "imgv-edit-bar");
  editBar.dataset.testid = "imgv-edit-bar";
  editBar.hidden = true;

  const butoaneUnelte = new Map<UnealtaAdnotare, HTMLButtonElement>();
  const grupUnelte = el("div", "imgv-edit-group");
  for (const u of UNELTE) {
    const b = buton("imgv-btn imgv-tool", u.eticheta, u.titlu, () => {
      inchideInputText();
      unealta = u.id;
      actualizaToolbarEdit();
    }, `imgv-tool-${u.id}`);
    butoaneUnelte.set(u.id, b);
    grupUnelte.append(b);
  }

  const butoaneCulori = new Map<string, HTMLButtonElement>();
  const grupCulori = el("div", "imgv-edit-group");
  for (const c of CULORI_ADNOTARE) {
    const sw = el("button", "imgv-swatch");
    sw.type = "button";
    sw.title = c.nume;
    sw.setAttribute("aria-label", `Culoare: ${c.nume}`);
    sw.style.background = c.cod;
    sw.dataset.testid = `imgv-color-${c.cod.slice(1)}`;
    sw.addEventListener("click", (e) => {
      e.stopPropagation();
      culoare = c.cod;
      actualizaToolbarEdit();
    });
    butoaneCulori.set(c.cod, sw);
    grupCulori.append(sw);
  }

  const butoaneGrosime = new Map<number, HTMLButtonElement>();
  const grupGrosime = el("div", "imgv-edit-group");
  for (const g of GROSIMI_ADNOTARE) {
    const b = buton("imgv-btn imgv-size", g.nume[0], `Grosime: ${g.nume}`, () => {
      grosime = g.factor;
      actualizaToolbarEdit();
    }, `imgv-size-${g.factor}`);
    butoaneGrosime.set(g.factor, b);
    grupGrosime.append(b);
  }

  const bUndo = buton("imgv-btn", "↶", "Anulează (Ctrl+Z)", () => undo(), "imgv-undo");
  const bRedo = buton("imgv-btn", "↷", "Refă (Ctrl+Y)", () => redo(), "imgv-redo");
  const bClear = buton("imgv-btn", "Golește", "Șterge toate adnotările", () => {
    inchideInputText();
    if (!adnotari.length) return;
    refacere = [];
    adnotari = [];
    reDeseneaza();
    actualizaToolbarEdit();
    arataMesaj("Adnotările au fost șterse.");
  }, "imgv-clear");

  // Input opțional + buton de trimitere înapoi către agentul care a trimis poza
  const sendWrap = el("div", "imgv-send-wrap");
  const replyInput = el("input", "imgv-reply-input");
  replyInput.type = "text";
  replyInput.dataset.testid = "imgv-reply-input";
  replyInput.placeholder = "Comentariu opțional…";
  replyInput.setAttribute("aria-label", "Comentariu opțional pentru agent");

  const bTrimite = buton("imgv-btn imgv-btn-pri", "Trimite înapoi", "Trimite imaginea adnotată înapoi agentului", () => {
    void trimiteInapoi();
  }, "imgv-send");
  sendWrap.append(replyInput, bTrimite);

  editBar.append(
    grupUnelte,
    el("span", "imgv-sep"),
    grupCulori,
    el("span", "imgv-sep"),
    grupGrosime,
    el("span", "imgv-sep"),
    bUndo,
    bRedo,
    bClear,
    el("span", "imgv-sep"),
    sendWrap,
  );

  // Bara de instrumente principală
  const bar = el("div", "imgv-bar");
  const bEdit = buton("imgv-btn imgv-edit-toggle", "✎ Editează", "Desenează, încercuiește sau adaugă comentarii pe imagine", () => {
    editMode = !editMode;
    if (!editMode) inchideInputText();
    actualizaToolbarEdit();
  }, "imgv-edit");
  const sep0 = el("span", "imgv-sep");
  const bZoomOut = buton("imgv-btn", "−", "Micșorează (−)", () => zoomLa(scale / PAS_ZOOM, 0, 0), "imgv-zoom-out");
  const bZoomPct = buton("imgv-btn imgv-pct", "100%", "Potrivește la fereastră (0)", () => potriveste(), "imgv-zoom-pct");
  const bZoomIn = buton("imgv-btn", "+", "Mărește (+)", () => zoomLa(scale * PAS_ZOOM, 0, 0), "imgv-zoom-in");
  const sep1 = el("span", "imgv-sep");
  const bFit = buton("imgv-btn", "Potrivește", "Potrivește la fereastră (0)", () => potriveste(), "imgv-fit");
  const bUnu = buton("imgv-btn", "1:1", "Mărime reală 100% (1)", () => { scale = 1; tx = 0; ty = 0; aplica(); }, "imgv-1to1");
  const sep2 = el("span", "imgv-sep");
  const bRotL = buton("imgv-btn", "↺", "Rotește la stânga", () => { rot = (rot - 90) % 360; potriveste(); }, "imgv-rot-l");
  const bRotR = buton("imgv-btn", "↻", "Rotește la dreapta (R)", () => { rot = (rot + 90) % 360; potriveste(); }, "imgv-rot-r");
  const bBg = buton("imgv-btn", "◐", "Schimbă fundalul (întunecat / grilă / deschis)", () => {
    fundal = fundal === "dark" ? "checker" : fundal === "checker" ? "light" : "dark";
    overlay.dataset.fundal = fundal;
    arataMesaj(fundal === "dark" ? "Fundal întunecat" : fundal === "checker" ? "Grilă transparență" : "Fundal deschis");
  }, "imgv-bg");
  const sep3 = el("span", "imgv-sep");
  const bCopy = buton("imgv-btn", "Copiază", "Copiază imaginea în clipboard", async () => {
    const ok = await copiazaImagine(img, lista[idx].src, adnotari, rot);
    arataMesaj(ok ? "Imagine copiată." : "Nu s-a putut copia imaginea.");
  }, "imgv-copy");
  const bDl = buton("imgv-btn", "Descarcă", "Descarcă imaginea", async () => {
    const a = document.createElement("a");
    let urlRevoke: string | null = null;
    if (adnotari.length && img.naturalWidth > 0) {
      try {
        const out = await exportaImagineAdnotata(img, adnotari, rot, numeFisier(lista[idx]));
        urlRevoke = URL.createObjectURL(out.blob);
        a.href = urlRevoke;
        a.download = out.file.name;
      } catch {
        a.href = lista[idx].src;
        a.download = numeFisier(lista[idx]);
      }
    } else {
      a.href = lista[idx].src;
      a.download = numeFisier(lista[idx]);
    }
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (urlRevoke) window.setTimeout(() => URL.revokeObjectURL(urlRevoke!), 500);
    arataMesaj(`Descărcare: ${a.download}`);
  }, "imgv-download");

  bar.append(bEdit, sep0, bZoomOut, bZoomPct, bZoomIn, sep1, bFit, bUnu, sep2, bRotL, bRotR, bBg, sep3, bCopy, bDl);
  overlay.append(head, stage, msg, editBar, bar);

  const sincronizeazaCanvas = () => {
    const natW = img.naturalWidth || 0;
    const natH = img.naturalHeight || 0;
    if (natW > 0 && natH > 0) {
      if (canvas.width !== natW) canvas.width = natW;
      if (canvas.height !== natH) canvas.height = natH;
      canvas.style.width = `${natW}px`;
      canvas.style.height = `${natH}px`;
      reDeseneaza();
    }
  };

  const reDeseneaza = () => {
    const natW = canvas.width;
    const natH = canvas.height;
    if (!natW || !natH) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    deseneazaAdnotari(ctx, adnotari, natW, natH, inDesen);
  };

  const inchideInputText = () => {
    if (activTextInput) {
      activTextInput.remove();
      activTextInput = null;
    }
  };

  const undo = () => {
    inchideInputText();
    if (!adnotari.length) return;
    const ultim = adnotari.pop()!;
    refacere.push(ultim);
    reDeseneaza();
    actualizaToolbarEdit();
  };

  const redo = () => {
    inchideInputText();
    if (!refacere.length) return;
    adnotari.push(refacere.pop()!);
    reDeseneaza();
    actualizaToolbarEdit();
  };

  const actualizaToolbarEdit = () => {
    bEdit.classList.toggle("is-active", editMode);
    bEdit.setAttribute("aria-pressed", editMode ? "true" : "false");
    editBar.hidden = !editMode;
    overlay.classList.toggle("is-editing", editMode);
    stage.classList.toggle("is-drawing", editMode && unealta !== "mana");
    canvas.classList.toggle("is-interactive", editMode && unealta !== "mana");
    canvas.dataset.unealta = unealta;

    for (const [id, b] of butoaneUnelte) {
      b.classList.toggle("is-active", id === unealta);
      b.setAttribute("aria-pressed", id === unealta ? "true" : "false");
    }
    for (const [cod, sw] of butoaneCulori) {
      sw.classList.toggle("is-active", cod === culoare);
      sw.setAttribute("aria-pressed", cod === culoare ? "true" : "false");
    }
    for (const [factor, b] of butoaneGrosime) {
      b.classList.toggle("is-active", factor === grosime);
      b.setAttribute("aria-pressed", factor === grosime ? "true" : "false");
    }

    bUndo.disabled = adnotari.length === 0;
    bRedo.disabled = refacere.length === 0;
    bClear.disabled = adnotari.length === 0;

    const it = lista[idx];
    const autorTinta = it.autor && it.autor !== "owner" ? it.autor : undefined;
    const poateTrimite = Boolean(handlerTrimitere);
    sendWrap.hidden = !poateTrimite;
    bTrimite.disabled = trimitereInCurs;
    bTrimite.textContent = trimitereInCurs
      ? "Se trimite…"
      : autorTinta
        ? `Trimite lui @${autorTinta}`
        : "Trimite în chat";
    replyInput.placeholder = autorTinta
      ? `Comentariu pentru @${autorTinta}…`
      : "Comentariu opțional…";
  };

  const trimiteInapoi = async () => {
    if (trimitereInCurs || !handlerTrimitere) return;
    inchideInputText();
    const it = lista[idx];
    trimitereInCurs = true;
    actualizaToolbarEdit();
    try {
      const out = await exportaImagineAdnotata(img, adnotari, rot, numeFisier(it));
      const note = extrageNoteText(adnotari);
      await handlerTrimitere({
        file: out.file,
        autor: it.autor,
        msgN: it.msgN,
        note,
        mesaj: replyInput.value.trim(),
      });
      inchide();
    } catch (e) {
      trimitereInCurs = false;
      actualizaToolbarEdit();
      arataMesaj((e as Error).message || "Nu s-a putut trimite imaginea.");
    }
  };

  const aplica = () => {
    const s = Math.max(MIN_SCARA, Math.min(MAX_SCARA, scale));
    scale = s;
    const t = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${s.toFixed(4)}) rotate(${rot}deg)`;
    img.style.transform = t;
    canvas.style.transform = t;
    bZoomPct.textContent = `${Math.round(s * 100)}%`;
    stage.classList.toggle("is-dragging", trage);
  };

  const actualizaMeta = () => {
    const it = lista[idx];
    const dims = img.naturalWidth > 0 ? `${img.naturalWidth} × ${img.naturalHeight} px` : "";
    const pos = lista.length > 1 ? `${idx + 1} / ${lista.length}` : "";
    const autorInfo = it.autor && it.autor !== "owner" ? `de la @${it.autor}` : "";
    meta.textContent = [pos, autorInfo, dims, rot ? `${rot}°` : ""].filter(Boolean).join(" · ");
    titlu.textContent = it.nume || it.alt || "Imagine";
  };

  const potriveste = () => {
    const rect = stage.getBoundingClientRect();
    const availW = Math.max(120, (rect.width || window.innerWidth) - 48);
    const availH = Math.max(120, (rect.height || window.innerHeight - 160) - 36);
    const natW = img.naturalWidth || 0;
    const natH = img.naturalHeight || 0;
    const intors = Math.abs(rot) % 180 === 90;
    const effW = intors ? natH : natW;
    const effH = intors ? natW : natH;
    if (effW > 0 && effH > 0) {
      scale = Math.min(1, availW / effW, availH / effH);
    } else {
      scale = 1;
    }
    tx = 0;
    ty = 0;
    aplica();
    actualizaMeta();
    sincronizeazaCanvas();
  };

  const zoomLa = (nouaScara: number, px: number, py: number) => {
    const s = Math.max(MIN_SCARA, Math.min(MAX_SCARA, nouaScara));
    const factor = s / (scale || 1);
    tx = px - (px - tx) * factor;
    ty = py - (py - ty) * factor;
    scale = s;
    aplica();
  };

  const incarcaCurent = () => {
    inchideInputText();
    adnotari = [];
    refacere = [];
    inDesen = null;
    replyInput.value = "";
    const it = lista[idx];
    rot = 0;
    tx = 0;
    ty = 0;
    scale = 1;
    img.alt = it.alt || it.nume || "imagine";
    img.src = it.src;
    actualizaMeta();
    actualizaToolbarEdit();
    if (img.complete && img.naturalWidth > 0) {
      potriveste();
    } else {
      img.onload = () => potriveste();
    }
    bPrev.disabled = lista.length <= 1;
    bNext.disabled = lista.length <= 1;
  };

  const mergi = (delta: number) => {
    if (lista.length <= 1) return;
    idx = (idx + delta + lista.length) % lista.length;
    incarcaCurent();
  };

  const deschideInputText = (clientX: number, clientY: number, pt: { x: number; y: number }) => {
    inchideInputText();
    const sRect = stage.getBoundingClientRect();
    const inp = el("input", "imgv-text-input");
    inp.type = "text";
    inp.dataset.testid = "imgv-text-input";
    inp.placeholder = "Scrie comentariul și apasă Enter…";
    const left = Math.max(8, Math.min(sRect.width - 228, clientX - sRect.left));
    const top = Math.max(8, Math.min(sRect.height - 40, clientY - sRect.top));
    inp.style.left = `${left}px`;
    inp.style.top = `${top}px`;
    inp.style.borderColor = culoare;

    let finalizat = false;
    const confirma = (salveaza: boolean) => {
      if (finalizat) return;
      finalizat = true;
      const val = inp.value.trim();
      inchideInputText();
      if (salveaza && val) {
        adnotari.push({
          tip: "text",
          culoare,
          grosime,
          x: pt.x,
          y: pt.y,
          text: val,
          nr: urmatorulNumarNota(adnotari),
        });
        refacere = [];
        reDeseneaza();
        actualizaToolbarEdit();
      }
    };

    inp.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); confirma(true); }
      else if (e.key === "Escape") { e.preventDefault(); confirma(false); }
    });
    inp.addEventListener("blur", () => confirma(true));

    activTextInput = inp;
    stage.appendChild(inp);
    inp.focus();
  };

  // Zoom cu rotița mouse-ului ancorat la poziția cursorului
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = stage.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const px = rect.width ? e.clientX - cx : 0;
    const py = rect.height ? e.clientY - cy : 0;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    zoomLa(scale * factor, px, py);
  }, { passive: false });

  // Dublu-clic: comută între Potrivește și 2x (doar când nu desenăm)
  stage.addEventListener("dblclick", (e) => {
    if (editMode && unealta !== "mana") return;
    if ((e.target as HTMLElement).closest("button,input")) return;
    const rect = stage.getBoundingClientRect();
    const px = rect.width ? e.clientX - (rect.left + rect.width / 2) : 0;
    const py = rect.height ? e.clientY - (rect.top + rect.height / 2) : 0;
    if (scale > 1.05 || (Math.abs(tx) > 2 || Math.abs(ty) > 2)) {
      potriveste();
    } else {
      zoomLa(Math.max(2, scale * 2), px, py);
    }
  });

  // Pointer Events pentru desen pe canvas
  canvas.addEventListener("pointerdown", (e) => {
    if (!editMode || unealta === "mana" || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const natW = canvas.width || img.naturalWidth || 0;
    const natH = canvas.height || img.naturalHeight || 0;
    const pt = punctInImagine(e.clientX, e.clientY, img.getBoundingClientRect(), natW, natH, rot);
    if (!pt) return;

    if (unealta === "text") {
      deschideInputText(e.clientX, e.clientY, pt);
      return;
    }

    if (unealta === "creion" || unealta === "marker") {
      inDesen = { tip: unealta, culoare, grosime, puncte: [pt] };
    } else {
      inDesen = { tip: unealta, culoare, grosime, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
    }
    canvas.setPointerCapture?.(e.pointerId);
    reDeseneaza();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!inDesen) return;
    e.preventDefault();
    const natW = canvas.width || img.naturalWidth || 0;
    const natH = canvas.height || img.naturalHeight || 0;
    const pt = punctInImagine(e.clientX, e.clientY, img.getBoundingClientRect(), natW, natH, rot);
    if (!pt) return;
    if (inDesen.tip === "creion" || inDesen.tip === "marker") {
      inDesen.puncte.push(pt);
    } else if (inDesen.tip !== "text") {
      inDesen.x2 = pt.x;
      inDesen.y2 = pt.y;
    }
    reDeseneaza();
  });

  const opresteDesen = (e: PointerEvent) => {
    if (!inDesen) return;
    canvas.releasePointerCapture?.(e.pointerId);
    adnotari.push(inDesen);
    refacere = [];
    inDesen = null;
    reDeseneaza();
    actualizaToolbarEdit();
  };
  canvas.addEventListener("pointerup", opresteDesen);
  canvas.addEventListener("pointercancel", opresteDesen);

  // Pan / drag cu Pointer Events (pe imagine când nu desenăm, sau pe canvas când unealta e Mână)
  const incepePan = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (editMode && unealta !== "mana") return;
    e.preventDefault();
    trage = true;
    aMiscat = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragTx = tx;
    dragTy = ty;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    aplica();
  };
  const miscaPan = (e: PointerEvent) => {
    if (!trage) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) aMiscat = true;
    tx = dragTx + dx;
    ty = dragTy + dy;
    aplica();
  };
  const oprestePan = (e: PointerEvent) => {
    if (!trage) return;
    trage = false;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    aplica();
  };
  img.addEventListener("pointerdown", incepePan);
  img.addEventListener("pointermove", miscaPan);
  img.addEventListener("pointerup", oprestePan);
  img.addEventListener("pointercancel", oprestePan);
  canvas.addEventListener("pointerdown", incepePan);
  canvas.addEventListener("pointermove", miscaPan);
  canvas.addEventListener("pointerup", oprestePan);
  canvas.addEventListener("pointercancel", oprestePan);

  // Clic pe fundalul scenei închide vizualizatorul (doar dacă nu s-a tras cu mouse-ul și nu suntem în editare)
  stage.addEventListener("click", (e) => {
    if (aMiscat) { aMiscat = false; return; }
    if (editMode) return;
    if (e.target === stage) inchide();
  });

  const onKey = (e: KeyboardEvent) => {
    const tinta = e.target as HTMLElement | null;
    if (tinta && (tinta.tagName === "INPUT" || tinta.tagName === "TEXTAREA")) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); inchide(); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      if (!editMode && !adnotari.length) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      if (!editMode && !refacere.length) return;
      e.preventDefault();
      redo();
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); inchide(); return; }
    if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomLa(scale * PAS_ZOOM, 0, 0); return; }
    if (e.key === "-" || e.key === "_") { e.preventDefault(); zoomLa(scale / PAS_ZOOM, 0, 0); return; }
    if (e.key === "0") { e.preventDefault(); potriveste(); return; }
    if (e.key === "1") { e.preventDefault(); scale = 1; tx = 0; ty = 0; aplica(); return; }
    if (e.key === "r" || e.key === "R") { e.preventDefault(); rot = (rot + 90) % 360; potriveste(); return; }
    if (e.key === "ArrowLeft") { e.preventDefault(); mergi(-1); return; }
    if (e.key === "ArrowRight") { e.preventDefault(); mergi(1); return; }
  };
  window.addEventListener("keydown", onKey, true);

  const onResize = () => { if (scale <= 1.01 && Math.abs(tx) < 2 && Math.abs(ty) < 2) potriveste(); };
  window.addEventListener("resize", onResize);

  const inchide = () => {
    inchideInputText();
    window.clearTimeout(statusTimer);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", onResize);
    overlay.remove();
    if (curent?.inchide === inchide) curent = null;
    focusAnterior?.focus?.();
  };

  curent = { inchide };
  document.body.appendChild(overlay);
  incarcaCurent();
  overlay.focus();
  return inchide;
}
