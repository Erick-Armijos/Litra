import { describe, expect, it } from 'vitest';
import {
  AUDIO_CHANNEL_LOCAL,
  AUDIO_CHANNEL_REMOTE,
  decodePcmFrame,
  encodePcmFrame,
  wsClientMessageSchema,
  wsServerMessageSchema,
} from '../src/index.js';

describe('WS protocol & binary PCM framing', () => {
  it('round-trips remote and local PCM binary frames', () => {
    const pcm = new Uint8Array([0x01, 0x02, 0xfe, 0xff]);
    const remoteFrame = encodePcmFrame('remote', pcm);
    expect(remoteFrame[0]).toBe(AUDIO_CHANNEL_REMOTE);
    const decodedRemote = decodePcmFrame(remoteFrame);
    expect(decodedRemote.channel).toBe('remote');
    expect(Array.from(decodedRemote.pcm)).toEqual(Array.from(pcm));

    const localFrame = encodePcmFrame('local', pcm);
    expect(localFrame[0]).toBe(AUDIO_CHANNEL_LOCAL);
    const decodedLocal = decodePcmFrame(localFrame);
    expect(decodedLocal.channel).toBe('local');
    expect(Array.from(decodedLocal.pcm)).toEqual(Array.from(pcm));
  });

  it('rejects empty or invalid channel PCM frames', () => {
    expect(() => decodePcmFrame(new Uint8Array([]))).toThrow(/empty/i);
    expect(() => decodePcmFrame(new Uint8Array([0x09, 0x00, 0x01]))).toThrow(/Invalid PCM channel/);
  });

  it('validates client and server WebSocket envelopes', () => {
    const auth = wsClientMessageSchema.parse({
      type: 'auth',
      ts: Date.now(),
      payload: { token: 'ltr_sess_abc' },
    });
    expect(auth.type).toBe('auth');

    const suggestion = wsServerMessageSchema.parse({
      type: 'suggestion.ready',
      ts: Date.now(),
      payload: {
        suggestionId: '11111111-1111-4111-8111-111111111111',
        triggerText: 'Can we deploy Friday?',
        options: [{ en: 'Yes after QA.', es: 'Sí después de QA.', tone: 'pragmatic' }],
      },
    });
    expect(suggestion.type).toBe('suggestion.ready');

    expect(() =>
      wsClientMessageSchema.parse({
        type: 'unknown.event',
        ts: Date.now(),
        payload: {},
      }),
    ).toThrow();
  });
});
