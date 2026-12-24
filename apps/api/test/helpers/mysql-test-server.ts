import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import mysql, { type Pool } from 'mysql2/promise';
import { createDbPool, runMigrations } from '../../src/db/client.js';

function findMysqldBinary(): string {
  const candidates = [
    process.env.MYSQLD_BIN,
    'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqld.exe',
    'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysqld.exe',
    'mysqld',
  ].filter((c): c is string => Boolean(c));

  for (const c of candidates) {
    if (c === 'mysqld' || existsSync(c)) {
      return c;
    }
  }
  throw new Error('mysqld binary not found. Set MYSQLD_BIN environment variable.');
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Could not resolve free port'));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function runInitialize(mysqld: string, dataDir: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(mysqld, ['--initialize-insecure', `--datadir=${dataDir}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    proc.on('error', reject);
    proc.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`mysqld --initialize-insecure exited ${code}: ${stderr}`));
    });
  });
}

async function waitForMysql(port: number, timeoutMs = 25000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const conn = await mysql.createConnection({
        host: '127.0.0.1',
        port,
        user: 'root',
        password: '',
        connectTimeout: 2000,
      });
      await conn.query('SELECT 1');
      await conn.end();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error(`Ephemeral mysqld did not become ready on port ${port} within ${timeoutMs}ms`);
}

export interface EphemeralMysql {
  port: number;
  databaseUrl: string;
  dataDir: string;
  pool: Pool;
  stop(): Promise<void>;
}

export async function startEphemeralMysql(): Promise<EphemeralMysql> {
  const mysqld = findMysqldBinary();
  const port = await getFreePort();
  const rootTmp = await fs.mkdtemp(path.join(os.tmpdir(), 'litra-mysql-'));
  const mysqlDataDir = path.join(rootTmp, 'mysql');
  const appDataDir = path.join(rootTmp, 'data');
  await fs.mkdir(mysqlDataDir, { recursive: true });
  await fs.mkdir(appDataDir, { recursive: true });

  await runInitialize(mysqld, mysqlDataDir);

  const proc: ChildProcess = spawn(
    mysqld,
    [
      `--datadir=${mysqlDataDir}`,
      `--port=${port}`,
      '--bind-address=127.0.0.1',
      '--mysqlx=0',
      '--skip-log-bin',
      '--innodb-flush-log-at-trx-commit=0',
      '--max-connections=64',
      '--character-set-server=utf8mb4',
      '--collation-server=utf8mb4_0900_ai_ci',
      '--innodb-ft-min-token-size=3',
      '--console',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  let startupErr = '';
  proc.stderr?.on('data', (chunk: Buffer) => {
    startupErr += chunk.toString('utf8');
  });

  try {
    await waitForMysql(port);
  } catch (err) {
    proc.kill();
    await fs.rm(rootTmp, { recursive: true, force: true }).catch(() => undefined);
    throw new Error(`${String(err)}\n${startupErr.slice(-1500)}`);
  }

  const adminConn = await mysql.createConnection({
    host: '127.0.0.1',
    port,
    user: 'root',
    password: '',
  });
  await adminConn.query(
    'CREATE DATABASE IF NOT EXISTS litra_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci',
  );
  await adminConn.end();

  const databaseUrl = `mysql://root@127.0.0.1:${port}/litra_test`;
  const pool = createDbPool(databaseUrl);
  await runMigrations(pool);

  return {
    port,
    databaseUrl,
    dataDir: appDataDir,
    pool,
    async stop() {
      try {
        await pool.query('SHUTDOWN');
      } catch {
        // Shutdown closes connection abruptly on some versions
      }
      await pool.end().catch(() => undefined);
      await new Promise<void>((resolve) => {
        if (proc.exitCode !== null) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          proc.kill('SIGKILL');
          resolve();
        }, 5000);
        proc.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      await fs.rm(rootTmp, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}
