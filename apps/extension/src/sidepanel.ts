import type { WsServerMessage } from '@litra/shared';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let token = '';
let serverUrl = 'http://localhost:3001';

function toWsUrl(httpUrl: string, meetingId: string): string {
  const base = httpUrl.replace(/\/$/, '').replace(/^http/i, 'ws');
  return `${base}/ws/meetings/${meetingId}`;
}

el<HTMLButtonElement>('btn-login').addEventListener('click', async () => {
  serverUrl = el<HTMLInputElement>('server-url').value.trim();
  const email = el<HTMLInputElement>('email').value.trim();
  const password = el<HTMLInputElement>('password').value;

  const res = await fetch(`${serverUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    alert('Credenciales inválidas');
    return;
  }
  const data = (await res.json()) as { token: string };
  token = data.token;
  await chrome.storage.local.set({ litraToken: token, litraServerUrl: serverUrl });

  const clientsRes = await fetch(`${serverUrl}/api/clients`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const clientsData = (await clientsRes.json()) as { clients: Array<{ id: string; name: string }> };
  const sel = el<HTMLSelectElement>('client-select');
  sel.innerHTML = '';
  for (const c of clientsData.clients) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = c.name;
    sel.appendChild(opt);
  }

  el<HTMLDivElement>('login-box').style.display = 'none';
  el<HTMLDivElement>('live-box').style.display = 'block';
});

el<HTMLButtonElement>('btn-start').addEventListener('click', async () => {
  const clientId = el<HTMLSelectElement>('client-select').value;
  if (!clientId) return;

  const mRes = await fetch(`${serverUrl}/api/clients/${clientId}/meetings`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title: `Call ${new Date().toLocaleTimeString()}`,
      platform: 'chrome-extension',
    }),
  });
  const { meeting } = (await mRes.json()) as { meeting: { id: string } };
  const wsUrl = toWsUrl(serverUrl, meeting.id);
  const micEnabled = el<HTMLInputElement>('mic-enabled').checked;

  await chrome.runtime.sendMessage({
    type: 'LITRA_START_CAPTURE',
    wsUrl,
    token,
    clientId,
    micEnabled,
  });

  el<HTMLButtonElement>('btn-start').style.display = 'none';
  el<HTMLButtonElement>('btn-stop').style.display = 'block';
  el<HTMLDivElement>('status-line').textContent = 'Transmitiendo en vivo...';
});

el<HTMLButtonElement>('btn-stop').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'LITRA_STOP_CAPTURE' });
  el<HTMLButtonElement>('btn-start').style.display = 'block';
  el<HTMLButtonElement>('btn-stop').style.display = 'none';
  el<HTMLDivElement>('status-line').textContent = 'Reunión detenida (post-procesando en servidor)';
});

el<HTMLButtonElement>('btn-suggest').addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'LITRA_SUGGEST_NOW' });
});

el<HTMLButtonElement>('btn-note').addEventListener('click', () => {
  const text = prompt('Acuerdo o nota importante:');
  if (text?.trim()) {
    void chrome.runtime.sendMessage({ type: 'LITRA_ADD_NOTE', text: text.trim() });
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'LITRA_WS_STATUS') {
    el<HTMLDivElement>('status-line').textContent = `Estado: ${msg.status}`;
    return;
  }
  if (msg?.type === 'LITRA_WS_EVENT') {
    const ev = msg.event as WsServerMessage;
    if (ev.type === 'transcript.final') {
      const card = document.createElement('div');
      card.className = 'card';
      card.id = `seg-${ev.payload.segmentId}`;
      const orig = document.createElement('div');
      orig.className = 'en';
      orig.textContent = ev.payload.text;
      card.appendChild(orig);
      el<HTMLDivElement>('captions').prepend(card);
    } else if (ev.type === 'translation.final') {
      const card = document.getElementById(`seg-${ev.payload.segmentId}`);
      if (card) {
        const tr = document.createElement('div');
        tr.className = 'es';
        tr.textContent = ev.payload.translatedText;
        card.appendChild(tr);
      }
    } else if (ev.type === 'suggestion.ready') {
      const container = el<HTMLDivElement>('suggestions');
      container.innerHTML = '';
      for (let i = 0; i < ev.payload.options.length; i++) {
        const opt = ev.payload.options[i]!;
        const card = document.createElement('div');
        card.className = 'card';
        const en = document.createElement('div');
        en.className = 'en';
        en.textContent = opt.en;
        const es = document.createElement('div');
        es.className = 'es';
        es.textContent = opt.es;
        const btn = document.createElement('button');
        btn.className = 'secondary';
        btn.style.marginTop = '6px';
        btn.textContent = 'Marcar útil';
        btn.onclick = () => {
          void chrome.runtime.sendMessage({
            type: 'LITRA_FEEDBACK',
            payload: {
              suggestionId: ev.payload.suggestionId,
              selectedIndex: i,
              rating: 'helpful',
            },
          });
          btn.textContent = '✓ Guardado en memoria';
        };
        card.append(en, es, btn);
        container.appendChild(card);
      }
    }
  }
});
