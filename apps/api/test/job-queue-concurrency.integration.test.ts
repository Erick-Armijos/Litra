import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildLitraApp, type LitraAppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { claimNextJob, enqueueJob, failJob } from '../src/services/jobs.js';
import { startEphemeralMysql, type EphemeralMysql } from './helpers/mysql-test-server.js';

describe('Job Queue SKIP LOCKED, Retries & Live-Call Throttling (real MySQL 8.0)', () => {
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

  it('prevents double-claiming across concurrent workers with FOR UPDATE SKIP LOCKED', async () => {
    const job1 = await enqueueJob(ctx.db, 'reembed', { clientId: 'c-1' });
    const job2 = await enqueueJob(ctx.db, 'reembed', { clientId: 'c-2' });

    const [claimA, claimB] = await Promise.all([
      claimNextJob(mysql.pool, { pauseWhenLiveMeetings: false }),
      claimNextJob(mysql.pool, { pauseWhenLiveMeetings: false }),
    ]);

    expect(claimA).not.toBeNull();
    expect(claimB).not.toBeNull();
    expect(claimA!.id).not.toBe(claimB!.id);
    expect(new Set([claimA!.id, claimB!.id])).toEqual(new Set([job1, job2]));

    // Third claim finds nothing left
    const claimC = await claimNextJob(mysql.pool, { pauseWhenLiveMeetings: false });
    expect(claimC).toBeNull();

    // Retry then permanent failure lifecycle
    const retryRes = await failJob(mysql.pool, claimA!, new Error('temporary GPU timeout'), 10);
    expect(retryRes).toBe('retried');

    const failFinal = await failJob(
      mysql.pool,
      { ...claimB!, attempts: claimB!.maxAttempts },
      new Error('fatal error'),
    );
    expect(failFinal).toBe('failed');
  });

  it('pauses background jobs while a live meeting is active', async () => {
    const reg = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'throttle@oficina.local', name: 'Throttle User', password: 'StrongPassword1!' },
    });
    const token = (reg.json() as { token: string }).token;

    const cRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/clients',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'LiveThrottleClient' },
    });
    const clientId = (cRes.json() as { client: { id: string } }).client.id;

    // Create a LIVE meeting
    const mRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/meetings`,
      headers: { authorization: `Bearer ${token}` },
      payload: { title: 'Active Call' },
    });
    const meetingId = (mRes.json() as { meeting: { id: string } }).meeting.id;

    await enqueueJob(ctx.db, 'reembed', { clientId });

    // Throttled worker MUST skip job while meeting is live
    const pausedClaim = await claimNextJob(mysql.pool, { pauseWhenLiveMeetings: true });
    expect(pausedClaim).toBeNull();

    // Once meeting ends (no longer live), worker claims the job
    await ctx.app.inject({
      method: 'POST',
      url: `/api/meetings/${meetingId}/end`,
      headers: { authorization: `Bearer ${token}` },
    });

    const resumedClaim = await claimNextJob(mysql.pool, { pauseWhenLiveMeetings: true });
    expect(resumedClaim).not.toBeNull();
  });
});
