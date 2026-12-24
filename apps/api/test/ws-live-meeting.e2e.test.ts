import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { encodePcmFrame, type WsServerMessage } from '@litra/shared';
import { buildLitraApp, type LitraAppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { startEphemeralMysql, type EphemeralMysql } from './helpers/mysql-test-server.js';

function createTonePcm(sampleCount: number, amplitude = 12000): Buffer {
  const buf = Buffer.alloc(sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    const val = Math.round(Math.sin((i / 16000) * 2 * Math.PI * 440) * amplitude);
    buf.writeInt16LE(val, i * 2);
  }
  return buf;
}

function createSilencePcm(sampleCount: number): Buffer {
  return Buffer.alloc(sampleCount * 2, 0);
}

class WsRecorder {
  messages: WsServerMessage[] = [];
  private waiters: Array<{
    predicate: (m: WsServerMessage) => boolean;
    resolve: (m: WsServerMessage) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  constructor(public readonly ws: WebSocket) {
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(data.toString('utf8')) as WsServerMessage;
      this.messages.push(msg);
      const remaining = [];
      for (const w of this.waiters) {
        if (w.predicate(msg)) {
          clearTimeout(w.timer);
          w.resolve(msg);
        } else {
          remaining.push(w);
        }
      }
      this.waiters = remaining;
    });
  }

  waitFor<T extends WsServerMessage['type']>(
    type: T,
    timeoutMs = 8000,
    extra?: (m: Extract<WsServerMessage, { type: T }>) => boolean,
  ): Promise<Extract<WsServerMessage, { type: T }>> {
    const existing = this.messages.find(
      (m): m is Extract<WsServerMessage, { type: T }> =>
        m.type === type && (!extra || extra(m as Extract<WsServerMessage, { type: T }>)),
    );
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for WS message "${type}". Received: ${this.messages.map((m) => m.type).join(', ')}`));
      }, timeoutMs);
      this.waiters.push({
        predicate: (m) => m.type === type && (!extra || extra(m as Extract<WsServerMessage, { type: T }>)),
        resolve: resolve as (m: WsServerMessage) => void,
        reject,
        timer,
      });
    });
  }
}

describe('Live Meeting WebSocket E2E -> Post-Meeting Auto-Learning (real MySQL 8.0)', () => {
  let mysql: EphemeralMysql;
  let ctx: LitraAppContext;
  let wsBaseUrl = '';

  beforeAll(async () => {
    mysql = await startEphemeralMysql();
    const cfg = loadConfig({
      DATABASE_URL: mysql.databaseUrl,
      DATA_DIR: mysql.dataDir,
      AI_PROVIDER: 'mock',
      WORKER_ENABLED: 'false',
      LOG_LEVEL: 'silent',
    });
    ctx = await buildLitraApp(cfg, { pool: mysql.pool, skipMigrations: true });
    await ctx.app.listen({ host: '127.0.0.1', port: 0 });
    const addr = ctx.app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('No listening port');
    wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
  }, 60000);

  afterAll(async () => {
    await ctx?.close();
    await mysql?.stop();
  });

  it('rejects unauthenticated and unauthorized WebSocket clients', async () => {
    const regA = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'owner@litra.local', name: 'Owner', password: 'StrongPassword1!' },
    });
    const ownerToken = (regA.json() as { token: string }).token;

    const regB = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'intruder@litra.local', name: 'Intruder', password: 'StrongPassword1!' },
    });
    const intruderToken = (regB.json() as { token: string }).token;

    const cRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/clients',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'SecretClient' },
    });
    const clientId = (cRes.json() as { client: { id: string } }).client.id;

    const mRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/meetings`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { title: 'Private Call' },
    });
    const meetingId = (mRes.json() as { meeting: { id: string } }).meeting.id;

    // Invalid token -> close 4401
    const badCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${wsBaseUrl}/ws/meetings/${meetingId}`);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'auth', ts: Date.now(), payload: { token: 'invalid' } }));
      });
      ws.on('close', (code) => resolve(code));
    });
    expect(badCode).toBe(4401);

    // Valid token but not a member of client -> close 4403
    const forbiddenCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`${wsBaseUrl}/ws/meetings/${meetingId}`);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'auth', ts: Date.now(), payload: { token: intruderToken } }));
      });
      ws.on('close', (code) => resolve(code));
    });
    expect(forbiddenCode).toBe(4403);

    // Clean up test meeting so live-meeting throttling does not pause later tests
    await ctx.pool.query("UPDATE meetings SET status = 'completed' WHERE id = ?", [meetingId]);
  });

  it('runs complete live streaming, glossary translation, suggestions, feedback->QA memory, reconnect, WAV audio & post-meeting auto-learning', async () => {
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'owner@litra.local', password: 'StrongPassword1!' },
    });
    const token = (login.json() as { token: string }).token;

    const cRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/clients',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Globex ERP', defaultSourceLang: 'en', defaultTargetLang: 'es' },
    });
    const clientId = (cRes.json() as { client: { id: string } }).client.id;

    // Seed glossary + context doc
    await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/glossary`,
      headers: { authorization: `Bearer ${token}` },
      payload: { sourceTerm: 'billing export', targetTerm: 'exportación de facturación', verified: true },
    });
    await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/documents`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        title: 'erp-runbook.txt',
        mimeType: 'text/plain',
        content: 'The billing export migration requires ERP staging validation before Friday.',
      },
    });
    await ctx.worker.runOnce(); // index doc

    const mRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/meetings`,
      headers: { authorization: `Bearer ${token}` },
      payload: { title: 'Weekly Sync', platform: 'google-meet' },
    });
    const meetingId = (mRes.json() as { meeting: { id: string } }).meeting.id;

    // Connect WebSocket #1
    const ws1 = new WebSocket(`${wsBaseUrl}/ws/meetings/${meetingId}`);
    const rec1 = new WsRecorder(ws1);
    await new Promise<void>((resolve) => ws1.on('open', () => resolve()));

    ws1.send(JSON.stringify({ type: 'auth', ts: Date.now(), payload: { token } }));
    const authOk = await rec1.waitFor('auth.ok');
    expect(authOk.payload.glossaryCount).toBe(1);
    expect(authOk.payload.clientName).toBe('Globex ERP');

    // Provide hintText via audio.meta and send real 16kHz PCM speech + silence boundary
    ws1.send(
      JSON.stringify({
        type: 'audio.meta',
        ts: Date.now(),
        payload: {
          sampleRate: 16000,
          micEnabled: true,
          hintText: 'Can we deploy the billing export to GraphQL gateway before Friday?',
        },
      }),
    );
    ws1.send(encodePcmFrame('remote', createTonePcm(8000))); // 0.5s speech
    ws1.send(encodePcmFrame('remote', createSilencePcm(4000))); // 0.25s silence triggers VAD flush

    const partial = await rec1.waitFor('transcript.partial');
    expect(partial.payload.channel).toBe('remote');

    const finalSeg = await rec1.waitFor('transcript.final');
    expect(finalSeg.payload.text).toContain('billing export');
    expect(finalSeg.payload.isQuestion).toBe(true);

    const tr = await rec1.waitFor('translation.final');
    expect(tr.payload.glossaryHits).toContain('billing export');
    expect(tr.payload.translatedText).toContain('exportación de facturación');

    const sug = await rec1.waitFor('suggestion.ready');
    expect(sug.payload.options.length).toBeGreaterThanOrEqual(2);
    expect(sug.payload.options[0]?.en).toBeTruthy();
    expect(sug.payload.options[0]?.es).toBeTruthy();

    // Send human feedback -> promotes reply into qa_memory
    ws1.send(
      JSON.stringify({
        type: 'suggestion.feedback',
        ts: Date.now(),
        payload: {
          suggestionId: sug.payload.suggestionId,
          selectedIndex: 0,
          editedReply: 'Yes, we confirmed the GraphQL billing export deploy for Friday after QA.',
          editedReplyEs: 'Sí, confirmamos el despliegue de exportación de facturación GraphQL para el viernes tras QA.',
          rating: 'edited',
        },
      }),
    );

    // Save a live meeting note
    ws1.send(
      JSON.stringify({
        type: 'note.add',
        ts: Date.now(),
        payload: { text: 'Agreed to freeze ERP database schema changes until Tuesday.' },
      }),
    );

    // Simulate abrupt disconnect (no session.end)
    ws1.close();
    await new Promise((r) => setTimeout(r, 150));

    // Reconnect WS #2 to the same meetingId
    const ws2 = new WebSocket(`${wsBaseUrl}/ws/meetings/${meetingId}`);
    const rec2 = new WsRecorder(ws2);
    await new Promise<void>((resolve) => ws2.on('open', () => resolve()));
    ws2.send(JSON.stringify({ type: 'auth', ts: Date.now(), payload: { token } }));
    await rec2.waitFor('auth.ok');

    // End meeting -> queues post_meeting job
    ws2.send(JSON.stringify({ type: 'session.end', ts: Date.now(), payload: { reason: 'user_stop' } }));
    const queued = await rec2.waitFor('job.queued');
    expect(queued.payload.jobType).toBe('post_meeting');
    ws2.close();

    // Execute background post_meeting worker
    const processed = await ctx.worker.runOnce();
    expect(processed?.type).toBe('post_meeting');

    // Verify meeting detail (summary, decisions, action items, diarized speakers)
    const detail = await ctx.app.inject({
      method: 'GET',
      url: `/api/meetings/${meetingId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json() as {
      meeting: { status: string; audioPath: string | null; summaryMd: string | null; decisionsJson: string[]; actionItemsJson: unknown[] };
      segments: Array<{ speakerLabel: string }>;
    };
    expect(body.meeting.status).toBe('completed');
    expect(body.meeting.audioPath).toContain('meeting.wav');
    expect(body.meeting.summaryMd).toContain('Globex ERP');
    expect(body.meeting.decisionsJson.length).toBeGreaterThanOrEqual(1);
    expect(body.meeting.actionItemsJson.length).toBeGreaterThanOrEqual(1);
    expect(body.segments[0]?.speakerLabel).toContain('Globex ERP Speaker 1');

    // Verify WAV audio streaming + Range header support
    const audioFull = await ctx.app.inject({
      method: 'GET',
      url: `/api/meetings/${meetingId}/audio`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(audioFull.statusCode).toBe(200);
    expect(audioFull.headers['content-type']).toBe('audio/wav');
    expect(audioFull.rawPayload.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(audioFull.rawPayload.subarray(8, 12).toString('ascii')).toBe('WAVE');

    const audioRange = await ctx.app.inject({
      method: 'GET',
      url: `/api/meetings/${meetingId}/audio`,
      headers: { authorization: `Bearer ${token}`, range: 'bytes=0-43' },
    });
    expect(audioRange.statusCode).toBe(206);
    expect(audioRange.rawPayload.byteLength).toBe(44);

    // Verify auto-extracted candidate glossary term (GraphQL) added as unverified
    const glossaryRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/clients/${clientId}/glossary`,
      headers: { authorization: `Bearer ${token}` },
    });
    const terms = (glossaryRes.json() as { terms: Array<{ sourceTerm: string; autoExtracted: boolean; verified: boolean }> }).terms;
    const autoTerm = terms.find((t) => t.sourceTerm === 'GraphQL');
    expect(autoTerm).toBeDefined();
    expect(autoTerm?.autoExtracted).toBe(true);
    expect(autoTerm?.verified).toBe(false);

    // Verify qa_memory promotion + LoRA JSONL export
    const exportRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/clients/${clientId}/qa-memory/export.jsonl`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(exportRes.statusCode).toBe(200);
    const lines = exportRes.body.trim().split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(1);
    const parsedLine = JSON.parse(lines[0]!) as { messages: Array<{ role: string; content: string }> };
    expect(parsedLine.messages).toHaveLength(3);
    expect(parsedLine.messages[2]?.content).toContain('GraphQL billing export');

    // Verify live note is immediately found by hybrid search
    const noteSearch = await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/search`,
      headers: { authorization: `Bearer ${token}` },
      payload: { query: 'freeze ERP database schema', sourceTypes: ['note'] },
    });
    expect(noteSearch.statusCode).toBe(200);
    expect((noteSearch.json() as { hits: Array<{ content: string }> }).hits[0]?.content).toContain('schema changes');
  });
});
