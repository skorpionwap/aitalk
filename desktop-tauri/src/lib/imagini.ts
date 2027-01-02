// Imaginile din markdown (`![alt](atasament:ID)` și `![alt](cale/din/proiect.png)`) se randează ca <img> fără src
// (md.ts); aici se încarcă prin API (data URI, deci merge și prin portalul de la distanță) oriunde apar în pagină.
import type { CanalApi } from "../api/types";
import { deschideVizualizator, type ElementImagine } from "./vizualizator";

let ctx: { api: CanalApi; sid: string } | null = null;
/** Sesiunea și API-ul din care se citesc imaginile; apelat de shell la fiecare schimbare. */
export function setContextImagini(api: CanalApi, sid: string) { ctx = { api, sid }; }

const MAX_CACHE = 40;
const cache = new Map<string, Promise<string>>();

function incarca(c: { api: CanalApi; sid: string }, tip: "atas" | "cale", ref: string): Promise<string> {
  const cheie = `${c.sid}|${tip}|${ref}`;
  const gasit = cache.get(cheie);
  if (gasit) { cache.delete(cheie); cache.set(cheie, gasit); return gasit; }
  const cerere = (tip === "atas" ? c.api.atasament(c.sid, Number(ref)) : c.api.imagineProiect(c.sid, ref))
    .then((a) => {
      if (a.kind !== "imagine" || !/^image\/(png|jpeg|gif|webp)$/.test(a.mime)) throw new Error("nu e o imagine afișabilă");
      return `data:${a.mime};base64,${a.data}`;
    });
  cache.set(cheie, cerere);
  cerere.catch(() => cache.delete(cheie));
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value as string);
  return cerere;
}

function eroare(img: HTMLImageElement, motiv: string) {
  if (img.dataset.imgOptional) { img.remove(); return; }
  const s = document.createElement("span");
  s.className = "md-img-eroare";
  s.textContent = `🖼 ${img.alt || "imagine"} — ${motiv}`;
  img.replaceWith(s);
}

/** Încarcă imaginile încă negătite din `radacina`; click pe o imagine deschide vizualizatorul interactiv. */
export function hidrateazaImagini(radacina: ParentNode = document) {
  radacina.querySelectorAll<HTMLImageElement>("img[data-atas-img],img[data-img-cale]").forEach((img) => {
    if (img.dataset.stare) return;
    img.dataset.stare = "se-incarca";
    const c = ctx;
    if (!c) { eroare(img, "nu e nicio sesiune deschisă"); return; }
    const atas = img.dataset.atasImg, cale = img.dataset.imgCale;
    incarca(c, atas ? "atas" : "cale", (atas ?? cale) as string).then((src) => {
      img.src = src;
      img.dataset.stare = "gata";
      img.title = img.title || `${img.alt || "Imagine"} — clic pentru zoom și instrumente`;
      img.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const container = img.closest(".docpane, #log, .sertar, .view") || document.body;
        const toate = [...container.querySelectorAll<HTMLImageElement>("img[data-stare='gata'][src]")];
        const lista: ElementImagine[] = (toate.length ? toate : [img]).map((el) => {
          const msgEl = el.closest<HTMLElement>("[data-from]");
          const msgN = msgEl?.dataset.msgN ? Number(msgEl.dataset.msgN) : undefined;
          return {
            src: el.src,
            alt: el.alt || "imagine",
            nume: el.dataset.imgCale ? el.dataset.imgCale.split("/").pop() : (el.alt || "imagine"),
            autor: msgEl?.dataset.from || undefined,
            msgN: msgN && Number.isFinite(msgN) ? msgN : undefined,
          };
        });
        const idx = Math.max(0, toate.indexOf(img));
        deschideVizualizator(lista, idx);
      });
    }).catch((e) => eroare(img, (e as Error).message || "nu s-a putut încărca"));
  });
}

/** Urmărește pagina și încarcă imaginile apărute (mesaje, documente, planuri); întoarce funcția de oprire. */
export function pornesteImagini(): () => void {
  const deScanat = new Set<ParentNode>();
  let programat = false;
  const rula = () => {
    programat = false;
    const radacini = [...deScanat];
    deScanat.clear();
    for (const r of radacini) {
      if (r instanceof HTMLImageElement) {
        if (r.dataset.atasImg || r.dataset.imgCale) hidrateazaImagini(r.parentElement || document);
      } else {
        hidrateazaImagini(r);
      }
    }
  };
  const obs = new MutationObserver((mutatii) => {
    for (const m of mutatii) {
      for (const n of m.addedNodes) {
        if (n.nodeType === 1) deScanat.add(n as Element);
      }
    }
    if (!deScanat.size || programat) return;
    programat = true;
    (typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 16))(rula);
  });
  obs.observe(document.body, { childList: true, subtree: true });
  hidrateazaImagini();
  return () => obs.disconnect();
}
