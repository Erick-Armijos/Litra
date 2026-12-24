import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildLitraApp, type LitraAppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { startEphemeralMysql, type EphemeralMysql } from './helpers/mysql-test-server.js';

describe('Glossary, Document Ingestion & Hybrid RAG (real MySQL 8.0)', () => {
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

  it('ingests documents into MySQL knowledge_chunks and ranks matches via FULLTEXT + cosine RRF', async () => {
    const reg = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'rag@oficina.local', name: 'RAG Engineer', password: 'StrongPassword1!' },
    });
    const token = (reg.json() as { token: string }).token;

    const cRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/clients',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'FinTech Corp' },
    });
    const clientId = (cRes.json() as { client: { id: string } }).client.id;

    // Create & verify glossary term
    const gRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/glossary`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        sourceTerm: 'billing export',
        targetTerm: 'exportación de facturación',
        contextNote: 'Monthly CSV accounting report',
        verified: false,
      },
    });
    expect(gRes.statusCode).toBe(201);
    const termId = (gRes.json() as { term: { id: string; verified: boolean } }).term.id;

    const verifyRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/clients/${clientId}/glossary/${termId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { verified: true },
    });
    expect(verifyRes.statusCode).toBe(200);
    expect((verifyRes.json() as { term: { verified: boolean } }).term.verified).toBe(true);

    // Upload two distinct client documents
    const doc1 = await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/documents`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        title: 'billing-spec.md',
        mimeType: 'text/markdown',
        content:
          'The billing export module generates monthly reconciliation invoices using Stripe webhooks and stores audit snapshots in MySQL. QA sign-off is required before production rollout.',
      },
    });
    expect(doc1.statusCode).toBe(201);

    const doc2 = await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/documents`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        title: 'mobile-theme.md',
        mimeType: 'text/markdown',
        content:
          'The mobile navigation header uses a slate dark palette, rounded avatar icons, and compact spacing rules for tablet breakpoints.',
      },
    });
    expect(doc2.statusCode).toBe(201);

    // Process both ingest_doc jobs via the real worker
    const j1 = await ctx.worker.runOnce();
    const j2 = await ctx.worker.runOnce();
    expect(j1?.type).toBe('ingest_doc');
    expect(j2?.type).toBe('ingest_doc');

    // Confirm document statuses updated to 'indexed'
    const docsList = await ctx.app.inject({
      method: 'GET',
      url: `/api/clients/${clientId}/documents`,
      headers: { authorization: `Bearer ${token}` },
    });
    const docs = (docsList.json() as { documents: Array<{ title: string; status: string }> }).documents;
    expect(docs.every((d) => d.status === 'indexed')).toBe(true);

    // Hybrid search should rank billing-spec highest
    const searchBilling = await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/search`,
      headers: { authorization: `Bearer ${token}` },
      payload: { query: 'billing export QA production rollout', topK: 5 },
    });
    expect(searchBilling.statusCode).toBe(200);
    const hits = (searchBilling.json() as { hits: Array<{ content: string; score: number }> }).hits;
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]!.content).toContain('billing export');
    expect(hits[0]!.score).toBeGreaterThan(0);

    // Short acronym search ("QA") should still match via LIKE fallback
    const searchAcronym = await ctx.app.inject({
      method: 'POST',
      url: `/api/clients/${clientId}/search`,
      headers: { authorization: `Bearer ${token}` },
      payload: { query: 'QA', topK: 3 },
    });
    expect(searchAcronym.statusCode).toBe(200);
    expect((searchAcronym.json() as { hits: Array<{ content: string }> }).hits[0]?.content).toContain('QA');
  });
});
