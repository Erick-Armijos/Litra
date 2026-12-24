import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { makeRequireClientPermission } from '../auth/session.js';
import type { LitraDb } from '../db/client.js';
import { clientDocuments } from '../db/schema.js';
import type { DocumentStore } from '../services/audio-store.js';
import { enqueueJob } from '../services/jobs.js';
import { ClientVectorCache, deleteSourceChunks } from '../services/rag.js';

const jsonUploadSchema = z.object({
  title: z.string().trim().min(1).max(255),
  content: z.string().min(1),
  mimeType: z.string().trim().default('text/plain'),
});

export function registerDocumentRoutes(
  app: FastifyInstance,
  db: LitraDb,
  docStore: DocumentStore,
  cache: ClientVectorCache,
): void {
  const requireViewer = makeRequireClientPermission(db, 'viewer');
  const requireEditor = makeRequireClientPermission(db, 'editor');

  app.get('/api/clients/:clientId/documents', { preHandler: [requireViewer] }, async (req) => {
    const { clientId } = req.params as { clientId: string };
    const rows = await db
      .select({
        id: clientDocuments.id,
        clientId: clientDocuments.clientId,
        title: clientDocuments.title,
        mimeType: clientDocuments.mimeType,
        status: clientDocuments.status,
        uploadedBy: clientDocuments.uploadedBy,
        createdAt: clientDocuments.createdAt,
      })
      .from(clientDocuments)
      .where(eq(clientDocuments.clientId, clientId))
      .orderBy(desc(clientDocuments.createdAt));
    return { documents: rows };
  });

  app.post('/api/clients/:clientId/documents', { preHandler: [requireEditor] }, async (req, reply) => {
    const { clientId } = req.params as { clientId: string };
    const docId = crypto.randomUUID();
    let title = '';
    let mimeType = 'text/plain';
    let fileBuffer: Buffer;

    if (req.isMultipart()) {
      const part = await req.file();
      if (!part) {
        return reply.code(400).send({ error: 'No file uploaded' });
      }
      title = part.filename || 'document.txt';
      mimeType = part.mimetype || 'application/octet-stream';
      fileBuffer = await part.toBuffer();
    } else {
      const parsed = jsonUploadSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      title = parsed.data.title;
      mimeType = parsed.data.mimeType;
      fileBuffer = Buffer.from(parsed.data.content, 'utf8');
    }

    const filePath = await docStore.saveDocument(clientId, docId, title, fileBuffer);
    await db.insert(clientDocuments).values({
      id: docId,
      clientId,
      title,
      filePath,
      mimeType,
      extractedText: null,
      status: 'pending',
      uploadedBy: req.authUser!.id,
      createdAt: new Date(),
    });

    const jobId = await enqueueJob(db, 'ingest_doc', { documentId: docId, clientId });

    return reply.code(201).send({
      document: {
        id: docId,
        clientId,
        title,
        mimeType,
        status: 'pending',
        uploadedBy: req.authUser!.id,
        createdAt: new Date().toISOString(),
      },
      jobId,
    });
  });

  app.delete('/api/clients/:clientId/documents/:docId', { preHandler: [requireEditor] }, async (req, reply) => {
    const { clientId, docId } = req.params as { clientId: string; docId: string };
    const rows = await db
      .select()
      .from(clientDocuments)
      .where(and(eq(clientDocuments.id, docId), eq(clientDocuments.clientId, clientId)))
      .limit(1);
    const doc = rows[0];
    if (!doc) return reply.code(404).send({ error: 'Document not found' });

    await docStore.deleteDocument(doc.filePath);
    await deleteSourceChunks(db, cache, clientId, 'document', docId);
    await db.delete(clientDocuments).where(eq(clientDocuments.id, docId));
    return reply.send({ ok: true });
  });
}
