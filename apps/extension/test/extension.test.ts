import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import WebSocket, { WebSocketServer } from 'ws';
import { decodePcmFrame } from '@litra/shared';
import { buildPcmWsFrame, float32ToInt16Pcm, resampleFloat32 } from '../src/lib/pcm.js';
import { LitraWsClient } from '../src/lib/ws-client.js';

describe('Chrome Extension MV3 PCM & WS Client', () => {
  it('resamples 48kHz Float32 to 16kHz Int16 PCM and wraps channel header byte', () => {
    const input = new Float32Array(480);
    for (let i = 0; i < input.length; i++) {
      input[i] = i % 2 === 0 ? 1.5 : -1.5; // verify clamping
    }
    const down = resampleFloat32(input, 48000, 16000);
    expect(down.length).toBe(160);

    const pcm = float32ToInt16Pcm(new Float32Array([1.5, -1.5, 0]));
    const view = new DataView(pcm.buffer);
    expect(view.getInt16(0, true)).toBe(32767);
    expect(view.getInt16(2, true)).toBe(-32768);
    expect(view.getInt16(4, true)).toBe(0);

    const frame = buildPcmWsFrame('remote', input, 48000);
    const decoded = decodePcmFrame(frame);
    expect(decoded.channel).toBe('remote');
    expect(decoded.pcm.byteLength).toBe(160 * 2);
  });

  it('has valid Manifest V3 structure', () => {
    const manifestPath = path.resolve(__dirname, '../public/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      manifest_version: number;
      permissions: string[];
      background: { service_worker: string };
      side_panel: { default_path: string };
    };
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toContain('tabCapture');
    expect(manifest.permissions).toContain('offscreen');
    expect(manifest.background.service_worker).toBe('background.js');
    expect(manifest.side_panel.default_path).toBe('sidepanel.html');
  });

  it('authenticates on first frame and receives typed events over real WebSocket', async () => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
    const addr = wss.address();
    if (!addr || typeof addr === 'string') throw new Error('No WS port');

    let receivedAuthToken = '';
    wss.on('connection', (sock) => {
      sock.on('message', (data, isBinary) => {
        if (isBinary) return;
        const msg = JSON.parse(data.toString('utf8')) as { type: string; payload: { token?: string } };
        if (msg.type === 'auth') {
          receivedAuthToken = msg.payload.token ?? '';
          sock.send(
            JSON.stringify({
              type: 'auth.ok',
              ts: Date.now(),
              payload: {
                meetingId: '11111111-1111-4111-8111-111111111111',
                userId: '22222222-2222-4222-8222-222222222222',
                clientId: '33333333-3333-4333-8333-333333333333',
                clientName: 'TestClient',
                glossaryCount: 4,
              },
            }),
          );
        }
      });
    });

    const gotAuthOk = await new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS timeout')), 4000);
      const client = new LitraWsClient({
        wsUrl: `ws://127.0.0.1:${addr.port}/ws/meetings/test`,
        token: 'ltr_sess_ext',
        WebSocketCtor: WebSocket as unknown as typeof globalThis.WebSocket,
        onEvent: (ev) => {
          if (ev.type === 'auth.ok') {
            clearTimeout(timer);
            client.close();
            resolve(ev.payload.glossaryCount === 4);
          }
        },
      });
      client.connect();
    });

    await new Promise<void>((resolve) => wss.close(() => resolve()));
    expect(receivedAuthToken).toBe('ltr_sess_ext');
    expect(gotAuthOk).toBe(true);
  });
});
