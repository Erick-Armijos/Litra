import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { clientMemberSchema, createClientSchema, updateClientSchema } from '@litra/shared';
import { makeRequireAuth, makeRequireClientPermission } from '../auth/session.js';
import type { LitraDb } from '../db/client.js';
import { clientMembers, clients, users } from '../db/schema.js';

function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

export function registerClientRoutes(app: FastifyInstance, db: LitraDb): void {
  const requireAuth = makeRequireAuth(db);
  const requireViewer = makeRequireClientPermission(db, 'viewer');
  const requireEditor = makeRequireClientPermission(db, 'editor');
  const requireOwner = makeRequireClientPermission(db, 'owner');

  app.get('/api/clients', { preHandler: [requireAuth] }, async (req) => {
    const user = req.authUser!;
    if (user.role === 'admin') {
      const rows = await db.select().from(clients).orderBy(desc(clients.updatedAt));
      return { clients: rows.map((c) => ({ ...c, permission: 'admin' as const })) };
    }
    const rows = await db
      .select({
        id: clients.id,
        name: clients.name,
        slug: clients.slug,
        defaultSourceLang: clients.defaultSourceLang,
        defaultTargetLang: clients.defaultTargetLang,
        toneProfile: clients.toneProfile,
        summaryMemory: clients.summaryMemory,
        createdBy: clients.createdBy,
        createdAt: clients.createdAt,
        updatedAt: clients.updatedAt,
        permission: clientMembers.permission,
      })
      .from(clientMembers)
      .innerJoin(clients, eq(clientMembers.clientId, clients.id))
      .where(eq(clientMembers.userId, user.id))
      .orderBy(desc(clients.updatedAt));
    return { clients: rows };
  });

  app.post('/api/clients', { preHandler: [requireAuth] }, async (req, reply) => {
    const parsed = createClientSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const user = req.authUser!;
    const id = crypto.randomUUID();
    const now = new Date();
    const baseSlug = parsed.data.slug ?? slugify(parsed.data.name);
    let slug = baseSlug || `client-${id.slice(0, 8)}`;

    const existing = await db.select({ id: clients.id }).from(clients).where(eq(clients.slug, slug)).limit(1);
    if (existing.length > 0) {
      slug = `${slug}-${id.slice(0, 6)}`;
    }

    await db.insert(clients).values({
      id,
      name: parsed.data.name,
      slug,
      defaultSourceLang: parsed.data.defaultSourceLang,
      defaultTargetLang: parsed.data.defaultTargetLang,
      toneProfile: parsed.data.toneProfile ?? null,
      summaryMemory: null,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(clientMembers).values({
      clientId: id,
      userId: user.id,
      permission: 'owner',
      createdAt: now,
    });

    const created = await db.select().from(clients).where(eq(clients.id, id)).limit(1);
    return reply.code(201).send({ client: { ...created[0], permission: 'owner' } });
  });

  app.get('/api/clients/:clientId', { preHandler: [requireViewer] }, async (req, reply) => {
    const { clientId } = req.params as { clientId: string };
    const rows = await db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
    if (!rows[0]) {
      return reply.code(404).send({ error: 'Client not found' });
    }
    return { client: { ...rows[0], permission: req.clientPermission } };
  });

  app.patch('/api/clients/:clientId', { preHandler: [requireEditor] }, async (req, reply) => {
    const { clientId } = req.params as { clientId: string };
    const parsed = updateClientSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    await db
      .update(clients)
      .set({
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.defaultSourceLang !== undefined
          ? { defaultSourceLang: parsed.data.defaultSourceLang }
          : {}),
        ...(parsed.data.defaultTargetLang !== undefined
          ? { defaultTargetLang: parsed.data.defaultTargetLang }
          : {}),
        ...(parsed.data.toneProfile !== undefined ? { toneProfile: parsed.data.toneProfile } : {}),
        ...(parsed.data.summaryMemory !== undefined ? { summaryMemory: parsed.data.summaryMemory } : {}),
        updatedAt: new Date(),
      })
      .where(eq(clients.id, clientId));

    const updated = await db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
    if (!updated[0]) return reply.code(404).send({ error: 'Client not found' });
    return { client: updated[0] };
  });

  app.delete('/api/clients/:clientId', { preHandler: [requireOwner] }, async (req, reply) => {
    const { clientId } = req.params as { clientId: string };
    await db.delete(clients).where(eq(clients.id, clientId));
    return reply.send({ ok: true });
  });

  app.get('/api/clients/:clientId/members', { preHandler: [requireViewer] }, async (req) => {
    const { clientId } = req.params as { clientId: string };
    const rows = await db
      .select({
        userId: clientMembers.userId,
        permission: clientMembers.permission,
        createdAt: clientMembers.createdAt,
        email: users.email,
        name: users.name,
        role: users.role,
      })
      .from(clientMembers)
      .innerJoin(users, eq(clientMembers.userId, users.id))
      .where(eq(clientMembers.clientId, clientId));
    return { members: rows };
  });

  app.post('/api/clients/:clientId/members', { preHandler: [requireOwner] }, async (req, reply) => {
    const { clientId } = req.params as { clientId: string };
    const parsed = clientMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    const userExists = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, parsed.data.userId))
      .limit(1);
    if (userExists.length === 0) {
      return reply.code(404).send({ error: 'User not found' });
    }

    const existing = await db
      .select()
      .from(clientMembers)
      .where(and(eq(clientMembers.clientId, clientId), eq(clientMembers.userId, parsed.data.userId)))
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(clientMembers)
        .set({ permission: parsed.data.permission })
        .where(and(eq(clientMembers.clientId, clientId), eq(clientMembers.userId, parsed.data.userId)));
    } else {
      await db.insert(clientMembers).values({
        clientId,
        userId: parsed.data.userId,
        permission: parsed.data.permission,
        createdAt: new Date(),
      });
    }
    return reply.code(201).send({ ok: true });
  });

  app.delete('/api/clients/:clientId/members/:userId', { preHandler: [requireOwner] }, async (req, reply) => {
    const { clientId, userId } = req.params as { clientId: string; userId: string };
    await db
      .delete(clientMembers)
      .where(and(eq(clientMembers.clientId, clientId), eq(clientMembers.userId, userId)));
    return reply.send({ ok: true });
  });
}
