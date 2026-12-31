// Vizualizator interactiv de imagini (lightbox fullscreen) pentru chat, documente și planuri.
// Funcționează peste orice <img> hidratat de lib/imagini.ts și din dialogul de atașamente.
// Instrumente: zoom cu rotița mouse-ului ancorat la cursor, pan/drag, +/−, Potrivește, 1:1,
// rotire ±90°, schimbare fundal (întunecat / grilă transparență / deschis), copiere, descărcare,
// navigare galerie (←/→) și scurtături de tastatură.

export interface ElementImagine {
  src: string;
  alt?: string;
  nume?: string;
  mime?: string;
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

function numeFisier(el: ElementImagine): string {
  const baza = (el.nume || el.alt || "imagine").trim().replace(/[\\/:*?"<>|\r\n]+/g, "_").slice(0, 80) || "imagine";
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

async function copiazaImagine(img: HTMLImageElement, src: string): Promise<boolean> {
  try {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return false;
    let blob: Blob | null = null;
    if (src.startsWith("data:image/png;base64,")) {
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

  // Scenă
  const stage = el("div", "imgv-stage");
  const img = el("img", "imgv-img");
  img.draggable = false;
  stage.append(img);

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

  // Bara de instrumente
  const bar = el("div", "imgv-bar");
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
    const ok = await copiazaImagine(img, lista[idx].src);
    arataMesaj(ok ? "Imagine copiată." : "Nu s-a putut copia imaginea.");
  }, "imgv-copy");
  const bDl = buton("imgv-btn", "Descarcă", "Descarcă imaginea", () => {
    const a = document.createElement("a");
    a.href = lista[idx].src;
    a.download = numeFisier(lista[idx]);
    document.body.appendChild(a);
    a.click();
    a.remove();
    arataMesaj(`Descărcare: ${a.download}`);
  }, "imgv-download");

  bar.append(bZoomOut, bZoomPct, bZoomIn, sep1, bFit, bUnu, sep2, bRotL, bRotR, bBg, sep3, bCopy, bDl);
  overlay.append(head, stage, msg, bar);

  const aplica = () => {
    const s = Math.max(MIN_SCARA, Math.min(MAX_SCARA, scale));
    scale = s;
    img.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${s.toFixed(4)}) rotate(${rot}deg)`;
    bZoomPct.textContent = `${Math.round(s * 100)}%`;
    stage.classList.toggle("is-dragging", trage);
  };

  const actualizaMeta = () => {
    const it = lista[idx];
    const dims = img.naturalWidth > 0 ? `${img.naturalWidth} × ${img.naturalHeight} px` : "";
    const pos = lista.length > 1 ? `${idx + 1} / ${lista.length}` : "";
    meta.textContent = [pos, dims, rot ? `${rot}°` : ""].filter(Boolean).join(" · ");
    titlu.textContent = it.nume || it.alt || "Imagine";
  };

  const potriveste = () => {
    const rect = stage.getBoundingClientRect();
    const availW = Math.max(120, (rect.width || window.innerWidth) - 48);
    const availH = Math.max(120, (rect.height || window.innerHeight - 120) - 36);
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
    const it = lista[idx];
    rot = 0;
    tx = 0;
    ty = 0;
    scale = 1;
    img.alt = it.alt || it.nume || "imagine";
    img.src = it.src;
    actualizaMeta();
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

  // Dublu-clic: comută între Potrivește și 2x centrat pe punctul apăsat
  stage.addEventListener("dblclick", (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const rect = stage.getBoundingClientRect();
    const px = rect.width ? e.clientX - (rect.left + rect.width / 2) : 0;
    const py = rect.height ? e.clientY - (rect.top + rect.height / 2) : 0;
    if (scale > 1.05 || (Math.abs(tx) > 2 || Math.abs(ty) > 2)) {
      potriveste();
    } else {
      zoomLa(Math.max(2, scale * 2), px, py);
    }
  });

  // Pan / drag cu Pointer Events
  img.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    trage = true;
    aMiscat = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragTx = tx;
    dragTy = ty;
    img.setPointerCapture?.(e.pointerId);
    aplica();
  });
  img.addEventListener("pointermove", (e) => {
    if (!trage) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) aMiscat = true;
    tx = dragTx + dx;
    ty = dragTy + dy;
    aplica();
  });
  const opresteDrag = (e: PointerEvent) => {
    if (!trage) return;
    trage = false;
    img.releasePointerCapture?.(e.pointerId);
    aplica();
  };
  img.addEventListener("pointerup", opresteDrag);
  img.addEventListener("pointercancel", opresteDrag);

  // Clic pe fundalul scenei închide vizualizatorul (doar dacă nu s-a tras cu mouse-ul)
  stage.addEventListener("click", (e) => {
    if (aMiscat) { aMiscat = false; return; }
    if (e.target === stage) inchide();
  });

  const onKey = (e: KeyboardEvent) => {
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
