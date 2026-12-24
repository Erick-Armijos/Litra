import crypto from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ClientPermission, UserRole } from '@litra/shared';
import type { LitraDb } from '../db/client.js';
import { clientMembers, sessions, users } from '../db/schema.js';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  createdAt: Date;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
    sessionToken?: string;
    clientPermission?: ClientPermission | 'admin';
  }
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function extractBearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith('bearer ')) {
    const token = header.slice(7).trim();
    return token.length > 0 ? token : null;
  }
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k === 'litra_token' && v.length > 0) {
        return decodeURIComponent(v);
      }
    }
  }
  return null;
}

export async function createSession(
  db: LitraDb,
  userId: string,
  ttlHours: number,
): Promise<{ token: string; expiresAt: Date }> {
  const rawToken = `ltr_sess_${crypto.randomBytes(32).toString('hex')}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000);
  await db.insert(sessions).values({
    id: crypto.randomUUID(),
    userId,
    tokenHash: hashSessionToken(rawToken),
    expiresAt,
    createdAt: now,
  });
  return { token: rawToken, expiresAt };
}

export async function validateToken(db: LitraDb, token: string): Promise<AuthUser | null> {
  if (!token) return null;
  const now = new Date();
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      isActive: users.isActive,
      createdAt: users.createdAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, hashSessionToken(token)), gt(sessions.expiresAt, now)))
    .limit(1);

  const row = rows[0];
  if (!row || !row.isActive) return null;
  return row;
}

export async function revokeSession(db: LitraDb, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)));
}

export async function cleanupExpiredSessions(db: LitraDb): Promise<void> {
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
}

const PERM_RANK: Record<ClientPermission, number> = {
  viewer: 1,
  editor: 2,
  owner: 3,
};

export async function getUserClientPermission(
  db: LitraDb,
  user: AuthUser,
  clientId: string,
): Promise<ClientPermission | 'admin' | null> {
  if (user.role === 'admin') {
    return 'admin';
  }
  const rows = await db
    .select({ permission: clientMembers.permission })
    .from(clientMembers)
    .where(and(eq(clientMembers.clientId, clientId), eq(clientMembers.userId, user.id)))
    .limit(1);
  return rows[0]?.permission ?? null;
}

export function hasMinPermission(
  actual: ClientPermission | 'admin' | null,
  required: ClientPermission,
): boolean {
  if (!actual) return false;
  if (actual === 'admin') return true;
  return PERM_RANK[actual] >= PERM_RANK[required];
}

export function makeRequireAuth(db: LitraDb) {
  return async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const token = extractBearerToken(req);
    if (!token) {
      await reply.code(401).send({ error: 'Authentication required' });
      return;
    }
    const user = await validateToken(db, token);
    if (!user) {
      await reply.code(401).send({ error: 'Invalid or expired session' });
      return;
    }
    req.authUser = user;
    req.sessionToken = token;
  };
}

export async function requireAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!req.authUser || req.authUser.role !== 'admin') {
    await reply.code(403).send({ error: 'Admin role required' });
  }
}

export function makeRequireClientPermission(db: LitraDb, minPerm: ClientPermission) {
  const requireAuth = makeRequireAuth(db);
  return async function requireClientPermission(
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    await requireAuth(req, reply);
    if (reply.sent || !req.authUser) return;
    const params = req.params as { clientId?: string };
    const clientId = params.clientId;
    if (!clientId) {
      await reply.code(400).send({ error: 'Missing clientId parameter' });
      return;
    }
    const perm = await getUserClientPermission(db, req.authUser, clientId);
    if (!hasMinPermission(perm, minPerm)) {
      await reply.code(403).send({ error: 'Forbidden: insufficient client permissions' });
      return;
    }
    req.clientPermission = perm ?? undefined;
  };
}
