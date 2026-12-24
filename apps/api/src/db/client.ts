import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql, { type Pool } from 'mysql2/promise';
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from './schema.js';

export type LitraDb = MySql2Database<typeof schema>;

export function createDbPool(databaseUrl: string): Pool {
  return mysql.createPool({
    uri: databaseUrl,
    waitForConnections: true,
    connectionLimit: 15,
    timezone: 'Z',
    multipleStatements: false,
    charset: 'utf8mb4',
  });
}

export function createDb(pool: Pool): LitraDb {
  return drizzle(pool, { schema, mode: 'default' });
}

function splitSqlStatements(sql: string): string[] {
  return sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('--'));
}

export async function runMigrations(pool: Pool, migrationsDir?: string): Promise<string[]> {
  const defaultDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
  const dir = migrationsDir ?? defaultDir;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS _litra_migrations (
      name VARCHAR(255) NOT NULL,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);

  const [appliedRows] = await pool.query('SELECT name FROM _litra_migrations');
  const appliedSet = new Set(
    (appliedRows as Array<{ name: string }>).map((row) => row.name),
  );

  const files = (await fs.readdir(dir))
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const newlyApplied: string[] = [];
  for (const file of files) {
    if (appliedSet.has(file)) continue;
    const raw = await fs.readFile(path.join(dir, file), 'utf8');
    const statements = splitSqlStatements(raw);
    const conn = await pool.getConnection();
    try {
      for (const stmt of statements) {
        await conn.query(stmt);
      }
      await conn.query('INSERT INTO _litra_migrations (name) VALUES (?)', [file]);
      newlyApplied.push(file);
    } finally {
      conn.release();
    }
  }
  return newlyApplied;
}
