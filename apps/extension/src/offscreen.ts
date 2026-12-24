import { LitraWsClient } from './lib/ws-client.js';

let wsClient: LitraWsClient | null = null;
let audioCtx: AudioContext | null = null;
const activeStreams: MediaStream[] = [];

async function startCapture(params: {
  streamId: string;
  wsUrl: string;
  token: string;
  clientId: string;
  micEnabled: boolean;
}) {
  stopCapture();

  const tabStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: params.streamId,
      },
    } as unknown as MediaTrackConstraints,
    video: false,
  });
  activeStreams.push(tabStream);

  audioCtx = new AudioContext();
  await audioCtx.audioWorklet.addModule('pcm-worklet.js');

  wsClient = new LitraWsClient({
    wsUrl: params.wsUrl,
    token: params.token,
    onEvent: (msg) => {
      chrome.runtime.sendMessage({ type: 'LITRA_WS_EVENT', event: msg }).catch(() => undefined);
    },
    onStatus: (status) => {
      chrome.runtime.sendMessage({ type: 'LITRA_WS_STATUS', status }).catch(() => undefined);
    },
  });
  wsClient.connect();

  const remoteSource = audioCtx.createMediaStreamSource(tabStream);
  const remoteNode = new AudioWorkletNode(audioCtx, 'pcm-capture-processor');
  remoteNode.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
    wsClient?.sendPcm('remote', new Uint8Array(ev.data));
  };
  remoteSource.connect(remoteNode);
  // Keep tab audio audible to the user
  remoteSource.connect(audioCtx.destination);

  if (params.micEnabled) {
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      activeStreams.push(micStream);
      const micSource = audioCtx.createMediaStreamSource(micStream);
      const micNode = new AudioWorkletNode(audioCtx, 'pcm-capture-processor');
      micNode.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
        wsClient?.sendPcm('local', new Uint8Array(ev.data));
      };
      micSource.connect(micNode);
    } catch {
      // Optional mic failed; continue with tab audio
    }
  }
}

function stopCapture() {
  wsClient?.endSession('user_stop');
  wsClient = null;
  for (const s of activeStreams) {
    s.getTracks().forEach((t) => t.stop());
  }
  activeStreams.length = 0;
  if (audioCtx) {
    void audioCtx.close();
    audioCtx = null;
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'OFFSCREEN_START') {
    void startCapture(msg);
  } else if (msg?.type === 'OFFSCREEN_STOP') {
    stopCapture();
  } else if (msg?.type === 'LITRA_SUGGEST_NOW') {
    wsClient?.requestSuggestion(msg.contextText);
  } else if (msg?.type === 'LITRA_ADD_NOTE') {
    wsClient?.addNote(msg.text);
  } else if (msg?.type === 'LITRA_FEEDBACK') {
    wsClient?.sendFeedback(msg.payload);
  }
});
