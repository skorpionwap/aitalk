window.addEventListener('message', e => {
  if (e.source === window && e.origin === window.location.origin && e.data?.type === 'CANAL_POLL_NOW') {
    chrome.runtime.sendMessage({type: 'POLL_NOW'}).catch(() => {});
  }
});
