import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import { createAIProvider, type AIProvider } from './ai/index.js';
import { cleanupExpiredSessions } from './auth/session.js';
import type { AppConfig } from './config.js';
import { createDb, createDbPool, runMigrations, type LitraDb } from './db/client.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerClientRoutes } from './routes/clients.js';
import { registerDocumentRoutes } from './routes/documents.js';
import { registerGlossaryRoutes } from './routes/glossary.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerMeetingRoutes } from './routes/meetings.js';
import { registerQaMemoryRoutes } from './routes/qa-memory.js';
import { AudioStore, DocumentStore } from './services/audio-store.js';
import { ClientVectorCache } from './services/rag.js';
import { JobWorker } from './services/worker.js';
import { registerMeetingWs } from './ws/meeting-ws.js';

export interface LitraAppContext {
  app: FastifyInstance;
  pool: Pool;
  db: LitraDb;
  ai: AIProvider;
  cache: ClientVectorCache;
  audioStore: AudioStore;
  docStore: DocumentStore;
  worker: JobWorker;
  close(): Promise<void>;
}

export async function buildLitraApp(
  cfg: AppConfig,
  overrides?: { ai?: AIProvider; pool?: Pool; skipMigrations?: boolean },
): Promise<LitraAppContext> {
  const pool = overrides?.pool ?? createDbPool(cfg.databaseUrl);
  const ownsPool = !overrides?.pool;

  if (!overrides?.skipMigrations) {
    await runMigrations(pool);
  }

  const db = createDb(pool);
  const ai = overrides?.ai ?? createAIProvider(cfg);
  const cache = new ClientVectorCache();
  const audioStore = new AudioStore(cfg.dataDir);
  const docStore = new DocumentStore(cfg.dataDir);

  const app = Fastify({
    logger: cfg.logLevel === 'silent' ? false : { level: cfg.logLevel },
    bodyLimit: 25 * 1024 * 1024,
  });

  await app.register(cors, {
    origin: cfg.corsOrigin === '*' ? true : cfg.corsOrigin.split(',').map((s) => s.trim()),
    credentials: true,
  });
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } });
  await app.register(websocket, { options: { maxPayload: 1024 * 1024 } });

  registerHealthRoutes(app, pool, ai);
  registerAuthRoutes(app, db, cfg);
  registerClientRoutes(app, db);
  registerGlossaryRoutes(app, db);
  registerDocumentRoutes(app, db, docStore, cache);
  registerMeetingRoutes(app, db, pool, ai, cache, audioStore);
  registerQaMemoryRoutes(app, db, ai, cache);
  registerMeetingWs(app, { db, pool, ai, cache, audioStore });

  const worker = new JobWorker({
    db,
    pool,
    ai,
    cache,
    audioStore,
    docStore,
    pauseWhenLiveMeetings: cfg.workerPauseOnLive,
    pollMs: cfg.workerPollMs,
  });

  if (cfg.workerEnabled) {
    worker.start();
  }

  const cleanupTimer = setInterval(() => {
    void cleanupExpiredSessions(db).catch(() => undefined);
  }, 60 * 60 * 1000);
  cleanupTimer.unref?.();

  return {
    app,
    pool,
    db,
    ai,
    cache,
    audioStore,
    docStore,
    worker,
    async close() {
      clearInterval(cleanupTimer);
      worker.stop();
      await app.close();
      if (ownsPool) {
        await pool.end();
      }
    },
  };
}
