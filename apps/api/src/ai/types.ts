import type { ActionItem, SuggestionOption } from '@litra/shared';

export interface GlossaryEntry {
  sourceTerm: string;
  targetTerm: string;
  contextNote?: string | null;
}

export interface QaEntry {
  questionText: string;
  approvedAnswerEn: string;
  approvedAnswerEs: string;
}

export interface SegmentInput {
  id: string;
  channel: 'remote' | 'local';
  speakerLabel: string;
  startMs: number;
  endMs: number;
  originalText: string;
  translatedText?: string | null;
}

export interface CandidateGlossaryTerm {
  sourceTerm: string;
  targetTerm: string;
  contextNote: string;
}

export interface AIProvider {
  readonly name: 'mock' | 'local';
  transcribePcm(
    pcm: Buffer,
    opts: { sampleRate: number; language: string; channel: 'remote' | 'local'; hintText?: string },
  ): Promise<{ text: string; confidence: number }>;

  translateWithGlossary(
    text: string,
    opts: { sourceLang: string; targetLang: string; glossary: GlossaryEntry[] },
  ): Promise<{ translatedText: string; glossaryHits: string[] }>;

  detectQuestionAndSuggest(opts: {
    utterance: string;
    recentTranscript: string[];
    contextChunks: string[];
    qaMemory: QaEntry[];
    glossary: GlossaryEntry[];
    toneProfile?: string | null;
    force?: boolean;
  }): Promise<{ isQuestion: boolean; options: SuggestionOption[] }>;

  embed(texts: string[]): Promise<Float32Array[]>;

  diarizeAndSummarize(opts: {
    segments: SegmentInput[];
    glossary: GlossaryEntry[];
    clientName: string;
  }): Promise<{
    diarizedSegments: Array<{ segmentId: string; speakerLabel: string }>;
    summaryMd: string;
    decisions: string[];
    actionItems: ActionItem[];
    candidateGlossaryTerms: CandidateGlossaryTerm[];
  }>;
}
