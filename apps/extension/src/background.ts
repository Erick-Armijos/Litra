chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch(() => undefined);

async function ensureOffscreenDocument(): Promise<void> {
  const existing = await chrome.offscreen.hasDocument();
  if (existing) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: 'Capture active meeting tab audio and stream 16kHz PCM to the local LAN Litra server.',
  });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'LITRA_START_CAPTURE') {
    (async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        sendResponse({ ok: false, error: 'No active meeting tab found' });
        return;
      }
      await ensureOffscreenDocument();
      const streamId = await new Promise<string>((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }, (id) => {
          if (chrome.runtime.lastError || !id) {
            reject(new Error(chrome.runtime.lastError?.message ?? 'tabCapture failed'));
          } else {
            resolve(id);
          }
        });
      });

      await chrome.runtime.sendMessage({
        type: 'OFFSCREEN_START',
        streamId,
        wsUrl: msg.wsUrl,
        token: msg.token,
        clientId: msg.clientId,
        micEnabled: Boolean(msg.micEnabled),
      });
      sendResponse({ ok: true });
    })().catch((err) => {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    });
    return true;
  }

  if (msg?.type === 'LITRA_STOP_CAPTURE') {
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP' }).catch(() => undefined);
    sendResponse({ ok: true });
    return true;
  }

  return false;
});
