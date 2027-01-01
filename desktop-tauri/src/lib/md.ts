// Renderer markdown portat 1:1 din interfața web (lib/ui/index.html: md/inlineFmt/fmt),
// ca mesajele și documentele să arate identic. Elementele interactive din HTML-ul generat
// poartă data-atribute (data-jump, data-copypre) tratate prin delegare în componente.

export const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

export function slugSec(text: string): string {
  const tr: Record<string, string> = { ă: "a", â: "a", î: "i", ș: "s", ş: "s", ț: "t", ţ: "t", Ă: "a", Â: "a", Î: "i", Ș: "s", Ş: "s", Ț: "t", Ţ: "t" };
  let s = String(text || "").trim().replace(/[ăâîșşțţĂÂÎȘŞȚŢ]/g, (c) => tr[c] || c).toLowerCase();
  s = s.replace(/[`*_[\]()]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return "sec-" + (s.slice(0, 56) || "sectiune");
}

let mentionNames: string[] = [];
/** Numele participanților, pentru evidențierea mențiunilor @handle ca în web. */
export function setMentionNames(names: string[]) { mentionNames = names; }

/** `![alt](tinta)` → <img> fără src (îl încarcă lib/imagini.ts): doar atașamentele sesiunii și căile relative din proiect.
 *  Imaginile de pe internet nu se încarcă (urmărire, CSP); apar ca legătură. `alt` și `tinta` sosesc deja escapate. */
function imagine(alt: string, tinta: string): string {
  const eticheta = alt.trim() || "imagine";
  let m: RegExpMatchArray | null;
  if ((m = tinta.match(/^atasament:(\d{1,9})$/))) return `<img class="md-img" alt="${eticheta}" data-atas-img="${m[1]}">`;
  if (/^https?:/i.test(tinta)) return `<a href="${tinta}" target="_blank" rel="noopener noreferrer">🖼 ${eticheta}</a>`;
  const cale = tinta.replace(/^\.\//, "");
  if (/^[a-z][a-z0-9+.-]*:/i.test(cale) || cale.startsWith("/") || cale.startsWith("\\") || cale.split("/").includes("..") || !cale)
    return `🖼 ${eticheta}`;
  return `<img class="md-img" alt="${eticheta}" data-img-cale="${cale}">`;
}

/** O cale de imagine scrisă simplu între backticks (`docs/ecran.png`) primește și poza alături; dacă fișierul
 *  nu există, poza dispare fără mesaj de eroare (poate fi doar un nume pomenit). */
function cod(seg: string): string {
  const html = `<code>${esc(seg)}</code>`;
  if (!/^[^\s*?<>|"']+\.(png|jpe?g|gif|webp)$/i.test(seg)) return html;
  const poza = imagine(esc(seg.split("/").pop() || seg), esc(seg));
  return poza.startsWith("<img") ? html + poza.replace("<img ", '<img data-img-optional="1" ') : html;
}

function inlineFmt(s: string, forChat = true): string {
  const names = forChat ? [...mentionNames].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) : [];
  const mentionRe = names.length ? new RegExp("@(" + names.join("|") + ")(?![\\w-])", "g") : null;
  const links: string[] = [];
  const pune = (html: string) => { links.push(html); return `\x00L${links.length - 1}\x00`; };
  let x = esc(s).replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, tinta) => pune(imagine(alt, tinta)));
  // o imagine atașată la mesaj se vede ca poză, nu ca «📎 nume» (restul fișierelor rămân butoane)
  x = x.replace(/\[\[atasament:(\d{1,9}):([^\]]*\.(?:png|jpe?g|gif|webp))\]\]/gi,
    (_m, id, nume) => pune(imagine(nume, `atasament:${id}`)));
  // și o legătură obișnuită spre o imagine din proiect: [captură](docs/ecran.png)
  x = x.replace(/\[([^\]]+)\]\((?!https?:)([^)\s]+\.(?:png|jpe?g|gif|webp))\)/gi, (m, alt, tinta) => {
    const html = imagine(alt, tinta);
    return html.startsWith("<img") ? pune(html) : m;
  });
  x = x.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_m, lbl, url) => {
    const i = links.length;
    links.push(`<a href="${url}" target="_blank" rel="noopener noreferrer">${lbl}</a>`);
    return `\x00L${i}\x00`;
  });
  x = x.replace(/\*\*\*([^*\n]+)\*\*\*/g, "<b><em>$1</em></b>");
  x = x.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  x = x.replace(/(^|[^\w*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=[^\w*]|$)/g, "$1<em>$2</em>");
  x = x.replace(/(^|[^\w])_([^\s_](?:[^_\n]*?[^\s_])?)_(?=[^\w]|$)/g, "$1<em>$2</em>");
  x = x.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  if (forChat) {
    x = x.replace(/(^|[\s(«>])#(\d{1,5})(?!\d)/g, (_m, p, n) => `${p}<button class="jump" data-jump="${n}">#${n}</button>`);
    if (mentionRe) x = x.replace(mentionRe, '<span class="mention">@$1</span>');
  }
  return x.replace(/\x00L(\d+)\x00/g, (_m, i) => links[+i] || "");
}

export function fmt(text: unknown): string {
  return String(text ?? "").split("`").map((seg, i) => (i % 2 ? cod(seg) : inlineFmt(seg, true))).join("");
}

/** Poza pusă lângă o cale din text coboară la finalul paragrafului, ca să nu rupă propoziția. */
function pozeLaSfarsit(html: string): string {
  return html.replace(/<(p|li)>([\s\S]*?)<\/\1>/g, (bloc, tag, miez: string) => {
    const poze: string[] = miez.match(/<img data-img-optional[^>]*>/g) || [];
    if (!poze.length) return bloc;
    return `<${tag}>${miez.replace(/<img data-img-optional[^>]*>/g, "")}${poze.join("")}</${tag}>`;
  });
}

export function md(src: unknown, withIds = false, forChat = false): string {
  const lines = String(src ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0, inCode = false, codeLang = "", list: string | null = null, hid = 0;
  let buf: string[] = [], pbuf: string[] = [];
  const usedSec: Record<string, number> = {};
  const inline = (s: string) => String(s ?? "").split("`").map((seg, idx) => (idx % 2 ? cod(seg) : inlineFmt(seg, forChat))).join("");
  const flushP = () => { if (pbuf.length) { out.push(`<p>${pbuf.map(inline).join("<br>")}</p>`); pbuf = []; } };
  const flushL = () => { if (list) { out.push(`<${list}>` + buf.join("") + `</${list}>`); buf = []; list = null; } };
  const flushAll = () => { flushP(); flushL(); };
  const cells = (r: string) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  const renderPre = (lang: string, codeLines: string[]) =>
    `<pre>${lang ? `<span style="position:absolute;top:6px;left:10px;font-size:11.5px;color:var(--dim2)">${esc(lang)}</span>` : ""}<button class="copypre" data-copypre title="Copiază codul">📋</button><code${lang ? ' style="display:block;margin-top:15px"' : ""}>${esc(codeLines.join("\n"))}</code></pre>`;
  while (i < lines.length) {
    const l = lines[i];
    let m: RegExpMatchArray | null;
    if (l.trim().startsWith("```")) {
      flushAll();
      if (inCode) { out.push(renderPre(codeLang, buf)); buf = []; codeLang = ""; }
      else codeLang = l.trim().slice(3).trim();
      inCode = !inCode; i++; continue;
    }
    if (inCode) { buf.push(l); i++; continue; }
    if ((m = l.match(/^(#{1,6})\s+(.*)$/))) {
      flushAll();
      let attrs = "";
      if (withIds) {
        const lvl = m[1].length, title = m[2].trim();
        let extra = "";
        if (lvl <= 3) {
          const base = slugSec(title), cnt = (usedSec[base] || 0) + 1;
          usedSec[base] = cnt;
          const anchor = cnt === 1 ? base : `${base}-${cnt}`;
          extra = ` data-sec="${esc(anchor)}" data-stitle="${esc(title)}"`;
        }
        attrs = ` id="hd-${hid++}"${extra}`;
      }
      out.push(`<h${m[1].length}${attrs}>${inline(m[2])}</h${m[1].length}>`);
    } else if (/^\s*([-*_]\s*){3,}$/.test(l)) { flushAll(); out.push("<hr>"); }
    else if ((m = l.match(/^\s*>\s?(.*)$/))) { flushAll(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); }
    else if ((m = l.match(/^\s*[-*•]\s+\[([ xX])\]\s+(.*)$/))) {
      flushP(); if (list !== "ul") { flushL(); list = "ul"; }
      const done = m[1].toLowerCase() === "x";
      buf.push(`<li style="list-style:none;margin-left:-14px"><span class="chk ${done ? "done" : ""}">${done ? "☑" : "☐"}</span>${inline(m[2])}</li>`);
    } else if ((m = l.match(/^\s*[-*•]\s+(.*)$/))) { flushP(); if (list !== "ul") { flushL(); list = "ul"; } buf.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) { flushP(); if (list !== "ol") { flushL(); list = "ol"; } buf.push(`<li>${inline(m[1])}</li>`); }
    else if (l.trim().startsWith("|") && i + 1 < lines.length && lines[i + 1].includes("-") && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
      flushAll(); const head = l, body: string[] = []; i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) { body.push(lines[i]); i++; }
      i--;
      out.push("<table><thead><tr>" + cells(head).map((c) => "<th>" + inline(c) + "</th>").join("") + "</tr></thead><tbody>" +
        body.map((r) => "<tr>" + cells(r).map((c) => "<td>" + inline(c) + "</td>").join("") + "</tr>").join("") + "</tbody></table>");
    } else if (!l.trim()) flushAll();
    else { flushL(); pbuf.push(l); }
    i++;
  }
  flushAll(); if (inCode && buf.length) out.push(renderPre(codeLang, buf));
  return pozeLaSfarsit(out.join("\n"));
}

/** Evidențiază termenul căutat în HTML-ul deja randat (doar în noduri text simple). */
export function highlightHtml(html: string, q: string): string {
  if (!q) return html;
  const needle = esc(q);
  const re = new RegExp("(" + needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "gi");
  // entitățile (&amp; &lt; …) rămân întregi: o căutare «amp» sau «lt» nu le rupe
  return html.split(/(<[^>]+>|&#?\w+;)/g)
    .map((part, i) => (i % 2 ? (part.toLowerCase() === needle.toLowerCase() ? `<mark class="search-hl">${part}</mark>` : part)
      : part.replace(re, '<mark class="search-hl">$1</mark>'))).join("");
}

export const rel = (iso?: string): string => {
  if (!iso) return "";
  const d = new Date(iso), s = (Date.now() - d.getTime()) / 1000;
  if (!isFinite(s)) return "";
  if (s < 45) return "acum";
  if (s < 3600) return `acum ${Math.round(s / 60)}m`;
  if (s < 86400) return `acum ${Math.round(s / 3600)}h`;
  return d.toLocaleDateString("ro-RO", { day: "numeric", month: "short" }) + " " + d.toTimeString().slice(0, 5);
};

export const kb = (n: number): string =>
  n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";

export const initials = (h: string): string => {
  const s = String(h || "?"), head = s.split("-")[0];
  return (head.length <= 3 ? head : s.slice(0, 2)).toUpperCase();
};
