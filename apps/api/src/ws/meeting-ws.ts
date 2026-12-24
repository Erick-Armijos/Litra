import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import type { WebSocket } from 'ws';
import {
  decodePcmFrame,
  wsClientMessageSchema,
  type AudioChannel,
  type WsServerMessage,
} from '@litra/shared';
import type { AIProvider } from '../ai/types.js';
import { getUserClientPermission, hasMinPermission, validateToken, type AuthUser } from '../auth/session.js';
import type { LitraDb } from '../db/client.js';
import {
  clients,
  glossaryTerms,
  meetings,
  meetingSegments,
  qaMemory,
  suggestedReplies,
} from '../db/schema.js';
import type { AudioStore } from '../services/audio-store.js';
import { enqueueJob } from '../services/jobs.js';
import { ClientVectorCache, hybridSearch, indexChunks } from '../services/rag.js';

export interface WsDeps {
  db: LitraDb;
  pool: Pool;
  ai: AIProvider;
  cache: ClientVectorCache;
  audioStore: AudioStore;
}

function sendJson(socket: WebSocket, msg: WsServerMessage): void {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify(msg));
  }
}

function computeRms(pcm: Buffer): number {
  const samples = Math.floor(pcm.byteLength / 2);
  if (samples === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples; i++) {
    const sample = pcm.readInt16LE(i * 2) / 32768;
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / samples);
}

interface ChannelState {
  buffer: Buffer[];
  bufferedBytes: number;
  startMs: number;
  hintText?: string;
}

export function registerMeetingWs(app: FastifyInstance, deps: WsDeps): void {
  app.get('/ws/meetings/:meetingId', { websocket: true }, (socket: WebSocket, req) => {
    const { meetingId } = req.params as { meetingId: string };
    let authUser: AuthUser | null = null;
    let clientId = '';
    let clientName = '';
    let sourceLang = 'en';
    let targetLang = 'es';
    let toneProfile: string | null = null;
    let sampleRate = 16000;
    let startedAtMs = Date.now();
    let endedExplicitly = false;
    const recentTranscript: string[] = [];

    const channels: Record<AudioChannel, ChannelState> = {
      remote: { buffer: [], bufferedBytes: 0, startMs: 0 },
      local: { buffer: [], bufferedBytes: 0, startMs: 0 },
    };

    const authTimer = setTimeout(() => {
      if (!authUser) {
        sendJson(socket, {
          type: 'error',
          ts: Date.now(),
          payload: { code: 'AUTH_TIMEOUT', message: 'First frame auth required within 5s', fatal: true },
        });
        socket.close(4401, 'Auth timeout');
      }
    }, 5000);
    authTimer.unref?.();

    const pingTimer = setInterval(() => {
      if (socket.readyState === 1) {
        socket.ping();
      }
    }, 20000);
    pingTimer.unref?.();

    let messageChain = Promise.resolve();

    async function flushChannel(channel: AudioChannel): Promise<void> {
      const state = channels[channel];
      if (state.bufferedBytes === 0) return;

      const pcm = Buffer.concat(state.buffer);
      const startMs = state.startMs;
      const hintText = state.hintText;
      state.buffer = [];
      state.bufferedBytes = 0;
      state.hintText = undefined;

      const endMs = Math.max(startMs + 250, Date.now() - startedAtMs);
      const tempId = `tmp_${crypto.randomUUID().slice(0, 8)}`;

      sendJson(socket, {
        type: 'transcript.partial',
        ts: Date.now(),
        payload: {
          tempId,
          channel,
          startMs,
          text: hintText ?? '...',
        },
      });

      const stt = await deps.ai.transcribePcm(pcm, {
        sampleRate,
        language: channel === 'remote' ? sourceLang : targetLang,
        channel,
        hintText,
      });

      if (!stt.text) return;

      const glossary = await deps.db
        .select({
          sourceTerm: glossaryTerms.sourceTerm,
          targetTerm: glossaryTerms.targetTerm,
          contextNote: glossaryTerms.contextNote,
        })
        .from(glossaryTerms)
        .where(eq(glossaryTerms.clientId, clientId));

      const segmentId = crypto.randomUUID();
      const speakerLabel = channel === 'local' ? 'local' : 'remote';

      const translation = await deps.ai.translateWithGlossary(stt.text, {
        sourceLang: channel === 'remote' ? sourceLang : targetLang,
        targetLang: channel === 'remote' ? targetLang : sourceLang,
        glossary,
      });

      // Check question & prepare suggestions after persisting segment
      const ctxHits = await hybridSearch(deps.db, deps.pool, deps.ai, deps.cache, {
        clientId,
        query: stt.text,
        topK: 4,
      });

      const qaRows = await deps.db
        .select({
          questionText: qaMemory.questionText,
          approvedAnswerEn: qaMemory.approvedAnswerEn,
          approvedAnswerEs: qaMemory.approvedAnswerEs,
        })
        .from(qaMemory)
        .where(and(eq(qaMemory.clientId, clientId), eq(qaMemory.verified, true)))
        .orderBy(desc(qaMemory.usageCount))
        .limit(3);

      const sug =
        channel === 'remote'
          ? await deps.ai.detectQuestionAndSuggest({
              utterance: stt.text,
              recentTranscript,
              contextChunks: ctxHits.map((h) => h.content),
              qaMemory: qaRows,
              glossary,
              toneProfile,
              force: false,
            })
          : { isQuestion: false, options: [] };

      await deps.db.insert(meetingSegments).values({
        id: segmentId,
        meetingId,
        speakerLabel,
        startMs,
        endMs,
        originalText: stt.text,
        translatedText: translation.translatedText,
        isQuestion: sug.isQuestion,
        createdAt: new Date(),
      });

      recentTranscript.push(`${speakerLabel}: ${stt.text}`);
      if (recentTranscript.length > 16) recentTranscript.shift();

      sendJson(socket, {
        type: 'transcript.final',
        ts: Date.now(),
        payload: {
          segmentId,
          channel,
          speakerLabel,
          startMs,
          endMs,
          text: stt.text,
          isQuestion: sug.isQuestion,
        },
      });

      sendJson(socket, {
        type: 'translation.final',
        ts: Date.now(),
        payload: {
          segmentId,
          translatedText: translation.translatedText,
          glossaryHits: translation.glossaryHits,
        },
      });

      if (sug.isQuestion && sug.options.length > 0) {
        const suggestionId = crypto.randomUUID();
        await deps.db.insert(suggestedReplies).values({
          id: suggestionId,
          meetingId,
          segmentId,
          triggerText: stt.text,
          suggestionsJson: sug.options,
          createdAt: new Date(),
        });

        sendJson(socket, {
          type: 'suggestion.ready',
          ts: Date.now(),
          payload: {
            suggestionId,
            segmentId,
            triggerText: stt.text,
            options: sug.options,
          },
        });
      }
    }

    async function handleBinary(raw: Buffer): Promise<void> {
      if (!authUser) {
        sendJson(socket, {
          type: 'error',
          ts: Date.now(),
          payload: { code: 'UNAUTHORIZED', message: 'Authenticate before sending audio', fatal: true },
        });
        socket.close(4401, 'Unauthorized');
        return;
      }

      const decoded = decodePcmFrame(new Uint8Array(raw));
      const pcmBuf = Buffer.from(decoded.pcm);
      await deps.audioStore.appendPcm(meetingId, decoded.channel, pcmBuf);

      const state = channels[decoded.channel];
      const rms = computeRms(pcmBuf);
      const isSilence = rms < 0.008;

      if (state.bufferedBytes === 0) {
        state.startMs = Math.max(0, Date.now() - startedAtMs);
      }

      state.buffer.push(pcmBuf);
      state.bufferedBytes += pcmBuf.byteLength;

      // Flush on silence after enough audio (~0.35s at 16kHz mono 16-bit) or ~1.5s max buffer
      const bytesPerSec = sampleRate * 2;
      const shouldFlush =
        (isSilence && state.bufferedBytes >= Math.floor(bytesPerSec * 0.35)) ||
        state.bufferedBytes >= Math.floor(bytesPerSec * 1.5);

      if (shouldFlush) {
        await flushChannel(decoded.channel);
      }
    }

    async function handleText(rawText: string): Promise<void> {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        sendJson(socket, {
          type: 'error',
          ts: Date.now(),
          payload: { code: 'INVALID_JSON', message: 'Malformed JSON frame', fatal: false },
        });
        return;
      }

      const result = wsClientMessageSchema.safeParse(parsedJson);
      if (!result.success) {
        sendJson(socket, {
          type: 'error',
          ts: Date.now(),
          payload: { code: 'INVALID_EVENT', message: result.error.message, fatal: false },
        });
        return;
      }

      const msg = result.data;

      if (msg.type === 'auth') {
        const user = await validateToken(deps.db, msg.payload.token);
        if (!user) {
          sendJson(socket, {
            type: 'error',
            ts: Date.now(),
            payload: { code: 'UNAUTHORIZED', message: 'Invalid or expired token', fatal: true },
          });
          socket.close(4401, 'Unauthorized');
          return;
        }

        const meetingRows = await deps.db
          .select()
          .from(meetings)
          .where(eq(meetings.id, meetingId))
          .limit(1);
        const meeting = meetingRows[0];
        if (!meeting) {
          sendJson(socket, {
            type: 'error',
            ts: Date.now(),
            payload: { code: 'NOT_FOUND', message: 'Meeting not found', fatal: true },
          });
          socket.close(4404, 'Meeting not found');
          return;
        }

        const perm = await getUserClientPermission(deps.db, user, meeting.clientId);
        if (!hasMinPermission(perm, 'editor')) {
          sendJson(socket, {
            type: 'error',
            ts: Date.now(),
            payload: { code: 'FORBIDDEN', message: 'Insufficient permission for client', fatal: true },
          });
          socket.close(4403, 'Forbidden');
          return;
        }

        const clientRows = await deps.db
          .select()
          .from(clients)
          .where(eq(clients.id, meeting.clientId))
          .limit(1);
        const client = clientRows[0];
        if (!client) {
          sendJson(socket, {
            type: 'error',
            ts: Date.now(),
            payload: { code: 'NOT_FOUND', message: 'Client not found', fatal: true },
          });
          socket.close(4404, 'Client not found');
          return;
        }

        const glossaryList = await deps.db
          .select({ id: glossaryTerms.id })
          .from(glossaryTerms)
          .where(eq(glossaryTerms.clientId, client.id));

        clearTimeout(authTimer);
        authUser = user;
        clientId = client.id;
        clientName = client.name;
        sourceLang = client.defaultSourceLang;
        targetLang = client.defaultTargetLang;
        toneProfile = client.toneProfile;
        startedAtMs = meeting.startedAt.getTime();

        sendJson(socket, {
          type: 'auth.ok',
          ts: Date.now(),
          payload: {
            meetingId,
            userId: user.id,
            clientId,
            clientName,
            glossaryCount: glossaryList.length,
          },
        });
        return;
      }

      if (!authUser) {
        sendJson(socket, {
          type: 'error',
          ts: Date.now(),
          payload: { code: 'UNAUTHORIZED', message: 'Authenticate with auth frame first', fatal: true },
        });
        socket.close(4401, 'Unauthorized');
        return;
      }

      if (msg.type === 'session.start') {
        sourceLang = msg.payload.sourceLang;
        targetLang = msg.payload.targetLang;
        await deps.db
          .update(meetings)
          .set({
            status: 'live',
            platform: msg.payload.platform ?? 'browser',
          })
          .where(eq(meetings.id, meetingId));
        return;
      }

      if (msg.type === 'audio.meta') {
        sampleRate = msg.payload.sampleRate;
        if (msg.payload.sourceLang) sourceLang = msg.payload.sourceLang;
        if (msg.payload.targetLang) targetLang = msg.payload.targetLang;
        if (msg.payload.hintText) {
          channels.remote.hintText = msg.payload.hintText;
        }
        return;
      }

      if (msg.type === 'suggestion.request') {
        const trigger =
          msg.payload.contextText?.trim() ||
          recentTranscript.slice(-1)[0] ||
          'Please suggest a helpful next response.';
        const glossary = await deps.db
          .select({
            sourceTerm: glossaryTerms.sourceTerm,
            targetTerm: glossaryTerms.targetTerm,
            contextNote: glossaryTerms.contextNote,
          })
          .from(glossaryTerms)
          .where(eq(glossaryTerms.clientId, clientId));

        const ctxHits = await hybridSearch(deps.db, deps.pool, deps.ai, deps.cache, {
          clientId,
          query: trigger,
          topK: 4,
        });
        const qaRows = await deps.db
          .select({
            questionText: qaMemory.questionText,
            approvedAnswerEn: qaMemory.approvedAnswerEn,
            approvedAnswerEs: qaMemory.approvedAnswerEs,
          })
          .from(qaMemory)
          .where(and(eq(qaMemory.clientId, clientId), eq(qaMemory.verified, true)))
          .orderBy(desc(qaMemory.usageCount))
          .limit(3);

        const sug = await deps.ai.detectQuestionAndSuggest({
          utterance: trigger,
          recentTranscript,
          contextChunks: ctxHits.map((h) => h.content),
          qaMemory: qaRows,
          glossary,
          toneProfile,
          force: true,
        });
        const suggestionId = crypto.randomUUID();
        await deps.db.insert(suggestedReplies).values({
          id: suggestionId,
          meetingId,
          segmentId: msg.payload.segmentId ?? null,
          triggerText: trigger,
          suggestionsJson: sug.options,
          createdAt: new Date(),
        });
        sendJson(socket, {
          type: 'suggestion.ready',
          ts: Date.now(),
          payload: {
            suggestionId,
            segmentId: msg.payload.segmentId,
            triggerText: trigger,
            options: sug.options,
          },
        });
        return;
      }

      if (msg.type === 'suggestion.feedback') {
        const rows = await deps.db
          .select()
          .from(suggestedReplies)
          .where(and(eq(suggestedReplies.id, msg.payload.suggestionId), eq(suggestedReplies.meetingId, meetingId)))
          .limit(1);
        const sugRow = rows[0];
        if (!sugRow) {
          sendJson(socket, {
            type: 'error',
            ts: Date.now(),
            payload: { code: 'NOT_FOUND', message: 'Suggestion not found', fatal: false },
          });
          return;
        }

        await deps.db
          .update(suggestedReplies)
          .set({
            selectedIndex: msg.payload.selectedIndex ?? null,
            editedReply: msg.payload.editedReply ?? null,
            rating: msg.payload.rating,
          })
          .where(eq(suggestedReplies.id, sugRow.id));

        if (msg.payload.rating === 'helpful' || msg.payload.rating === 'edited') {
          const idx = msg.payload.selectedIndex ?? 0;
          const chosen = sugRow.suggestionsJson[idx] ?? sugRow.suggestionsJson[0];
          const answerEn = (msg.payload.editedReply ?? chosen?.en ?? '').trim();
          const answerEs = (msg.payload.editedReplyEs ?? chosen?.es ?? answerEn).trim();
          if (answerEn) {
            const qaId = crypto.randomUUID();
            await deps.db.insert(qaMemory).values({
              id: qaId,
              clientId,
              sourceMeetingId: meetingId,
              questionText: sugRow.triggerText,
              approvedAnswerEn: answerEn,
              approvedAnswerEs: answerEs,
              source: 'feedback',
              verified: true,
              usageCount: 1,
              updatedAt: new Date(),
            });
            await indexChunks(deps.db, deps.ai, deps.cache, {
              clientId,
              sourceType: 'qa',
              sourceId: qaId,
              texts: [`Q: ${sugRow.triggerText}\nA (EN): ${answerEn}\nA (ES): ${answerEs}`],
            });
          }
        }
        return;
      }

      if (msg.type === 'note.add') {
        const noteId = crypto.randomUUID();
        await indexChunks(deps.db, deps.ai, deps.cache, {
          clientId,
          sourceType: 'note',
          sourceId: noteId,
          texts: [msg.payload.text],
        });
        return;
      }

      if (msg.type === 'session.end') {
        endedExplicitly = true;
        await flushChannel('remote');
        await flushChannel('local');
        await deps.audioStore.flush(meetingId);

        await deps.db
          .update(meetings)
          .set({
            status: 'processing',
            endedAt: new Date(),
          })
          .where(eq(meetings.id, meetingId));

        const jobId = await enqueueJob(deps.db, 'post_meeting', { meetingId });
        sendJson(socket, {
          type: 'job.queued',
          ts: Date.now(),
          payload: {
            meetingId,
            jobId,
            jobType: 'post_meeting',
          },
        });
      }
    }

    socket.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      messageChain = messageChain
        .then(async () => {
          if (isBinary) {
            const buf = Array.isArray(data)
              ? Buffer.concat(data)
              : Buffer.isBuffer(data)
                ? data
                : Buffer.from(data);
            await handleBinary(buf);
          } else {
            const text = Array.isArray(data)
              ? Buffer.concat(data).toString('utf8')
              : Buffer.isBuffer(data)
                ? data.toString('utf8')
                : Buffer.from(data).toString('utf8');
            await handleText(text);
          }
        })
        .catch((err) => {
          sendJson(socket, {
            type: 'error',
            ts: Date.now(),
            payload: {
              code: 'SERVER_ERROR',
              message: err instanceof Error ? err.message : 'Unexpected WebSocket error',
              fatal: false,
            },
          });
        });
    });

    socket.on('close', () => {
      clearTimeout(authTimer);
      clearInterval(pingTimer);
      if (!endedExplicitly && authUser) {
        // Keep meeting status as 'live' during reconnect grace window; flush audio already received
        void deps.audioStore.flush(meetingId);
      }
    });
  });
}
