import { describe, expect, it } from 'vitest';
import {
  bufferToVector,
  cosineSimilarity,
  normalizeVector,
  reciprocalRankFusion,
  vectorToBuffer,
} from '../src/index.js';

describe('Vector math & RRF fusion', () => {
  it('normalizes vectors to unit length and round-trips Float32 binary buffers', () => {
    const v = normalizeVector([3, 4, 0]);
    expect(v[0]).toBeCloseTo(0.6, 5);
    expect(v[1]).toBeCloseTo(0.8, 5);
    expect(v[2]).toBeCloseTo(0, 5);

    const bytes = vectorToBuffer(v);
    expect(bytes.byteLength).toBe(12);
    const decoded = bufferToVector(bytes);
    expect(decoded[0]).toBeCloseTo(0.6, 5);
    expect(decoded[1]).toBeCloseTo(0.8, 5);
    expect(cosineSimilarity(v, decoded)).toBeCloseTo(1, 5);
  });

  it('handles zero vectors and orthogonal vectors safely', () => {
    const zero = normalizeVector([0, 0, 0]);
    expect(cosineSimilarity(zero, new Float32Array([1, 0, 0]))).toBe(0);
    expect(cosineSimilarity(new Float32Array([1, 0]), new Float32Array([0, 1]))).toBeCloseTo(0, 6);
    expect(() => bufferToVector(new Uint8Array([1, 2, 3]))).toThrow(/float32/);
  });

  it('fuses lexical and semantic rankings with RRF', () => {
    const lexical = [
      { id: 'a', item: 'doc-a' },
      { id: 'b', item: 'doc-b' },
      { id: 'c', item: 'doc-c' },
    ];
    const semantic = [
      { id: 'b', item: 'doc-b' },
      { id: 'd', item: 'doc-d' },
      { id: 'a', item: 'doc-a' },
    ];
    const fused = reciprocalRankFusion([lexical, semantic]);
    expect(fused.map((x) => x.id).slice(0, 2)).toEqual(['b', 'a']);
    expect(fused[0]!.score).toBeGreaterThan(fused[2]!.score);
  });
});
