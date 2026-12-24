import crypto from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { LitraDb } from '../db/client.js';
import { processingJobs } from '../db/schema.js';

export type JobType = 'post_meeting' | 'ingest_doc' | 'reembed';

export interface ClaimedJob {
  id: string;
  type: JobType;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
}

export async function enqueueJob(
  db: LitraDb,
  type: JobType,
  payload: Record<string, unknown>,
  options?: { runAfter?: Date; maxAttempts?: number },
): Promise<string> {
  const id = crypto.randomUUID();
  const now = new Date();
  await db.insert(processingJobs).values({
    id,
    type,
    payloadJson: payload,
    status: 'pending',
    attempts: 0,
    maxAttempts: options?.maxAttempts ?? 3,
    runAfter: options?.runAfter ?? now,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export async function claimNextJob(
  pool: Pool,
  options?: { pauseWhenLiveMeetings?: boolean },
): Promise<ClaimedJob | null> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (options?.pauseWhenLiveMeetings) {
      const [liveRows] = await conn.query<RowDataPacket[]>(
        "SELECT 1 AS live_exists FROM meetings WHERE status = 'live' LIMIT 1",
      );
      if (liveRows.length > 0) {
        await conn.rollback();
        return null;
      }
    }

    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT id, type, payload_json, attempts, max_attempts
       FROM processing_jobs
       WHERE status = 'pending' AND run_after <= UTC_TIMESTAMP(3)
       ORDER BY run_after ASC, created_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
    );

    const row = rows[0];
    if (!row) {
      await conn.commit();
      return null;
    }

    const id = String(row.id);
    const attempts = Number(row.attempts) + 1;
    await conn.query(
      `UPDATE processing_jobs
       SET status = 'running', attempts = ?, updated_at = UTC_TIMESTAMP(3)
       WHERE id = ?`,
      [attempts, id],
    );
    await conn.commit();

    const rawPayload = row.payload_json;
    const payload =
      typeof rawPayload === 'string'
        ? (JSON.parse(rawPayload) as Record<string, unknown>)
        : ((rawPayload ?? {}) as Record<string, unknown>);

    return {
      id,
      type: row.type as JobType,
      payload,
      attempts,
      maxAttempts: Number(row.max_attempts),
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function completeJob(pool: Pool, jobId: string): Promise<void> {
  await pool.query(
    `UPDATE processing_jobs
     SET status = 'done', last_error = NULL, updated_at = UTC_TIMESTAMP(3)
     WHERE id = ?`,
    [jobId],
  );
}

export async function failJob(
  pool: Pool,
  job: ClaimedJob,
  error: unknown,
  retryBaseDelayMs = 2000,
): Promise<'retried' | 'failed'> {
  const message = error instanceof Error ? error.message : String(error);
  if (job.attempts < job.maxAttempts) {
    const delayMs = retryBaseDelayMs * Math.pow(2, Math.max(0, job.attempts - 1));
    await pool.query(
      `UPDATE processing_jobs
       SET status = 'pending',
           last_error = ?,
           run_after = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MICROSECOND),
           updated_at = UTC_TIMESTAMP(3)
       WHERE id = ?`,
      [message.slice(0, 2000), delayMs * 1000, job.id],
    );
    return 'retried';
  }
  await pool.query(
    `UPDATE processing_jobs
     SET status = 'failed', last_error = ?, updated_at = UTC_TIMESTAMP(3)
     WHERE id = ?`,
    [message.slice(0, 2000), job.id],
  );
  return 'failed';
}
