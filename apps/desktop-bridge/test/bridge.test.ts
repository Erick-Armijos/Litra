import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { decodePcmFrame } from '@litra/shared';
import { DesktopAudioBridge } from '../src/bridge.js';

describe('DesktopAudioBridge (WASAPI/stdin -> WS PCM)', () => {
  it('authenticates, streams binary 16kHz PCM chunks, receives captions, and ends session cleanly', async () => {
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
    const addr = wss.address();
    if (!addr || typeof addr === 'string') throw new Error('No port');

    let receivedPcmBytes = 0;
    wss.on('connection', (sock) => {
      sock.on('message', (data, isBinary) => {
        if (isBinary) {
          const decoded = decodePcmFrame(new Uint8Array(data as Buffer));
          expect(decoded.channel).toBe('remote');
          receivedPcmBytes += decoded.pcm.byteLength;
          return;
        }
        const msg = JSON.parse(data.toString('utf8')) as { type: string };
        if (msg.type === 'auth') {
          sock.send(
            JSON.stringify({
              type: 'auth.ok',
              ts: Date.now(),
              payload: {
                meetingId: '11111111-1111-4111-8111-111111111111',
                userId: '22222222-2222-4222-8222-222222222222',
                clientId: '33333333-3333-4333-8333-333333333333',
                clientName: 'TeamsDesktopClient',
                glossaryCount: 2,
              },
            }),
          );
          sock.send(
            JSON.stringify({
              type: 'transcript.final',
              ts: Date.now(),
              payload: {
                segmentId: '44444444-4444-4444-8444-444444444444',
                channel: 'remote',
                speakerLabel: 'remote',
                startMs: 0,
                endMs: 1000,
                text: 'Desktop call audio works!',
                isQuestion: false,
              },
            }),
          );
        } else if (msg.type === 'session.end') {
          sock.send(
            JSON.stringify({
              type: 'job.queued',
              ts: Date.now(),
              payload: {
                meetingId: '11111111-1111-4111-8111-111111111111',
                jobId: '55555555-5555-4555-8555-555555555555',
                jobType: 'post_meeting',
              },
            }),
          );
        }
      });
    });

    const bridge = new DesktopAudioBridge({
      wsUrl: `ws://127.0.0.1:${addr.port}/ws/meetings/test`,
      token: 'ltr_sess_desktop',
      channel: 'remote',
    });

    const authOk = await bridge.connect();
    expect(authOk.payload.clientName).toBe('TeamsDesktopClient');

    const chunkA = Buffer.alloc(6400, 10);
    const chunkB = Buffer.alloc(6400, 20);
    await bridge.pipePcmStream(Readable.from([chunkA, chunkB]));

    const transcript = await bridge.waitFor('transcript.final');
    expect(transcript.payload.text).toBe('Desktop call audio works!');

    const queued = await bridge.endAndClose();
    expect(queued.payload.jobType).toBe('post_meeting');

    await new Promise<void>((resolve) => wss.close(() => resolve()));
    expect(receivedPcmBytes).toBe(12800);
  });
});
