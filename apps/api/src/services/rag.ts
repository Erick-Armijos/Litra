import crypto from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { Pool } from 'mysql2/promise';
import {
  bufferToVector,
  cosineSimilarity,
  reciprocalRankFusion,
  vectorToBuffer,
  type SearchSourceType,
} from '@litra/shared';
import type { AIProvider } from '../ai/types.js';
import type { LitraDb } from '../db/client.js';
import { knowledgeChunks } from '../db/schema.js';

export interface CachedChunk {
  id: string;
  clientId: string;
  sourceType: SearchSourceType;
  sourceId: string;
  content: string;
  vector: Float32Array | null;
}

export interface SearchHit {
  id: string;
  sourceType: SearchSourceType;
  sourceId: string;
  content: string;
  score: number;
}

export function chunkText(text: string, maxChars = 600, overlap = 100): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < normalized.length) {
    let end = Math.min(normalized.length, cursor + maxChars);
    if (end < normalized.length) {
      const breakIdx = Math.max(
        normalized.lastIndexOf('\n\n', end),
        normalized.lastIndexOf('. ', end),
        normalized.lastIndexOf(' ', end),
      );
      if (breakIdx > cursor + Math.floor(maxChars * 0.4)) {
        end = breakIdx + 1;
      }
    }
    const piece = normalized.slice(cursor, end).trim();
    if (piece.length > 0) {
      chunks.push(piece);
    }
    if (end >= normalized.length) break;
    cursor = Math.max(cursor + 1, end - overlap);
  }
  return chunks;
}

export function extractDocumentText(buffer: Buffer, mimeType: string, filename: string): string {
  const lower = filename.toLowerCase();
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) {
    // Lightweight text extraction for uncompressed PDF text streams (TJ/Tj operators)
    const raw = buffer.toString('latin1');
    const strings: string[] = [];
    const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
    let match: RegExpExecArray | null;
    while ((match = tjRegex.exec(raw)) !== null) {
      const text = (match[1] ?? '').replace(/\\([()\\])/g, '$1').trim();
      if (text) strings.push(text);
    }
    if (strings.length > 0) {
      return strings.join(' ');
    }
    // Fallback: extract printable ASCII runs
    const runs = raw.match(/[A-Za-z0-9 ,.:;!?()\-_/\n]{8,}/g) ?? [];
    return runs
      .filter((r) => !/(endobj|stream|endstream|Type\/|Font|MediaBox)/.test(r))
      .join(' ')
      .trim();
  }
  return buffer.toString('utf8').trim();
}

export class ClientVectorCache {
  private readonly cache = new Map<string, CachedChunk[]>();

  invalidate(clientId: string): void {
    this.cache.delete(clientId);
  }

  clear(): void {
    this.cache.clear();
  }

  async getOrLoad(db: LitraDb, clientId: string): Promise<CachedChunk[]> {
    const cached = this.cache.get(clientId);
    if (cached) return cached;

    const rows = await db
      .select({
        id: knowledgeChunks.id,
        clientId: knowledgeChunks.clientId,
        sourceType: knowledgeChunks.sourceType,
        sourceId: knowledgeChunks.sourceId,
        content: knowledgeChunks.content,
        embeddingBlob: knowledgeChunks.embeddingBlob,
      })
      .from(knowledgeChunks)
      .where(eq(knowledgeChunks.clientId, clientId));

    const loaded: CachedChunk[] = rows.map((row) => ({
      id: row.id,
      clientId: row.clientId,
      sourceType: row.sourceType,
      sourceId: row.sourceId,
      content: row.content,
      vector:
        row.embeddingBlob && row.embeddingBlob.byteLength >= 4
          ? bufferToVector(new Uint8Array(row.embeddingBlob))
          : null,
    }));

    this.cache.set(clientId, loaded);
    return loaded;
  }
}

export async function indexChunks(
  db: LitraDb,
  ai: AIProvider,
  cache: ClientVectorCache,
  params: {
    clientId: string;
    sourceType: SearchSourceType;
    sourceId: string;
    texts: string[];
    replaceExisting?: boolean;
  },
): Promise<number> {
  const cleanTexts = params.texts.map((t) => t.trim()).filter((t) => t.length > 0);
  if (params.replaceExisting) {
    await db
      .delete(knowledgeChunks)
      .where(
        and(
          eq(knowledgeChunks.clientId, params.clientId),
          eq(knowledgeChunks.sourceType, params.sourceType),
          eq(knowledgeChunks.sourceId, params.sourceId),
        ),
      );
  }
  if (cleanTexts.length === 0) {
    cache.invalidate(params.clientId);
    return 0;
  }

  const embeddings = await ai.embed(cleanTexts);
  const now = new Date();
  const values = cleanTexts.map((content, idx) => {
    const vec = embeddings[idx] ?? null;
    const buf = vec ? Buffer.from(vectorToBuffer(vec)) : null;
    return {
      id: crypto.randomUUID(),
      clientId: params.clientId,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      content,
      embeddingBlob: buf,
      embeddingDim: vec ? vec.length : null,
      createdAt: now,
    };
  });

  await db.insert(knowledgeChunks).values(values);
  cache.invalidate(params.clientId);
  return values.length;
}

export async function deleteSourceChunks(
  db: LitraDb,
  cache: ClientVectorCache,
  clientId: string,
  sourceType: SearchSourceType,
  sourceId: string,
): Promise<void> {
  await db
    .delete(knowledgeChunks)
    .where(
      and(
        eq(knowledgeChunks.clientId, clientId),
        eq(knowledgeChunks.sourceType, sourceType),
        eq(knowledgeChunks.sourceId, sourceId),
      ),
    );
  cache.invalidate(clientId);
}

export async function hybridSearch(
  db: LitraDb,
  pool: Pool,
  ai: AIProvider,
  cache: ClientVectorCache,
  params: {
    clientId: string;
    query: string;
    topK?: number;
    sourceTypes?: SearchSourceType[];
  },
): Promise<SearchHit[]> {
  const topK = params.topK ?? 6;
  const trimmedQuery = params.query.trim();
  if (!trimmedQuery) return [];

  const filterTypes = params.sourceTypes?.length ? new Set(params.sourceTypes) : null;

  // 1. Lexical ranking via MySQL FULLTEXT (+ LIKE fallback for short acronyms)
  const lexicalLimit = Math.max(topK * 3, 20);
  const typeClause =
    filterTypes && filterTypes.size > 0
      ? ` AND source_type IN (${Array.from(filterTypes)
          .map(() => '?')
          .join(', ')})`
      : '';
  const typeParams = filterTypes ? Array.from(filterTypes) : [];

  const [ftRows] = await pool.query(
    `SELECT id, source_type AS sourceType, source_id AS sourceId, content,
            MATCH(content) AGAINST (? IN NATURAL LANGUAGE MODE) AS ft_score
     FROM knowledge_chunks
     WHERE client_id = ?${typeClause}
       AND MATCH(content) AGAINST (? IN NATURAL LANGUAGE MODE)
     ORDER BY ft_score DESC
     LIMIT ?`,
    [trimmedQuery, params.clientId, ...typeParams, trimmedQuery, lexicalLimit],
  );

  const lexicalList: Array<{ id: string; item: Omit<SearchHit, 'score'> }> = (
    ftRows as Array<{
      id: string;
      sourceType: SearchSourceType;
      sourceId: string;
      content: string;
    }>
  ).map((r) => ({
    id: r.id,
    item: {
      id: r.id,
      sourceType: r.sourceType,
      sourceId: r.sourceId,
      content: r.content,
    },
  }));

  if (lexicalList.length < 3) {
    const tokens = trimmedQuery
      .split(/\s+/)
      .map((t) => t.replace(/[%_\\]/g, '').trim())
      .filter((t) => t.length >= 2)
      .slice(0, 4);
    if (tokens.length > 0) {
      const seenIds = new Set(lexicalList.map((x) => x.id));
      const likeOr = tokens.map(() => 'content LIKE ?').join(' OR ');
      const likeParams = tokens.map((t) => `%${t}%`);
      const [likeRows] = await pool.query(
        `SELECT id, source_type AS sourceType, source_id AS sourceId, content
         FROM knowledge_chunks
         WHERE client_id = ?${typeClause}
           AND (${likeOr})
         LIMIT ?`,
        [params.clientId, ...typeParams, ...likeParams, lexicalLimit],
      );
      for (const r of likeRows as Array<{
        id: string;
        sourceType: SearchSourceType;
        sourceId: string;
        content: string;
      }>) {
        if (seenIds.has(r.id)) continue;
        seenIds.add(r.id);
        lexicalList.push({
          id: r.id,
          item: {
            id: r.id,
            sourceType: r.sourceType,
            sourceId: r.sourceId,
            content: r.content,
          },
        });
      }
    }
  }

  // 2. Semantic ranking via exact cosine scan over cached Float32Array chunks
  const [queryVec] = await ai.embed([trimmedQuery]);
  const cached = await cache.getOrLoad(db, params.clientId);
  const semanticScored: Array<{ id: string; sim: number; item: Omit<SearchHit, 'score'> }> = [];
  if (queryVec) {
    for (const chunk of cached) {
      if (filterTypes && !filterTypes.has(chunk.sourceType)) continue;
      if (!chunk.vector) continue;
      const sim = cosineSimilarity(queryVec, chunk.vector);
      if (sim > 0.05) {
        semanticScored.push({
          id: chunk.id,
          sim,
          item: {
            id: chunk.id,
            sourceType: chunk.sourceType,
            sourceId: chunk.sourceId,
            content: chunk.content,
          },
        });
      }
    }
    semanticScored.sort((a, b) => b.sim - a.sim);
  }
  const semanticList = semanticScored.slice(0, lexicalLimit).map((x) => ({
    id: x.id,
    item: x.item,
  }));

  // 3. Reciprocal Rank Fusion
  const fused = reciprocalRankFusion([lexicalList, semanticList]);
  return fused.slice(0, topK).map((f) => ({
    ...f.item,
    score: Number(f.score.toFixed(6)),
  }));
}

export async function reembedClientChunks(
  db: LitraDb,
  ai: AIProvider,
  cache: ClientVectorCache,
  clientId: string,
): Promise<number> {
  const rows = await db
    .select({
      id: knowledgeChunks.id,
      content: knowledgeChunks.content,
    })
    .from(knowledgeChunks)
    .where(eq(knowledgeChunks.clientId, clientId));

  if (rows.length === 0) return 0;

  const embeddings = await ai.embed(rows.map((r) => r.content));
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const vec = embeddings[i];
    if (!row || !vec) continue;
    await db
      .update(knowledgeChunks)
      .set({
        embeddingBlob: Buffer.from(vectorToBuffer(vec)),
        embeddingDim: vec.length,
      })
      .where(and(eq(knowledgeChunks.id, row.id), inArray(knowledgeChunks.clientId, [clientId])));
  }
  cache.invalidate(clientId);
  return rows.length;
}
