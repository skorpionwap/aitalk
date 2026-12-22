import type { Atasament } from "../api/types";

/** Pregătește un fișier ales de owner ca atașament: imaginile se micșorează, fișierele trebuie să fie text. */
export interface AtasLocal extends Atasament { previzualizare?: string }

export const MAX_ATAS = 4;
const MAX_IMAGINE = 1_100_000;
const MAX_FISIER = 190_000;
const IMAGINI = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const TEXT = /\.(md|txt|json|csv|log|diff|patch|py|ts|tsx|js|jsx|rs|toml|ya?ml|html|css|sh|sql|xml|ini|conf)$/i;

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

async function imagine(f: File): Promise<AtasLocal> {
  let mime = f.type, bytes = await octeti(f);
  if (typeof createImageBitmap === "function" && mime !== "image/gif") {
    try {
      const bmp = await createImageBitmap(f);
      const lat = Math.max(bmp.width, bmp.height);
      if (lat > 1600 || bytes.length > 700_000) {
        for (const [max, q] of [[1600, 0.85], [1200, 0.7], [800, 0.6]] as const) {
          const scara = Math.min(1, max / lat);
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(bmp.width * scara)); c.height = Math.max(1, Math.round(bmp.height * scara));
          c.getContext("2d")?.drawImage(bmp, 0, 0, c.width, c.height);
          const b = await catreBlob(c, "image/jpeg", q);
          if (b && b.size <= MAX_IMAGINE) { bytes = await octeti(new File([b], f.name, { type: b.type })); mime = "image/jpeg"; break; }
        }
      }
    } catch { /* o lăsăm cum e; verificarea de mărime de mai jos decide */ }
  }
  if (bytes.length > MAX_IMAGINE) throw new Error(`«${f.name}» e prea mare (maxim ~1 MB după micșorare)`);
  const data = laBase64(bytes);
  const nume = mime === "image/jpeg" && !/\.jpe?g$/i.test(f.name) ? f.name.replace(/\.[^.]+$/, "") + ".jpg" : f.name;
  return { name: nume || "imagine.png", mime, data, previzualizare: `data:${mime};base64,${data}` };
}

export async function pregateste(f: File): Promise<AtasLocal> {
  if (IMAGINI.includes(f.type)) return imagine(f);
  if (TEXT.test(f.name)) {
    const bytes = await octeti(f);
    if (bytes.length > MAX_FISIER) throw new Error(`«${f.name}» e prea mare (maxim ~190 kB)`);
    return { name: f.name, mime: "text/plain", data: laBase64(bytes) };
  }
  throw new Error(`«${f.name}»: se atașează imagini (png, jpeg, webp, gif) sau fișiere text`);
}

export const esteImagine = (f: File) => IMAGINI.includes(f.type);
