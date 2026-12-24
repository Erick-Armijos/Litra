import crypto from 'node:crypto';
import { count, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { loginSchema, registerSchema } from '@litra/shared';
import { hashPassword, verifyPassword } from '../auth/password.js';
import {
  createSession,
  extractBearerToken,
  makeRequireAuth,
  requireAdmin,
  revokeSession,
} from '../auth/session.js';
import type { AppConfig } from '../config.js';
import type { LitraDb } from '../db/client.js';
import { users } from '../db/schema.js';

function toUserDto(u: {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'member';
  isActive: boolean;
  createdAt: Date;
}) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    isActive: u.isActive,
    createdAt: u.createdAt.toISOString(),
  };
}

export function registerAuthRoutes(app: FastifyInstance, db: LitraDb, cfg: AppConfig): void {
  const requireAuth = makeRequireAuth(db);

  app.post('/api/auth/register', async (req, reply) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    const totalRows = await db.select({ total: count() }).from(users);
    const totalUsers = Number(totalRows[0]?.total ?? 0);
    const isFirstUser = totalUsers === 0;

    if (!isFirstUser && !cfg.allowSelfRegister) {
      const token = extractBearerToken(req);
      if (!token) {
        return reply.code(403).send({ error: 'Self-registration is disabled' });
      }
      await requireAuth(req, reply);
      if (reply.sent) return;
      if (req.authUser?.role !== 'admin') {
        return reply.code(403).send({ error: 'Only admins can register new users' });
      }
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      return reply.code(409).send({ error: 'Email already registered' });
    }

    const now = new Date();
    const id = crypto.randomUUID();
    const role = isFirstUser ? 'admin' : 'member';
    const passwordHash = await hashPassword(parsed.data.password);

    await db.insert(users).values({
      id,
      email,
      name: parsed.data.name,
      passwordHash,
      role,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    const session = await createSession(db, id, cfg.sessionTtlHours);
    return reply.code(201).send({
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      user: toUserDto({
        id,
        email,
        name: parsed.data.name,
        role,
        isActive: true,
        createdAt: now,
      }),
    });
  });

  app.post('/api/auth/login', async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    const email = parsed.data.email.toLowerCase();
    const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const user = rows[0];
    if (!user || !user.isActive) {
      return reply.code(401).send({ error: 'Invalid credentials' });
    }

    const valid = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!valid) {
      return reply.code(401).send({ error: 'Invalid credentials' });
    }

    const session = await createSession(db, user.id, cfg.sessionTtlHours);
    return reply.send({
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      user: toUserDto(user),
    });
  });

  app.post('/api/auth/logout', { preHandler: [requireAuth] }, async (req, reply) => {
    if (req.sessionToken) {
      await revokeSession(db, req.sessionToken);
    }
    return reply.send({ ok: true });
  });

  app.get('/api/auth/me', { preHandler: [requireAuth] }, async (req) => {
    return { user: toUserDto(req.authUser!) };
  });

  app.get('/api/users', { preHandler: [requireAuth, requireAdmin] }, async () => {
    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        isActive: users.isActive,
        createdAt: users.createdAt,
      })
      .from(users);
    return { users: rows.map(toUserDto) };
  });
}
