import crypto from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import type { Pool } from 'mysql2/promise';
import type { AIProvider } from '../ai/types.js';
import type { LitraDb } from '../db/client.js';
import {
  clientDocuments,
  clients,
  glossaryTerms,
  meetings,
  meetingSegments,
} from '../db/schema.js';
import type { AudioStore, DocumentStore } from './audio-store.js';
import { claimNextJob, completeJob, failJob, type ClaimedJob } from './jobs.js';
import {
  chunkText,
  ClientVectorCache,
  extractDocumentText,
  indexChunks,
  reembedClientChunks,
} from './rag.js';

export interface WorkerDeps {
  db: LitraDb;
  pool: Pool;
  ai: AIProvider;
  cache: ClientVectorCache;
  audioStore: AudioStore;
  docStore: DocumentStore;
  pauseWhenLiveMeetings?: boolean;
  pollMs?: number;
  retryBaseDelayMs?: number;
}

export async function processJob(deps: WorkerDeps, job: ClaimedJob): Promise<void> {
  if (job.type === 'ingest_doc') {
    const documentId = String(job.payload.documentId ?? '');
    if (!documentId) throw new Error('Missing documentId in ingest_doc payload');

    const docs = await deps.db
      .select()
      .from(clientDocuments)
      .where(eq(clientDocuments.id, documentId))
      .limit(1);
    const doc = docs[0];
    if (!doc) throw new Error(`Document not found: ${documentId}`);

    const buffer = await deps.docStore.readDocument(doc.filePath);
    const extracted = extractDocumentText(buffer, doc.mimeType, doc.title);
    const chunks = chunkText(extracted);

    await deps.db
      .update(clientDocuments)
      .set({
        extractedText: extracted,
        status: 'indexed',
      })
      .where(eq(clientDocuments.id, documentId));

    await indexChunks(deps.db, deps.ai, deps.cache, {
      clientId: doc.clientId,
      sourceType: 'document',
      sourceId: doc.id,
      texts: chunks,
      replaceExisting: true,
    });
    return;
  }

  if (job.type === 'post_meeting') {
    const meetingId = String(job.payload.meetingId ?? '');
    if (!meetingId) throw new Error('Missing meetingId in post_meeting payload');

    const meetingRows = await deps.db
      .select()
      .from(meetings)
      .where(eq(meetings.id, meetingId))
      .limit(1);
    const meeting = meetingRows[0];
    if (!meeting) throw new Error(`Meeting not found: ${meetingId}`);

    const clientRows = await deps.db
      .select()
      .from(clients)
      .where(eq(clients.id, meeting.clientId))
      .limit(1);
    const client = clientRows[0];
    const clientName = client?.name ?? 'Client';

    const audioPath = await deps.audioStore.finalizeToWav(meetingId);

    const segments = await deps.db
      .select()
      .from(meetingSegments)
      .where(eq(meetingSegments.meetingId, meetingId))
      .orderBy(asc(meetingSegments.startMs));

    const glossary = await deps.db
      .select({
        sourceTerm: glossaryTerms.sourceTerm,
        targetTerm: glossaryTerms.targetTerm,
        contextNote: glossaryTerms.contextNote,
      })
      .from(glossaryTerms)
      .where(eq(glossaryTerms.clientId, meeting.clientId));

    const result = await deps.ai.diarizeAndSummarize({
      clientName,
      glossary,
      segments: segments.map((s) => ({
        id: s.id,
        channel: s.speakerLabel === 'local' ? 'local' : 'remote',
        speakerLabel: s.speakerLabel,
        startMs: s.startMs,
        endMs: s.endMs,
        originalText: s.originalText,
        translatedText: s.translatedText,
      })),
    });

    for (const d of result.diarizedSegments) {
      await deps.db
        .update(meetingSegments)
        .set({ speakerLabel: d.speakerLabel })
        .where(eq(meetingSegments.id, d.segmentId));
    }

    await deps.db
      .update(meetings)
      .set({
        audioPath: audioPath ?? meeting.audioPath,
        status: 'completed',
        summaryMd: result.summaryMd,
        decisionsJson: result.decisions,
        actionItemsJson: result.actionItems,
        endedAt: meeting.endedAt ?? new Date(),
      })
      .where(eq(meetings.id, meetingId));

    // Insert newly discovered candidate glossary terms (unverified until human review)
    for (const term of result.candidateGlossaryTerms) {
      await deps.pool.query(
        `INSERT IGNORE INTO glossary_terms
         (id, client_id, source_term, target_term, context_note, auto_extracted, verified, created_by, updated_at)
         VALUES (?, ?, ?, ?, ?, TRUE, FALSE, NULL, UTC_TIMESTAMP(3))`,
        [
          crypto.randomUUID(),
          meeting.clientId,
          term.sourceTerm.slice(0, 160),
          term.targetTerm.slice(0, 160),
          term.contextNote.slice(0, 500),
        ],
      );
    }

    const transcriptCombined = [
      result.summaryMd,
      ...segments.map((s) => `${s.originalText}${s.translatedText ? ` | ${s.translatedText}` : ''}`),
    ]
      .filter(Boolean)
      .join('\n');

    await indexChunks(deps.db, deps.ai, deps.cache, {
      clientId: meeting.clientId,
      sourceType: 'meeting',
      sourceId: meetingId,
      texts: chunkText(transcriptCombined),
      replaceExisting: true,
    });
    return;
  }

  if (job.type === 'reembed') {
    const clientId = String(job.payload.clientId ?? '');
    if (!clientId) throw new Error('Missing clientId in reembed payload');
    await reembedClientChunks(deps.db, deps.ai, deps.cache, clientId);
    return;
  }

  throw new Error(`Unsupported job type: ${String(job.type)}`);
}

export class JobWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private busy = false;

  constructor(private readonly deps: WorkerDeps) {}

  async runOnce(): Promise<ClaimedJob | null> {
    const job = await claimNextJob(this.deps.pool, {
      pauseWhenLiveMeetings: this.deps.pauseWhenLiveMeetings ?? true,
    });
    if (!job) return null;

    try {
      await processJob(this.deps, job);
      await completeJob(this.deps.pool, job.id);
    } catch (err) {
      await failJob(this.deps.pool, job, err, this.deps.retryBaseDelayMs ?? 2000);
      if (job.type === 'ingest_doc' && job.attempts >= job.maxAttempts) {
        const docId = String(job.payload.documentId ?? '');
        if (docId) {
          await this.deps.db
            .update(clientDocuments)
            .set({ status: 'failed' })
            .where(eq(clientDocuments.id, docId));
        }
      }
      if (job.type === 'post_meeting' && job.attempts >= job.maxAttempts) {
        const meetingId = String(job.payload.meetingId ?? '');
        if (meetingId) {
          await this.deps.db
            .update(meetings)
            .set({ status: 'failed' })
            .where(eq(meetings.id, meetingId));
        }
      }
    }
    return job;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const pollMs = this.deps.pollMs ?? 1000;
    const tick = async () => {
      if (!this.running || this.busy) return;
      this.busy = true;
      try {
        while (this.running) {
          const processed = await this.runOnce();
          if (!processed) break;
        }
      } finally {
        this.busy = false;
      }
    };
    this.timer = setInterval(() => {
      void tick();
    }, pollMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
