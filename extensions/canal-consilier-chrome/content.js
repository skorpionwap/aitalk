const ADAPTERS = {
  chatgpt: {
    match: h => h.includes('chatgpt.com'),
    input: '#prompt-textarea, div[contenteditable="true"][id="prompt-textarea"], div[contenteditable="true"].ProseMirror, textarea[name="prompt-textarea"], textarea[data-id]',
    send: '#composer-submit-button, button[data-testid="send-button"], button[aria-label*="Send"], button[aria-label*="Trimite"], form button[type="submit"]',
    stop: 'button[data-testid="stop-button"], button[aria-label="Stop streaming"], button[aria-label*="Stop generating"], button[aria-label*="Oprește generarea"]',
    responses: '[data-message-author-role="assistant"], [data-turn="assistant"], .agent-turn, div.group.flex.min-w-0.flex-col:has([class*="entity-prose-inset"])',
  },
  gemini: {
    match: h => h.includes('gemini.google.com'),
    input: 'rich-textarea div[contenteditable="true"], .ql-editor[contenteditable="true"], div[contenteditable="true"][role="textbox"], [role="textbox"][contenteditable="true"], textarea',
    send: 'button.send-button, .send-button-container button, button[aria-label*="Send"], button[aria-label*="Trimite"], button[mattooltip*="Send"], button[mattooltip*="Trimite"]',
    stop: 'button[aria-label*="Stop"], button[aria-label*="Oprește"], button.stop-button, mat-icon[fonticon="stop"]',
    responses: 'model-response message-content, .model-response-text, response-container .markdown, .response-content .markdown',
  },
  muse: {
    match: h => h === 'muse.ai' || h.endsWith('.muse.ai'),
    input: 'textarea, div[contenteditable="true"], [role="textbox"]',
    send: 'button[type="submit"], button[aria-label*="Send"], button[aria-label*="Trimite"], button[data-testid="send-button"], form button',
    stop: 'button[aria-label*="Stop"], button[aria-label*="Oprește"], button[data-testid="stop-button"], button[aria-label*="Cancel"]',
    responses: '[data-message-author-role="assistant"], [data-role="assistant"], .assistant-message, .markdown, .prose',
  },
};

function pickAdapter() {
  const h = location.hostname;
  return Object.values(ADAPTERS).find(a => a.match(h)) || null;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function isVisible(el) {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 20 && r.height > 12;
}

function queryAllDeep(selector, root = document, out = []) {
  for (const el of root.querySelectorAll(selector)) out.push(el);
  if (location.hostname.includes('gemini') || location.hostname.includes('muse.ai')) {
    for (const host of root.querySelectorAll('*')) {
      if (host.shadowRoot) queryAllDeep(selector, host.shadowRoot, out);
    }
  }
  return out;
}

function findInput(ad) {
  // candidații imbricați (ex. textarea într-un wrapper contenteditable) contează o dată: rămâne cel mai interior.
  // Dacă rămân mai multe căsuțe vizibile distincte, păstrăm alegerea dovedită live (ultima), nu ghicim selectori noi.
  const innermost = list => list.filter(el => !list.some(other => other !== el && el.contains(other)));
  const preferred = innermost(queryAllDeep(ad.input).filter(isVisible));
  if (preferred.length) return preferred[preferred.length - 1];
  const fallback = innermost(queryAllDeep('div[contenteditable="true"], [role="textbox"], textarea').filter(isVisible));
  return fallback.length ? fallback[fallback.length - 1] : null;
}

// Inserarea în contenteditable (pct. 29): document.execCommand('insertText') e depreciat, dar în
// Chrome rămâne singura cale sincronă care inserează text ca o tastare reală — declanșează
// beforeinput/input, respectă selecția și istoricul de undo, iar editoarele bogate (ProseMirror,
// Quill) își actualizează starea internă din aceste evenimente. Un InputEvent dispatch-uit manual
// NU modifică DOM-ul (nu e trusted, fără acțiune implicită), deci servește doar ca semnal pentru
// editoarele care ascultă beforeinput; scrierea directă în textContent ocolește starea framework-ului
// și poate fi suprascrisă la următorul render, deci e ultim recurs. Ordinea de mai jos e deliberată;
// askWebAi verifică după aceea că promptul chiar a aterizat, înainte de a apăsa Send.
function setPromptText(el, text) {
  el.focus();
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement?.prototype : window.HTMLInputElement?.prototype;
    const setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;
    if (setter) setter.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event('input', {bubbles: true}));
    el.dispatchEvent(new Event('change', {bubbles: true}));
    return 'native-setter';
  }
  const landed = () => (el.innerText || el.textContent || '').trim();
  try {
    const sel = window.getSelection?.();
    if (sel && document.createRange) {
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    if (document.execCommand?.('insertText', false, text) && landed()) {
      return 'execCommand';
    }
  } catch {}
  try {
    el.dispatchEvent(new InputEvent('beforeinput', {bubbles: true, cancelable: true, inputType: 'insertText', data: text}));
    if (landed()) return 'beforeinput';
  } catch {}
  el.textContent = text;
  el.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data: text}));
  return 'textContent';
}

// Placeholder-uri de generare (pct. 30): textul ÎNTREG, scurt și ancorat — un răspuns real care
// începe cu „Thinking about…” sau conține fraze nu e prins. Include etichetele
// de UI văzute la închidere: „Thought for 5s”, „Reasoning...”, „Searching...”,
// „Analyzing your request”, „Se generează răspunsul”.
const PLACEHOLDER_RE = /^(?:thinking|thought|reasoning|searching(?: the web)?|gândesc|se gândește|gândire|analyzing(?: your request)?|analysing|analizez|se analizează|generating(?: response)?|se generează(?: răspunsul)?|generare|loading|se încarcă|încărcare|please wait|așteaptă(?: un moment)?|working on it|lucrez la (?:asta|răspuns)|typing|scrie|…|\.{2,}|[●•·]{2,})(?:\s*(?:\.{1,3}|…))?(?:\s+(?:for|timp de)\s+\d+\s*(?:s|sec|seconds|secunde))?$/i;
// Tier ambiguu: un singur cuvânt gol („Thinking”, „Scrie”) poate fi ȘI răspuns
// real scurt, identic ca text cu placeholder-ul — din text singur nu se poate
// distinge. Distingerea o face contextul din askWebAi: dacă generarea a fost
// văzută, s-a oprit și textul ambiguu rămâne stabil mai multe tick-uri, îl
// acceptăm ca răspuns (altfel timeout + duplicare de prompt). Formele tari
// (cu …/durată/frază: „Thought for 5s”, „Reasoning...”) nu se acceptă niciodată.
const PLACEHOLDER_AMBIGUU_RE = /^(?:thinking|scrie|typing|gândesc|loading|generating|analyzing|analysing|analizez|generare|încărcare)\.?$/i;
function isPlaceholderText(text) {
  const t = String(text || '').trim();
  return t.length > 0 && t.length <= 40 && PLACEHOLDER_RE.test(t);
}
function isAmbiguousPlaceholderText(text) {
  const t = String(text || '').trim();
  return t.length > 0 && t.length <= 40 && PLACEHOLDER_AMBIGUU_RE.test(t);
}

function getLatestResponse(ad) {
  let nodes = queryAllDeep(ad.responses).filter(
    el => !el.closest('form, [data-message-author-role="user"], [data-turn="user"], [data-role="user"]')
  );
  if (!nodes.length && location.hostname.includes('chatgpt.com')) {
    nodes = [...document.querySelectorAll('.markdown, .prose, [class*="entity-prose-inset"]')].filter(
      el => !el.closest('form, [data-message-author-role="user"], [data-turn="user"]')
    );
    if (!nodes.length) {
      nodes = [...document.querySelectorAll('article, [data-testid*="turn"]')].filter(
        el => !el.querySelector('textarea, #prompt-textarea, [data-message-author-role="user"], [data-turn="user"]')
      );
    }
  }
  if (!nodes.length) return {count: 0, text: ''};
  const last = nodes[nodes.length - 1];
  const target = last.querySelector('.markdown, .prose') || last;
  const clone = target.cloneNode(true);
  for (const el of clone.querySelectorAll('button, svg, style, script')) el.remove();
  const clean = (clone.textContent || '').trim();
  const raw = (target.innerText || '').trim();
  return {count: nodes.length, text: raw && raw.length >= clean.length * 0.5 ? raw.replace(/^(Copy code|Copy)\s*$/gm, '').trim() : clean};
}

function preSendError(message) {
  const err = new Error(message);
  err.code = 'PRE_SEND';
  err.promptSent = false;
  return err;
}

async function askWebAi(prompt, opts = {}) {
  const ad = pickAdapter();
  if (!ad) throw preSendError('Pagină nesuportată (' + location.hostname + ')');
  const inp = findInput(ad);
  if (!inp) throw preSendError(`Nu găsesc căsuța de text pe ${location.hostname} (asigură-te că ești logat într-un chat).`);
  const existing = (inp.value !== undefined ? inp.value : inp.textContent || '').trim();
  if (existing) throw preSendError('Există deja un draft nescris în căsuța AI — golește-l sau trimite-l întâi.');

  const prev = getLatestResponse(ad);
  const prevCount = prev.count;
  const prevLastText = prev.text;

  setPromptText(inp, prompt);
  const landed = (inp.value !== undefined ? inp.value : inp.textContent || '').trim();
  const norm = s => String(s).replace(/\s+/g, ' ').trim();
  if (landed.length < 20 || !norm(landed).includes(norm(prompt).slice(0, 40))) {
    throw preSendError(`Promptul nu a aterizat în căsuța de text pe ${location.hostname} — nu trimit nimic.`);
  }

  let sendBtn = null;
  for (let i = 0; i < 10; i++) {
    await sleep(120);
    sendBtn = queryAllDeep(ad.send).find(b => isVisible(b) && !b.disabled);
    if (sendBtn) break;
  }
  try {
    if (sendBtn) {
      sendBtn.click();
    } else {
      inp.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true}));
    }
  } catch (e) {
    // Promptul era în căsuță și Send a fost încercat: poate fi deja trimis — retrimiterea contează.
    e.promptSent = true;
    throw e;
  }

  const deadline = Date.now() + (opts.timeoutMs ?? 120000);
  let lastText = '';
  let stableTicks = 0;
  let lastCurCount = prevCount;
  let lastGen = false;
  let sawGenerating = false;
  let placeholderText = '';
  let placeholderTicks = 0;

  while (Date.now() < deadline) {
    await sleep(700);
    const isGenerating = queryAllDeep(ad.stop).some(isVisible);
    if (isGenerating) sawGenerating = true;
    lastGen = isGenerating;
    const cur = getLatestResponse(ad);
    lastCurCount = cur.count;
    if (!cur.count) continue;
    const latest = cur.text;
    const changedFromPrev = cur.count > prevCount || (latest && latest !== prevLastText);
    if (!changedFromPrev) continue;

    if (isPlaceholderText(latest)) {
      stableTicks = 0;
      // Răspuns real scurt ambiguu („Thinking”/„Scrie”): generarea a fost
      // văzută și s-a oprit, iar textul rămâne stabil — îl acceptăm după
      // 6 tick-uri (~4s), în loc de timeout + prompt duplicat. Placeholder-ul
      // tare (…/durată/frază) și cel fără generare văzută nu se acceptă.
      if (!isGenerating && sawGenerating && isAmbiguousPlaceholderText(latest)) {
        placeholderTicks = latest === placeholderText ? placeholderTicks + 1 : 1;
        placeholderText = latest;
        if (placeholderTicks >= 6) return latest;
      } else {
        placeholderText = '';
        placeholderTicks = 0;
      }
      continue;
    }
    placeholderText = '';
    placeholderTicks = 0;

    const neededTicks = latest.length < 40 ? 6 : 4;
    if (!isGenerating && latest && latest === lastText) {
      stableTicks++;
      if (stableTicks >= neededTicks) return latest;
    } else {
      stableTicks = 0;
      lastText = latest;
    }
  }
  if (lastText && !lastGen && !isPlaceholderText(lastText)) return lastText;
  const err = new Error(`Timeout pe ${location.hostname} (prev=${prevCount}, cur=${lastCurCount}, gen=${lastGen}, sawGen=${sawGenerating}, md=${document.querySelectorAll('.markdown,.prose').length}, art=${document.querySelectorAll('article').length}).`);
  err.code = 'POST_SEND_TIMEOUT';
  err.promptSent = true; // Send a fost apăsat: background-ul nu trebuie să retrimită gratuit promptul
  throw err;
}

if (!window.__canalConsilierLoaded) {
  window.__canalConsilierLoaded = true;
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'ASK_WEB_AI') {
      askWebAi(msg.prompt)
        .then(reply => sendResponse({ok: true, reply}))
        .catch(err => sendResponse({ok: false, error: err.message, code: err.code || '',
                                     promptSent: !!err.promptSent}));
      return true;
    }
  });
}
