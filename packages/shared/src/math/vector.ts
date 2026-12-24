export function normalizeVector(values: ArrayLike<number>): Float32Array {
  const out = new Float32Array(values.length);
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) {
    return out;
  }
  for (let i = 0; i < values.length; i++) {
    out[i] = (values[i] ?? 0) / norm;
  }
  return out;
}

export function vectorToBuffer(vec: Float32Array): Uint8Array {
  const bytes = new Uint8Array(vec.length * 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < vec.length; i++) {
    view.setFloat32(i * 4, vec[i] ?? 0, true);
  }
  return bytes;
}

export function bufferToVector(buf: Uint8Array): Float32Array {
  if (buf.byteLength % 4 !== 0) {
    throw new Error(`Invalid float32 buffer length: ${buf.byteLength}`);
  }
  const count = buf.byteLength / 4;
  const out = new Float32Array(count);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  for (let i = 0; i < count; i++) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return out;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export interface RankedItem<T> {
  id: string;
  item: T;
}

export interface FusedItem<T> {
  id: string;
  score: number;
  item: T;
}

export function reciprocalRankFusion<T>(
  rankings: Array<Array<RankedItem<T>>>,
  k = 60,
): Array<FusedItem<T>> {
  const scores = new Map<string, FusedItem<T>>();
  for (const ranking of rankings) {
    for (let rank = 0; rank < ranking.length; rank++) {
      const entry = ranking[rank];
      if (!entry) continue;
      const contrib = 1 / (k + rank + 1);
      const existing = scores.get(entry.id);
      if (existing) {
        existing.score += contrib;
      } else {
        scores.set(entry.id, {
          id: entry.id,
          score: contrib,
          item: entry.item,
        });
      }
    }
  }
  return Array.from(scores.values()).sort((a, b) => b.score - a.score);
}
