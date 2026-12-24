import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { qaMemorySchema, updateQaMemorySchema } from '@litra/shared';
import type { AIProvider } from '../ai/types.js';
import { makeRequireClientPermission } from '../auth/session.js';
import type { LitraDb } from '../db/client.js';
import { qaMemory } from '../db/schema.js';
import { ClientVectorCache, deleteSourceChunks, indexChunks } from '../services/rag.js';

export function registerQaMemoryRoutes(
  app: FastifyInstance,
  db: LitraDb,
  ai: AIProvider,
  cache: ClientVectorCache,
): void {
  const requireViewer = makeRequireClientPermission(db, 'viewer');
  const requireEditor = makeRequireClientPermission(db, 'editor');

  app.get('/api/clients/:clientId/qa-memory', { preHandler: [requireViewer] }, async (req) => {
    const { clientId } = req.params as { clientId: string };
    const rows = await db
      .select()
      .from(qaMemory)
      .where(eq(qaMemory.clientId, clientId))
      .orderBy(desc(qaMemory.updatedAt));
    return { items: rows };
  });

  app.post('/api/clients/:clientId/qa-memory', { preHandler: [requireEditor] }, async (req, reply) => {
    const { clientId } = req.params as { clientId: string };
    const parsed = qaMemorySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    const id = crypto.randomUUID();
    await db.insert(qaMemory).values({
      id,
      clientId,
      sourceMeetingId: parsed.data.sourceMeetingId ?? null,
      questionText: parsed.data.questionText,
      approvedAnswerEn: parsed.data.approvedAnswerEn,
      approvedAnswerEs: parsed.data.approvedAnswerEs,
      source: parsed.data.source ?? 'manual',
      verified: parsed.data.verified ?? true,
      usageCount: 0,
      updatedAt: new Date(),
    });

    await indexChunks(db, ai, cache, {
      clientId,
      sourceType: 'qa',
      sourceId: id,
      texts: [
        `Q: ${parsed.data.questionText}\nA (EN): ${parsed.data.approvedAnswerEn}\nA (ES): ${parsed.data.approvedAnswerEs}`,
      ],
      replaceExisting: true,
    });

    const created = await db.select().from(qaMemory).where(eq(qaMemory.id, id)).limit(1);
    return reply.code(201).send({ item: created[0] });
  });

  app.patch('/api/clients/:clientId/qa-memory/:qaId', { preHandler: [requireEditor] }, async (req, reply) => {
    const { clientId, qaId } = req.params as { clientId: string; qaId: string };
    const parsed = updateQaMemorySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    await db
      .update(qaMemory)
      .set({
        ...(parsed.data.questionText !== undefined ? { questionText: parsed.data.questionText } : {}),
        ...(parsed.data.approvedAnswerEn !== undefined
          ? { approvedAnswerEn: parsed.data.approvedAnswerEn }
          : {}),
        ...(parsed.data.approvedAnswerEs !== undefined
          ? { approvedAnswerEs: parsed.data.approvedAnswerEs }
          : {}),
        ...(parsed.data.verified !== undefined ? { verified: parsed.data.verified } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(qaMemory.id, qaId), eq(qaMemory.clientId, clientId)));

    const rows = await db
      .select()
      .from(qaMemory)
      .where(and(eq(qaMemory.id, qaId), eq(qaMemory.clientId, clientId)))
      .limit(1);
    const updated = rows[0];
    if (!updated) return reply.code(404).send({ error: 'Q&A item not found' });

    await indexChunks(db, ai, cache, {
      clientId,
      sourceType: 'qa',
      sourceId: updated.id,
      texts: [
        `Q: ${updated.questionText}\nA (EN): ${updated.approvedAnswerEn}\nA (ES): ${updated.approvedAnswerEs}`,
      ],
      replaceExisting: true,
    });

    return { item: updated };
  });

  app.delete('/api/clients/:clientId/qa-memory/:qaId', { preHandler: [requireEditor] }, async (req, reply) => {
    const { clientId, qaId } = req.params as { clientId: string; qaId: string };
    await deleteSourceChunks(db, cache, clientId, 'qa', qaId);
    await db.delete(qaMemory).where(and(eq(qaMemory.id, qaId), eq(qaMemory.clientId, clientId)));
    return reply.send({ ok: true });
  });

  app.get('/api/clients/:clientId/qa-memory/export.jsonl', { preHandler: [requireViewer] }, async (req, reply) => {
    const { clientId } = req.params as { clientId: string };
    const rows = await db
      .select()
      .from(qaMemory)
      .where(and(eq(qaMemory.clientId, clientId), eq(qaMemory.verified, true)))
      .orderBy(desc(qaMemory.updatedAt));

    const lines = rows.map((row) =>
      JSON.stringify({
        messages: [
          {
            role: 'system',
            content: 'You are a bilingual engineering meeting assistant. Respond concisely in English and Spanish.',
          },
          { role: 'user', content: row.questionText },
          {
            role: 'assistant',
            content: JSON.stringify({
              en: row.approvedAnswerEn,
              es: row.approvedAnswerEs,
            }),
          },
        ],
        metadata: {
          id: row.id,
          clientId: row.clientId,
          source: row.source,
        },
      }),
    );

    reply.header('Content-Type', 'application/x-ndjson; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="litra-qa-${clientId}.jsonl"`);
    return reply.send(lines.join('\n') + (lines.length ? '\n' : ''));
  });
}
