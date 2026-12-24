import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildLitraApp, type LitraAppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { startEphemeralMysql, type EphemeralMysql } from './helpers/mysql-test-server.js';

describe('Auth, Clients & Per-Client ACL (real MySQL 8.0)', () => {
  let mysql: EphemeralMysql;
  let ctx: LitraAppContext;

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
  }, 60000);

  afterAll(async () => {
    await ctx?.close();
    await mysql?.stop();
  });

  it('registers first user as admin, authenticates, revokes logout, and enforces strict client ACLs', async () => {
    const health = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'ok', db: 'mysql', aiProvider: 'mock' });

    // First user automatically becomes admin
    const rAdmin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'admin@oficina.local', name: 'Admin User', password: 'StrongPassword1!' },
    });
    expect(rAdmin.statusCode).toBe(201);
    const adminBody = rAdmin.json() as { token: string; user: { id: string; role: string } };
    expect(adminBody.user.role).toBe('admin');

    // Second and third users become members
    const rMemberA = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'alice@oficina.local', name: 'Alice', password: 'StrongPassword1!' },
    });
    expect(rMemberA.statusCode).toBe(201);
    const alice = rMemberA.json() as { token: string; user: { id: string; role: string } };
    expect(alice.user.role).toBe('member');

    const rMemberB = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'bob@oficina.local', name: 'Bob', password: 'StrongPassword1!' },
    });
    expect(rMemberB.statusCode).toBe(201);
    const bob = rMemberB.json() as { token: string; user: { id: string; role: string } };

    // Alice creates a private client
    const rClient = await ctx.app.inject({
      method: 'POST',
      url: '/api/clients',
      headers: { authorization: `Bearer ${alice.token}` },
      payload: { name: 'Acme Billing', defaultSourceLang: 'en', defaultTargetLang: 'es' },
    });
    expect(rClient.statusCode).toBe(201);
    const clientId = (rClient.json() as { client: { id: string } }).client.id;

    // Bob MUST be denied (403) on Alice's client
    const bobDenied = await ctx.app.inject({
      method: 'GET',
      url: `/api/clients/${clientId}`,
      headers: { authorization: `Bearer ${bob.token}` },
    });
    expect(bobDenied.statusCode).toBe(403);

    // Bob's client list must not contain Acme Billing
    const bobList = await ctx.app.inject({
      method: 'GET',
      url: '/api/clients',
      headers: { authorization: `Bearer ${bob.token}` },
    });
    expect((bobList.json() as { clients: Array<{ id: string }> }).clients).toHaveLength(0);

    // Admin can still view all clients
    const adminView = await ctx.app.inject({
      method: 'GET',
      url: `/api/clients/${clientId}`,
      headers: { authorization: `Bearer ${adminBody.token}` },
    });
    expect(adminView.statusCode).toBe(200);

    // Alice grants Bob 'viewer' access -> Bob can read but NOT edit
    const addMember = await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/members`,
      headers: { authorization: `Bearer ${alice.token}` },
      payload: { userId: bob.user.id, permission: 'viewer' },
    });
    expect(addMember.statusCode).toBe(201);

    const bobRead = await ctx.app.inject({
      method: 'GET',
      url: `/api/clients/${clientId}`,
      headers: { authorization: `Bearer ${bob.token}` },
    });
    expect(bobRead.statusCode).toBe(200);

    const bobEditDenied = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/clients/${clientId}`,
      headers: { authorization: `Bearer ${bob.token}` },
      payload: { name: 'Hacked Name' },
    });
    expect(bobEditDenied.statusCode).toBe(403);

    // Logout revokes token immediately
    const rLogout = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: `Bearer ${bob.token}` },
    });
    expect(rLogout.statusCode).toBe(200);

    const afterLogout = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${bob.token}` },
    });
    expect(afterLogout.statusCode).toBe(401);

    // Login issues new valid session
    const rLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'bob@oficina.local', password: 'StrongPassword1!' },
    });
    expect(rLogin.statusCode).toBe(200);
    const newBobToken = (rLogin.json() as { token: string }).token;
    const meOk = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${newBobToken}` },
    });
    expect(meOk.statusCode).toBe(200);

    // Bad password rejected
    const badLogin = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'bob@oficina.local', password: 'WrongPassword!' },
    });
    expect(badLogin.statusCode).toBe(401);
  });
});
