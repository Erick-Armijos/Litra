import type { Readable } from 'node:stream';
import WebSocket from 'ws';
import {
  encodePcmFrame,
  wsServerMessageSchema,
  type AudioChannel,
  type WsServerMessage,
} from '@litra/shared';

export interface DesktopBridgeOptions {
  wsUrl: string;
  token: string;
  channel?: AudioChannel;
  sampleRate?: number;
  hintText?: string;
  onEvent?: (msg: WsServerMessage) => void;
}

export class DesktopAudioBridge {
  private ws: WebSocket | null = null;
  private eventQueue: WsServerMessage[] = [];
  private waiters: Array<{
    predicate: (m: WsServerMessage) => boolean;
    resolve: (m: WsServerMessage) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  constructor(private readonly opts: DesktopBridgeOptions) {}

  async connect(): Promise<Extract<WsServerMessage, { type: 'auth.ok' }>> {
    this.ws = new WebSocket(this.opts.wsUrl);
    await new Promise<void>((resolve, reject) => {
      this.ws!.once('open', () => resolve());
      this.ws!.once('error', reject);
    });

    this.ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      try {
        const msg = wsServerMessageSchema.parse(JSON.parse(data.toString('utf8')));
        this.eventQueue.push(msg);
        this.opts.onEvent?.(msg);
        const keep = [];
        for (const w of this.waiters) {
          if (w.predicate(msg)) {
            clearTimeout(w.timer);
            w.resolve(msg);
          } else {
            keep.push(w);
          }
        }
        this.waiters = keep;
      } catch {
        // Ignore non-protocol frame
      }
    });

    this.ws.send(
      JSON.stringify({
        type: 'auth',
        ts: Date.now(),
        payload: { token: this.opts.token },
      }),
    );

    const authOk = await this.waitFor('auth.ok', 5000);
    this.ws.send(
      JSON.stringify({
        type: 'audio.meta',
        ts: Date.now(),
        payload: {
          sampleRate: this.opts.sampleRate ?? 16000,
          micEnabled: (this.opts.channel ?? 'remote') === 'local',
          ...(this.opts.hintText ? { hintText: this.opts.hintText } : {}),
        },
      }),
    );
    return authOk;
  }

  waitFor<T extends WsServerMessage['type']>(
    type: T,
    timeoutMs = 8000,
  ): Promise<Extract<WsServerMessage, { type: T }>> {
    const existing = this.eventQueue.find(
      (m): m is Extract<WsServerMessage, { type: T }> => m.type === type,
    );
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timeout waiting for "${type}"`));
      }, timeoutMs);
      this.waiters.push({
        predicate: (m) => m.type === type,
        resolve: resolve as (m: WsServerMessage) => void,
        reject,
        timer,
      });
    });
  }

  sendPcmChunk(pcm: Buffer | Uint8Array): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Bridge WebSocket is not connected');
    }
    const frame = encodePcmFrame(this.opts.channel ?? 'remote', pcm);
    this.ws.send(frame);
  }

  async pipePcmStream(stream: Readable): Promise<void> {
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      this.sendPcmChunk(buf);
    }
  }

  async endAndClose(): Promise<Extract<WsServerMessage, { type: 'job.queued' }>> {
    if (!this.ws) throw new Error('Bridge not connected');
    this.ws.send(
      JSON.stringify({
        type: 'session.end',
        ts: Date.now(),
        payload: { reason: 'user_stop' },
      }),
    );
    const queued = await this.waitFor('job.queued', 8000);
    this.ws.close(1000, 'Done');
    return queued;
  }
}
