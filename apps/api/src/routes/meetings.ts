import crypto from 'node:crypto';
import { asc, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import { createMeetingSchema, searchQuerySchema } from '@litra/shared';
import type { AIProvider } from '../ai/types.js';
import {
  getUserClientPermission,
  hasMinPermission,
  makeRequireAuth,
  makeRequireClientPermission,
} from '../auth/session.js';
import type { LitraDb } from '../db/client.js';
import { meetings, meetingSegments, suggestedReplies } from '../db/schema.js';
import type { AudioStore } from '../services/audio-store.js';
import { enqueueJob } from '../services/jobs.js';
import { ClientVectorCache, hybridSearch } from '../services/rag.js';

export function registerMeetingRoutes(
  app: FastifyInstance,
  db: LitraDb,
  pool: Pool,
  ai: AIProvider,
  cache: ClientVectorCache,
  audioStore: AudioStore,
): void {
  const requireAuth = makeRequireAuth(db);
  const requireViewer = makeRequireClientPermission(db, 'viewer');
  const requireEditor = makeRequireClientPermission(db, 'editor');

  app.get('/api/clients/:clientId/meetings', { preHandler: [requireViewer] }, async (req) => {
    const { clientId } = req.params as { clientId: string };
    const rows = await db
      .select()
      .from(meetings)
      .where(eq(meetings.clientId, clientId))
      .orderBy(desc(meetings.startedAt));
    return { meetings: rows };
  });

  app.post('/api/clients/:clientId/meetings', { preHandler: [requireEditor] }, async (req, reply) => {
    const { clientId } = req.params as { clientId: string };
    const parsed = createMeetingSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const id = crypto.randomUUID();
    const now = new Date();
    await db.insert(meetings).values({
      id,
      clientId,
      createdBy: req.authUser!.id,
      title: parsed.data.title,
      platform: parsed.data.platform,
      startedAt: now,
      endedAt: null,
      audioPath: null,
      status: 'live',
      summaryMd: null,
      decisionsJson: null,
      actionItemsJson: null,
      createdAt: now,
    });

    const created = await db.select().from(meetings).where(eq(meetings.id, id)).limit(1);
    return reply.code(201).send({ meeting: created[0] });
  });

  app.get('/api/meetings/:meetingId', { preHandler: [requireAuth] }, async (req, reply) => {
    const { meetingId } = req.params as { meetingId: string };
    const rows = await db.select().from(meetings).where(eq(meetings.id, meetingId)).limit(1);
    const meeting = rows[0];
    if (!meeting) return reply.code(404).send({ error: 'Meeting not found' });

    const perm = await getUserClientPermission(db, req.authUser!, meeting.clientId);
    if (!hasMinPermission(perm, 'viewer')) {
      return reply.code(403).send({ error: 'Forbidden' });
    }

    const segments = await db
      .select()
      .from(meetingSegments)
      .where(eq(meetingSegments.meetingId, meetingId))
      .orderBy(asc(meetingSegments.startMs));

    const suggestions = await db
      .select()
      .from(suggestedReplies)
      .where(eq(suggestedReplies.meetingId, meetingId))
      .orderBy(asc(suggestedReplies.createdAt));

    return { meeting, segments, suggestions };
  });

  app.get('/api/meetings/:meetingId/audio', { preHandler: [requireAuth] }, async (req, reply) => {
    const { meetingId } = req.params as { meetingId: string };
    const rows = await db.select().from(meetings).where(eq(meetings.id, meetingId)).limit(1);
    const meeting = rows[0];
    if (!meeting || !meeting.audioPath) {
      return reply.code(404).send({ error: 'Meeting audio not found' });
    }

    const perm = await getUserClientPermission(db, req.authUser!, meeting.clientId);
    if (!hasMinPermission(perm, 'viewer')) {
      return reply.code(403).send({ error: 'Forbidden' });
    }

    const info = audioStore.getAudioStreamInfo(meeting.audioPath, req.headers.range);
    if (!info) return reply.code(404).send({ error: 'Audio file missing on disk' });

    reply.header('Accept-Ranges', 'bytes');
    reply.header('Content-Type', 'audio/wav');
    if (info.isPartial) {
      reply.code(206);
      reply.header('Content-Range', `bytes ${info.start}-${info.end}/${info.totalSize}`);
      reply.header('Content-Length', String(info.end - info.start + 1));
    } else {
      reply.header('Content-Length', String(info.totalSize));
    }
    return reply.send(info.stream);
  });

  app.post('/api/meetings/:meetingId/end', { preHandler: [requireAuth] }, async (req, reply) => {
    const { meetingId } = req.params as { meetingId: string };
    const rows = await db.select().from(meetings).where(eq(meetings.id, meetingId)).limit(1);
    const meeting = rows[0];
    if (!meeting) return reply.code(404).send({ error: 'Meeting not found' });

    const perm = await getUserClientPermission(db, req.authUser!, meeting.clientId);
    if (!hasMinPermission(perm, 'editor')) {
      return reply.code(403).send({ error: 'Forbidden' });
    }

    await db
      .update(meetings)
      .set({ status: 'processing', endedAt: meeting.endedAt ?? new Date() })
      .where(eq(meetings.id, meetingId));

    const jobId = await enqueueJob(db, 'post_meeting', { meetingId });
    return reply.send({ ok: true, meetingId, jobId });
  });

  app.post('/api/clients/:clientId/search', { preHandler: [requireViewer] }, async (req, reply) => {
    const { clientId } = req.params as { clientId: string };
    const parsed = searchQuerySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    const hits = await hybridSearch(db, pool, ai, cache, {
      clientId,
      query: parsed.data.query,
      topK: parsed.data.topK,
      sourceTypes: parsed.data.sourceTypes,
    });
    return { hits };
  });
}
