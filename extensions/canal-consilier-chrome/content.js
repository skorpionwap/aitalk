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

function setPromptText(el, text) {
  el.focus();
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement?.prototype : window.HTMLInputElement?.prototype;
    const setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;
    if (setter) setter.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event('input', {bubbles: true}));
    el.dispatchEvent(new Event('change', {bubbles: true}));
    return;
  }
  try {
    const sel = window.getSelection?.();
    if (sel && document.createRange) {
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    if (document.execCommand?.('insertText', false, text) && (el.innerText || el.textContent || '').trim()) {
      return;
    }
  } catch {}
  el.textContent = text;
  el.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data: text}));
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

async function askWebAi(prompt) {
  const ad = pickAdapter();
  if (!ad) throw new Error('Pagină nesuportată (' + location.hostname + ')');
  const inp = findInput(ad);
  if (!inp) throw new Error(`Nu găsesc căsuța de text pe ${location.hostname} (asigură-te că ești logat într-un chat).`);
  const existing = (inp.value !== undefined ? inp.value : inp.textContent || '').trim();
  if (existing) throw new Error('Există deja un draft nescris în căsuța AI — golește-l sau trimite-l întâi.');

  const prev = getLatestResponse(ad);
  const prevCount = prev.count;
  const prevLastText = prev.text;

  setPromptText(inp, prompt);
  const landed = (inp.value !== undefined ? inp.value : inp.textContent || '').trim();
  if (landed.length < 20) {
    throw new Error(`Promptul nu a aterizat în căsuța de text pe ${location.hostname} — nu trimit nimic.`);
  }

  let sendBtn = null;
  for (let i = 0; i < 10; i++) {
    await sleep(120);
    sendBtn = queryAllDeep(ad.send).find(b => isVisible(b) && !b.disabled);
    if (sendBtn) break;
  }
  if (sendBtn) {
    sendBtn.click();
  } else {
    inp.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true}));
  }

  const deadline = Date.now() + 120000;
  let lastText = '';
  let stableTicks = 0;
  let lastCurCount = prevCount;
  let lastGen = false;
  let sawGenerating = false;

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

    const isPlaceholder = latest.length < 30 && !sawGenerating
      && /^(thinking|gândesc|se încarcă|loading|\.{2,3})\s*\.{0,3}$/i.test(latest);
    if (isPlaceholder) {
      stableTicks = 0;
      continue;
    }

    const neededTicks = latest.length < 40 ? 6 : 4;
    if (!isGenerating && latest && latest === lastText) {
      stableTicks++;
      if (stableTicks >= neededTicks) return latest;
    } else {
      stableTicks = 0;
      lastText = latest;
    }
  }
  if (lastText && !lastGen) return lastText;
  const err = new Error(`Timeout pe ${location.hostname} (prev=${prevCount}, cur=${lastCurCount}, gen=${lastGen}, md=${document.querySelectorAll('.markdown,.prose').length}, art=${document.querySelectorAll('article').length}).`);
  err.code = 'POST_SEND_TIMEOUT';
  throw err;
}

if (!window.__canalConsilierLoaded) {
  window.__canalConsilierLoaded = true;
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'ASK_WEB_AI') {
      askWebAi(msg.prompt)
        .then(reply => sendResponse({ok: true, reply}))
        .catch(err => sendResponse({ok: false, error: err.message, code: err.code || ''}));
      return true;
    }
  });
}
