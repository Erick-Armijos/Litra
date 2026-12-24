import type { AppConfig } from '../config.js';
import { LocalAIProvider } from './local-provider.js';
import { MockAIProvider } from './mock-provider.js';
import type { AIProvider } from './types.js';

export function createAIProvider(cfg: AppConfig): AIProvider {
  if (cfg.aiProvider === 'local') {
    return new LocalAIProvider(cfg);
  }
  return new MockAIProvider();
}

export type { AIProvider, CandidateGlossaryTerm, GlossaryEntry, QaEntry, SegmentInput } from './types.js';
export { LocalAIProvider, wrapPcmAsWav } from './local-provider.js';
export { MockAIProvider } from './mock-provider.js';
