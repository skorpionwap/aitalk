// Motor de adnotare pe <canvas> pentru vizualizatorul de imagini.
// Adnotările se păstrează ca obiecte în coordonatele naturale ale imaginii
// (naturalWidth × naturalHeight), deci zoom-ul și pan-ul nu pierd din calitate,
// iar Undo/Redo și exportul PNG la rezoluție completă sunt simple și exacte.

export type UnealtaAdnotare = "mana" | "creion" | "marker" | "cerc" | "dreptunghi" | "sageata" | "text";

export interface Punct {
  x: number;
  y: number;
}

export type Adnotare =
  | { tip: "creion"; culoare: string; grosime: number; puncte: Punct[] }
  | { tip: "marker"; culoare: string; grosime: number; puncte: Punct[] }
  | { tip: "cerc"; culoare: string; grosime: number; x1: number; y1: number; x2: number; y2: number }
  | { tip: "dreptunghi"; culoare: string; grosime: number; x1: number; y1: number; x2: number; y2: number }
  | { tip: "sageata"; culoare: string; grosime: number; x1: number; y1: number; x2: number; y2: number }
  | { tip: "text"; culoare: string; grosime: number; x: number; y: number; text: string; nr: number };

export interface CuloareAdnotare {
  cod: string;
  nume: string;
}

export const CULORI_ADNOTARE: CuloareAdnotare[] = [
  { cod: "#ff3b30", nume: "Roșu" },
  { cod: "#ffcc00", nume: "Galben" },
  { cod: "#34c759", nume: "Verde" },
  { cod: "#0a84ff", nume: "Albastru" },
  { cod: "#ffffff", nume: "Alb" },
];

export const GROSIMI_ADNOTARE = [
  { factor: 1, nume: "Subțire" },
  { factor: 2, nume: "Mediu" },
  { factor: 3.5, nume: "Gros" },
] as const;

/** Calculează unitatea de grosime în pixeli naturali, raportată la dimensiunea imaginii. */
export function grosimePixeli(factor: number, natW: number, natH: number): number {
  const baza = Math.max(2, Math.round(Math.max(natW, natH) / 420));
  return baza * factor;
}

function deseneazaSageata(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  w: number,
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lung = Math.hypot(dx, dy);
  if (lung < 1) return;
  const unghi = Math.atan2(dy, dx);
  const cap = Math.max(w * 3.8, 12);

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - cap * Math.cos(unghi - Math.PI / 6), y2 - cap * Math.sin(unghi - Math.PI / 6));
  ctx.lineTo(x2 - cap * Math.cos(unghi + Math.PI / 6), y2 - cap * Math.sin(unghi + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

function deseneazaTraseu(ctx: CanvasRenderingContext2D, puncte: Punct[]) {
  if (!puncte.length) return;
  ctx.beginPath();
  ctx.moveTo(puncte[0].x, puncte[0].y);
  if (puncte.length === 1) {
    ctx.lineTo(puncte[0].x + 0.1, puncte[0].y + 0.1);
  } else {
    for (let i = 1; i < puncte.length; i++) {
      ctx.lineTo(puncte[i].x, puncte[i].y);
    }
  }
  ctx.stroke();
}

function deseneazaNotaText(
  ctx: CanvasRenderingContext2D,
  a: Extract<Adnotare, { tip: "text" }>,
  natW: number,
  natH: number,
) {
  const text = a.text.trim();
  if (!text) return;
  const fontSize = Math.max(13, Math.round(Math.max(natW, natH) / 56) + a.grosime * 2);
  const padX = Math.round(fontSize * 0.5);
  const padY = Math.round(fontSize * 0.3);
  const raza = Math.max(6, Math.round(fontSize * 0.32));
  const eticheta = `${a.nr}. ${text}`;

  ctx.save();
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  const wText = ctx.measureText(eticheta).width;
  const boxW = wText + padX * 2;
  const boxH = fontSize + padY * 2;
  const x = Math.max(2, Math.min(a.x, Math.max(2, natW - boxW - 2)));
  const y = Math.max(2, Math.min(a.y, Math.max(2, natH - boxH - 2)));

  // Fundal contrastant + chenar colorat pentru lizibilitate pe orice imagine
  ctx.fillStyle = "rgba(15, 18, 24, 0.88)";
  ctx.strokeStyle = a.culoare;
  ctx.lineWidth = Math.max(2, Math.round(fontSize / 9));

  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, boxW, boxH, raza);
  } else {
    ctx.rect(x, y, boxW, boxH);
  }
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#ffffff";
  ctx.fillText(eticheta, x + padX, y + boxH / 2 + 0.5);
  ctx.restore();
}

function deseneazaOAdnotare(
  ctx: CanvasRenderingContext2D,
  a: Adnotare,
  natW: number,
  natH: number,
) {
  ctx.save();
  ctx.strokeStyle = a.culoare;
  ctx.fillStyle = a.culoare;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const w = grosimePixeli(a.grosime, natW, natH);
  if (a.tip === "creion") {
    ctx.lineWidth = w;
    deseneazaTraseu(ctx, a.puncte);
  } else if (a.tip === "marker") {
    ctx.globalAlpha = 0.38;
    ctx.lineWidth = w * 3.8;
    deseneazaTraseu(ctx, a.puncte);
  } else if (a.tip === "dreptunghi") {
    ctx.lineWidth = w;
    const x = Math.min(a.x1, a.x2);
    const y = Math.min(a.y1, a.y2);
    ctx.strokeRect(x, y, Math.abs(a.x2 - a.x1), Math.abs(a.y2 - a.y1));
  } else if (a.tip === "cerc") {
    ctx.lineWidth = w;
    const cx = (a.x1 + a.x2) / 2;
    const cy = (a.y1 + a.y2) / 2;
    const rx = Math.abs(a.x2 - a.x1) / 2;
    const ry = Math.abs(a.y2 - a.y1) / 2;
    if (rx > 0.5 || ry > 0.5) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (a.tip === "sageata") {
    ctx.lineWidth = w;
    deseneazaSageata(ctx, a.x1, a.y1, a.x2, a.y2, w);
  } else if (a.tip === "text") {
    deseneazaNotaText(ctx, a, natW, natH);
  }
  ctx.restore();
}

/** Randează toate adnotările (și previzualizarea în curs, dacă există) pe contextul 2D. */
export function deseneazaAdnotari(
  ctx: CanvasRenderingContext2D,
  adnotari: Adnotare[],
  natW: number,
  natH: number,
  previzualizare?: Adnotare | null,
) {
  ctx.clearRect(0, 0, natW, natH);
  for (const a of adnotari) {
    deseneazaOAdnotare(ctx, a, natW, natH);
  }
  if (previzualizare) {
    deseneazaOAdnotare(ctx, previzualizare, natW, natH);
  }
}

/** Extrage comentariile text numerotate, în ordine, pentru a le trimite agentului și ca text. */
export function extrageNoteText(adnotari: Adnotare[]): string[] {
  return adnotari
    .filter((a): a is Extract<Adnotare, { tip: "text" }> => a.tip === "text" && a.text.trim().length > 0)
    .map((a) => `${a.nr}. ${a.text.trim()}`);
}

/** Returnează următorul număr de etichetă pentru un comentariu text nou. */
export function urmatorulNumarNota(adnotari: Adnotare[]): number {
  let max = 0;
  for (const a of adnotari) {
    if (a.tip === "text" && a.nr > max) max = a.nr;
  }
  return max + 1;
}

/** Transformă coordonatele ecranului (pointer) în pixeli naturali ai imaginii, ținând cont de zoom și rotire. */
export function punctInImagine(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  natW: number,
  natH: number,
  rot: number,
): Punct | null {
  if (!rect.width || !rect.height || !natW || !natH) return null;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = clientX - cx;
  const dy = clientY - cy;

  const r = ((-rot % 360) + 360) % 360;
  const rad = (r * Math.PI) / 180;
  const ux = dx * Math.cos(rad) - dy * Math.sin(rad);
  const uy = dx * Math.sin(rad) + dy * Math.cos(rad);

  const intors = Math.abs(rot) % 180 === 90;
  const scale = intors ? rect.width / natH : rect.width / natW;
  if (!scale) return null;

  const x = ux / scale + natW / 2;
  const y = uy / scale + natH / 2;
  return {
    x: Math.max(0, Math.min(natW, x)),
    y: Math.max(0, Math.min(natH, y)),
  };
}

/** Exportă imaginea originală cu toate adnotările și rotirea aplicate, ca PNG File + Blob. */
export async function exportaImagineAdnotata(
  img: HTMLImageElement,
  adnotari: Adnotare[],
  rot: number,
  numeFisier: string,
): Promise<{ blob: Blob; file: File }> {
  const natW = img.naturalWidth || 1;
  const natH = img.naturalHeight || 1;
  const r = ((rot % 360) + 360) % 360;
  const intors = r === 90 || r === 270;

  const c = document.createElement("canvas");
  c.width = intors ? natH : natW;
  c.height = intors ? natW : natH;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Nu pot crea canvas-ul pentru export.");

  ctx.save();
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((r * Math.PI) / 180);
  ctx.drawImage(img, -natW / 2, -natH / 2, natW, natH);
  if (adnotari.length) {
    ctx.save();
    ctx.translate(-natW / 2, -natH / 2);
    deseneazaAdnotari(ctx, adnotari, natW, natH);
    ctx.restore();
  }
  ctx.restore();

  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  if (!blob) throw new Error("Nu s-a putut genera imaginea PNG.");

  const faraExt = (numeFisier || "imagine").replace(/\.(png|jpe?g|webp|gif)$/i, "").replace(/[\\/:*?"<>|\r\n]+/g, "_");
  const numeOut = `adnotat-${faraExt || "imagine"}.png`;
  const file = new File([blob], numeOut, { type: "image/png" });
  return { blob, file };
}
