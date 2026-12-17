window.addEventListener('message', e => {
  if (e.source === window && e.data?.type === 'CANAL_POLL_NOW') {
    chrome.runtime.sendMessage({type: 'POLL_NOW'}).catch(() => {});
  }
});
