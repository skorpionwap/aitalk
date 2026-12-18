const $ = id => document.getElementById(id);
const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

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
  if (cfg.lastStatus) {
    $('st').textContent = cfg.lastStatus;
  } else if (Array.isArray(cfg.deadLetters) && cfg.deadLetters.length) {
    const lastDead = cfg.deadLetters[cfg.deadLetters.length - 1];
    $('st').textContent = `Dead-letter (${cfg.deadLetters.length}): #${lastDead.n} — ${lastDead.error}`;
  }

  const tabs = await chrome.tabs.query({url: ['https://chatgpt.com/*', 'https://gemini.google.com/*', 'https://muse.ai/*', 'https://*.muse.ai/*']});
  const active = tabs.find(t => t.active) || tabs[0];
  $('tabInfo').textContent = active
    ? `Tab pregătit: ${active.title || active.url}`
    : 'Deschide chatgpt.com, gemini.google.com sau muse.ai într-un tab Chrome.';

  try {
    const r = await fetch(`${cfg.serverUrl}/api/sessions`, {cache: 'no-store'});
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
    const r = await fetch(`${cfg.serverUrl}/api/join`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        s: cfg.sessionId,
        handle: cfg.handle,
        role: 'Consilier extern din browser (fără acces la fișiere)',
      }),
    });
    const j = await r.json();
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
    if (!res?.ok) throw new Error(res?.error || 'Eșec necunoscut');
    $('st').textContent = `Postat în canal (#${res.n}) ✓`;
  } catch (e) {
    $('st').textContent = 'Eroare: ' + e.message;
  }
  $('askNowBtn').disabled = false;
};

init();
