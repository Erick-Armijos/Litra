import {
  encodePcmFrame,
  wsServerMessageSchema,
  type AudioChannel,
  type SuggestionRating,
  type WsClientMessage,
  type WsServerMessage,
} from '@litra/shared';

export interface LitraWsClientOptions {
  wsUrl: string;
  token: string;
  onEvent: (msg: WsServerMessage) => void;
  onStatus?: (status: 'connecting' | 'connected' | 'reconnecting' | 'closed') => void;
  reconnectDelayMs?: number;
  maxReconnectAttempts?: number;
  WebSocketCtor?: typeof WebSocket;
}

export class LitraWsClient {
  private ws: WebSocket | null = null;
  private closedByUser = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly WS: typeof WebSocket;

  constructor(private readonly opts: LitraWsClientOptions) {
    this.WS = opts.WebSocketCtor ?? WebSocket;
  }

  connect(): void {
    this.closedByUser = false;
    this.opts.onStatus?.(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    const socket = new this.WS(this.opts.wsUrl);
    socket.binaryType = 'arraybuffer';
    this.ws = socket;

    socket.addEventListener('open', () => {
      this.reconnectAttempts = 0;
      this.sendJson({
        type: 'auth',
        ts: Date.now(),
        payload: { token: this.opts.token },
      });
      this.opts.onStatus?.('connected');
    });

    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      try {
        const parsed = wsServerMessageSchema.parse(JSON.parse(event.data));
        this.opts.onEvent(parsed);
      } catch {
        // Ignore malformed server events
      }
    });

    socket.addEventListener('close', (ev) => {
      this.ws = null;
      const nonRetryable = ev.code === 4401 || ev.code === 4403 || ev.code === 4404;
      if (this.closedByUser || nonRetryable) {
        this.opts.onStatus?.('closed');
        return;
      }
      const maxAttempts = this.opts.maxReconnectAttempts ?? 10;
      if (this.reconnectAttempts >= maxAttempts) {
        this.opts.onStatus?.('closed');
        return;
      }
      const delay = (this.opts.reconnectDelayMs ?? 1000) * Math.pow(1.5, this.reconnectAttempts);
      this.reconnectAttempts += 1;
      this.opts.onStatus?.('reconnecting');
      this.reconnectTimer = setTimeout(() => {
        this.connect();
      }, delay);
    });
  }

  sendJson(msg: WsClientMessage): void {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  sendPcm(channel: AudioChannel, pcmBytes: Uint8Array): void {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(encodePcmFrame(channel, pcmBytes));
    }
  }

  requestSuggestion(contextText?: string, segmentId?: string): void {
    this.sendJson({
      type: 'suggestion.request',
      ts: Date.now(),
      payload: { contextText, segmentId },
    });
  }

  sendFeedback(params: {
    suggestionId: string;
    selectedIndex?: number;
    editedReply?: string;
    editedReplyEs?: string;
    rating: SuggestionRating;
  }): void {
    this.sendJson({
      type: 'suggestion.feedback',
      ts: Date.now(),
      payload: params,
    });
  }

  addNote(text: string, segmentId?: string): void {
    this.sendJson({
      type: 'note.add',
      ts: Date.now(),
      payload: { text, segmentId },
    });
  }

  endSession(reason: 'user_stop' | 'tab_closed' = 'user_stop'): void {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.sendJson({
      type: 'session.end',
      ts: Date.now(),
      payload: { reason },
    });
    this.ws?.close(1000, 'Session ended');
  }

  close(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close(1000, 'Client closed');
  }
}
