import type { FastifyInstance } from 'fastify';
import type { Pool } from 'mysql2/promise';
import type { AIProvider } from '../ai/types.js';

export function registerHealthRoutes(app: FastifyInstance, pool: Pool, ai: AIProvider): void {
  app.get('/api/health', async () => {
    await pool.query('SELECT 1');
    return {
      status: 'ok',
      db: 'mysql',
      aiProvider: ai.name,
      ts: new Date().toISOString(),
    };
  });
}
