import type { Atasament } from "../api/types";

/** Pregătește un fișier ales de owner ca atașament: imaginile se micșorează, fișierele trebuie să fie text. */
export interface AtasLocal extends Atasament { previzualizare?: string }

export const MAX_ATAS = 4;
const MAX_IMAGINE = 1_100_000;
const MAX_FISIER = 190_000;
const IMAGINI = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const IMAGINI_CONVERTIBILE = ["image/bmp", "image/avif", "image/x-ms-bmp"];
const EXT_IMAGINE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  avif: "image/avif",
};
const TEXT = /\.(md|txt|json|csv|log|diff|patch|py|ts|tsx|js|jsx|rs|toml|ya?ml|html|css|sh|sql|xml|ini|conf)$/i;

/** Detectează MIME-ul unei imagini după `f.type` sau extensia fișierului (unele OS-uri/webview-uri trimit `type === ""`). */
export function mimeImagine(f: File): string | null {
  const t = (f.type || "").toLowerCase();
  if (IMAGINI.includes(t) || IMAGINI_CONVERTIBILE.includes(t)) return t;
  if (!t || t === "application/octet-stream") {
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    if (ext in EXT_IMAGINE) return EXT_IMAGINE[ext];
  }
  return null;
}

/** Extrage imaginile din clipboard atât din `items` (capturi/poze copiate) cât și din `files`, fără duplicate. */
export function extrageImaginiDinClipboard(dt: DataTransfer | null | undefined): File[] {
  if (!dt) return [];
  const gasite: File[] = [];
  const vazute = new Set<string>();
  const adauga = (f: File | null) => {
    if (!f) return;
    if (!mimeImagine(f) && !f.type.toLowerCase().startsWith("image/")) return;
    const cheie = `${f.name}|${f.type}|${f.size}|${f.lastModified}`;
    if (vazute.has(cheie)) return;
    vazute.add(cheie);
    gasite.push(f);
  };
  if (dt.items && dt.items.length) {
    for (let i = 0; i < dt.items.length; i++) {
      const it = dt.items[i];
      if (it.kind === "file" && (!it.type || it.type.toLowerCase().startsWith("image/"))) {
        adauga(it.getAsFile());
      }
    }
  }
  if (dt.files && dt.files.length) {
    for (let i = 0; i < dt.files.length; i++) {
      adauga(dt.files[i]);
    }
  }
  return gasite;
}

export function laBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** `File.arrayBuffer` lipsește în unele webview-uri mai vechi: citirea cu FileReader merge peste tot. */
const octeti = (f: File): Promise<Uint8Array> => typeof f.arrayBuffer === "function"
  ? f.arrayBuffer().then((b) => new Uint8Array(b))
  : new Promise((ok, nu) => {
      const r = new FileReader();
      r.onload = () => ok(new Uint8Array(r.result as ArrayBuffer));
      r.onerror = () => nu(new Error(`nu pot citi «${f.name}»`));
      r.readAsArrayBuffer(f);
    });

const catreBlob = (c: HTMLCanvasElement, tip: string, q: number) =>
  new Promise<Blob | null>((ok) => c.toBlob(ok, tip, q));

async function imagine(f: File, mimeDetectat?: string): Promise<AtasLocal> {
  let mime = mimeDetectat || f.type || "image/png";
  let bytes = await octeti(f);
  const trebuieConvertit = IMAGINI_CONVERTIBILE.includes(mime);
  if (typeof createImageBitmap === "function" && mime !== "image/gif") {
    try {
      const bmp = await createImageBitmap(f);
      const lat = Math.max(bmp.width, bmp.height);
      if (trebuieConvertit || lat > 1600 || bytes.length > 700_000) {
        const incercari: readonly [number, string, number][] = trebuieConvertit
          ? [[1600, "image/png", 0.92], [1600, "image/jpeg", 0.85], [1200, "image/jpeg", 0.7], [800, "image/jpeg", 0.6]]
          : [[1600, "image/jpeg", 0.85], [1200, "image/jpeg", 0.7], [800, "image/jpeg", 0.6]];
        for (const [max, tip, q] of incercari) {
          const scara = Math.min(1, max / lat);
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(bmp.width * scara)); c.height = Math.max(1, Math.round(bmp.height * scara));
          c.getContext("2d")?.drawImage(bmp, 0, 0, c.width, c.height);
          const b = await catreBlob(c, tip, q);
          if (b && b.size <= MAX_IMAGINE) { bytes = await octeti(new File([b], f.name || "imagine", { type: b.type })); mime = tip; break; }
        }
      }
    } catch { /* o lăsăm cum e; verificarea de mărime de mai jos decide */ }
  }
  if (!IMAGINI.includes(mime)) throw new Error(`«${f.name || "imagine"}»: formatul ${mime} nu e acceptat (folosește png, jpeg, webp sau gif)`);
  if (bytes.length > MAX_IMAGINE) throw new Error(`«${f.name || "imagine"}» e prea mare (maxim ~1 MB după micșorare)`);
  const data = laBase64(bytes);
  const ext = mime === "image/jpeg" ? ".jpg" : mime === "image/webp" ? ".webp" : mime === "image/gif" ? ".gif" : ".png";
  const numeBaza = f.name ? f.name : `captura-${Date.now().toString(36)}${ext}`;
  const nume = mime === "image/jpeg" && !/\.jpe?g$/i.test(numeBaza) ? numeBaza.replace(/\.[^.]+$/, "") + ".jpg"
    : mime === "image/png" && !/\.png$/i.test(numeBaza) ? numeBaza.replace(/\.[^.]+$/, "") + ".png"
    : numeBaza;
  return { name: nume, mime, data, previzualizare: `data:${mime};base64,${data}` };
}

export async function pregateste(f: File): Promise<AtasLocal> {
  const m = mimeImagine(f);
  if (m) return imagine(f, m);
  if (TEXT.test(f.name)) {
    const bytes = await octeti(f);
    if (bytes.length > MAX_FISIER) throw new Error(`«${f.name}» e prea mare (maxim ~190 kB)`);
    return { name: f.name, mime: "text/plain", data: laBase64(bytes) };
  }
  throw new Error(`«${f.name}»: se atașează imagini (png, jpeg, webp, gif) sau fișiere text`);
}

export const esteImagine = (f: File) => mimeImagine(f) !== null;
