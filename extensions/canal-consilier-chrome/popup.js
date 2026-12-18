const $ = id => document.getElementById(id);
const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Toate fetch-urile din popup au timeout (pct. 30): un portal care atârnă nu mai blochează popup-ul.
function fetchWithTimeout(url, opts = {}, ms = 10000) {
  if (opts.signal) return fetch(url, opts);
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
    return fetch(url, {...opts, signal: AbortSignal.timeout(ms)});
  }
  if (typeof AbortController !== 'undefined') {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    return fetch(url, {...opts, signal: ctrl.signal}).finally(() => clearTimeout(timer));
  }
  return fetch(url, opts);
}

async function getCfg() {
  return chrome.storage.local.get({
    serverUrl: 'http://127.0.0.1:8766',
    sessionId: '',
    handle: 'consilier-web',
    autoReply: true,
    lastMsgN: 0,
    lastStatus: '',
    deadLetters: [],
  });
}

async function init() {
  const cfg = await getCfg();
  $('handle').value = cfg.handle || 'consilier-web';
  $('autoReply').checked = cfg.autoReply !== false;
  // Dead-letter vizibil distinct, mereu, nu doar când lipsește lastStatus (review orar 181f5092):
  // lastStatus e aproape mereu setat, deci ramura veche îl ascundea practic întotdeauna.
  const dead = Array.isArray(cfg.deadLetters) ? cfg.deadLetters : [];
  if (dead.length) {
    const lastDead = dead[dead.length - 1];
    $('deadText').textContent = `⚠ Dead-letter (${dead.length}): ultimul mesaj `
      + `${lastDead.n != null ? '#' + lastDead.n : 'manual'} — ${lastDead.error}`
      + `${lastDead.reply ? ' (răspunsul obținut e păstrat în dead-letter)' : ''}`;
    $('deadBox').style.display = 'block';
  } else {
    $('deadBox').style.display = 'none';
  }
  if (cfg.lastStatus) {
    $('st').textContent = cfg.lastStatus;
  }

  const tabs = await chrome.tabs.query({url: ['https://chatgpt.com/*', 'https://gemini.google.com/*', 'https://muse.ai/*', 'https://*.muse.ai/*']});
  const active = tabs.find(t => t.active) || tabs[0];
  $('tabInfo').textContent = active
    ? `Tab pregătit: ${active.title || active.url}`
    : 'Deschide chatgpt.com, gemini.google.com sau muse.ai într-un tab Chrome.';

  try {
    const r = await fetchWithTimeout(`${cfg.serverUrl}/api/sessions`, {cache: 'no-store'});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const sessions = await r.json();
    $('srvDot').classList.add('ok');
    const open = sessions.filter(s => !s.closed_at);
    const list = open.length ? open : sessions;
    $('sess').innerHTML = list.map(s => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.id)})</option>`).join('');
    const chosen = list.some(s => s.id === cfg.sessionId) ? cfg.sessionId : (list[0]?.id || '');
    if (chosen) {
      $('sess').value = chosen;
      await chrome.storage.local.set({sessionId: chosen});
    }
  } catch (e) {
    $('st').textContent = 'Portalul :8766 nu răspunde (' + e.message + ').';
  }
}

async function saveFields({reconnect = true} = {}) {
  let handle = $('handle').value.trim() || 'consilier-web';
  if (handle === 'owner') {
    handle = 'consilier-web';
    $('handle').value = handle;
    $('st').textContent = 'Handle-ul extensiei nu poate fi «owner» — am pus consilier-web.';
  }
  await chrome.storage.local.set({
    sessionId: $('sess').value,
    handle,
    autoReply: $('autoReply').checked,
  });
  if (reconnect) {
    chrome.runtime.sendMessage({type: 'RECONNECT'}).catch(() => {});
  }
}

$('deadClearBtn').onclick = async () => {
  await chrome.storage.local.set({deadLetters: []});
  $('deadBox').style.display = 'none';
};
$('sess').onchange = () => saveFields();
$('handle').onchange = () => saveFields();
$('autoReply').onchange = () => saveFields();

$('joinBtn').onclick = async () => {
  await saveFields();
  const cfg = await getCfg();
  if (!cfg.sessionId) {
    $('st').textContent = 'Selectează o sesiune mai întâi.';
    return;
  }
  $('st').textContent = 'Se înregistrează…';
  try {
    const r = await fetchWithTimeout(`${cfg.serverUrl}/api/join`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        s: cfg.sessionId,
        handle: cfg.handle,
        role: 'Consilier extern din browser (fără acces la fișiere)',
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.status);
    $('st').textContent = `Înregistrat ca ${j.handle} ✓`;
  } catch (e) {
    $('st').textContent = 'Eroare: ' + e.message;
  }
};

$('askNowBtn').onclick = async () => {
  await saveFields({reconnect: false});
  $('st').textContent = 'Trimit contextul către tab-ul AI și aștept răspunsul…';
  $('askNowBtn').disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({type: 'ASK_NOW'});
    if (!res?.ok) {
      // BUSY nu e o eroare a cererii tale: alta e deja în curs și nimic nou nu s-a trimis (pct. 27)
      $('st').textContent = res?.code === 'BUSY'
        ? '⏳ ' + (res.error || 'O altă cerere este deja în curs.')
        : 'Eroare: ' + (res?.error || 'Eșec necunoscut');
    } else if (res.alreadyAnswered) {
      $('st').textContent = `Deja răspuns în canal (#${res.n}); nu am retrimis promptul.`;
    } else {
      $('st').textContent = `Postat în canal (#${res.n}) ✓`;
    }
  } catch (e) {
    $('st').textContent = 'Eroare: ' + e.message;
  }
  $('askNowBtn').disabled = false;
};

init();
