import crypto from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { glossaryTermSchema, updateGlossaryTermSchema } from '@litra/shared';
import { makeRequireClientPermission } from '../auth/session.js';
import type { LitraDb } from '../db/client.js';
import { glossaryTerms } from '../db/schema.js';

export function registerGlossaryRoutes(app: FastifyInstance, db: LitraDb): void {
  const requireViewer = makeRequireClientPermission(db, 'viewer');
  const requireEditor = makeRequireClientPermission(db, 'editor');

  app.get('/api/clients/:clientId/glossary', { preHandler: [requireViewer] }, async (req) => {
    const { clientId } = req.params as { clientId: string };
    const rows = await db
      .select()
      .from(glossaryTerms)
      .where(eq(glossaryTerms.clientId, clientId))
      .orderBy(asc(glossaryTerms.sourceTerm));
    return { terms: rows };
  });

  app.post('/api/clients/:clientId/glossary', { preHandler: [requireEditor] }, async (req, reply) => {
    const { clientId } = req.params as { clientId: string };
    const parsed = glossaryTermSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    const existing = await db
      .select({ id: glossaryTerms.id })
      .from(glossaryTerms)
      .where(
        and(eq(glossaryTerms.clientId, clientId), eq(glossaryTerms.sourceTerm, parsed.data.sourceTerm)),
      )
      .limit(1);
    if (existing.length > 0) {
      return reply.code(409).send({ error: 'Term already exists in glossary' });
    }

    const id = crypto.randomUUID();
    await db.insert(glossaryTerms).values({
      id,
      clientId,
      sourceTerm: parsed.data.sourceTerm,
      targetTerm: parsed.data.targetTerm,
      contextNote: parsed.data.contextNote ?? null,
      autoExtracted: false,
      verified: parsed.data.verified ?? true,
      createdBy: req.authUser!.id,
      updatedAt: new Date(),
    });

    const created = await db.select().from(glossaryTerms).where(eq(glossaryTerms.id, id)).limit(1);
    return reply.code(201).send({ term: created[0] });
  });

  app.patch('/api/clients/:clientId/glossary/:termId', { preHandler: [requireEditor] }, async (req, reply) => {
    const { clientId, termId } = req.params as { clientId: string; termId: string };
    const parsed = updateGlossaryTermSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    await db
      .update(glossaryTerms)
      .set({
        ...(parsed.data.sourceTerm !== undefined ? { sourceTerm: parsed.data.sourceTerm } : {}),
        ...(parsed.data.targetTerm !== undefined ? { targetTerm: parsed.data.targetTerm } : {}),
        ...(parsed.data.contextNote !== undefined ? { contextNote: parsed.data.contextNote } : {}),
        ...(parsed.data.verified !== undefined ? { verified: parsed.data.verified } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(glossaryTerms.id, termId), eq(glossaryTerms.clientId, clientId)));

    const updated = await db
      .select()
      .from(glossaryTerms)
      .where(and(eq(glossaryTerms.id, termId), eq(glossaryTerms.clientId, clientId)))
      .limit(1);
    if (!updated[0]) return reply.code(404).send({ error: 'Glossary term not found' });
    return { term: updated[0] };
  });

  app.delete('/api/clients/:clientId/glossary/:termId', { preHandler: [requireEditor] }, async (req, reply) => {
    const { clientId, termId } = req.params as { clientId: string; termId: string };
    await db
      .delete(glossaryTerms)
      .where(and(eq(glossaryTerms.id, termId), eq(glossaryTerms.clientId, clientId)));
    return reply.send({ ok: true });
  });
}
