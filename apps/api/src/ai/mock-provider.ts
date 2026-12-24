import { normalizeVector, type ActionItem, type SuggestionOption } from '@litra/shared';
import type { AIProvider, CandidateGlossaryTerm, GlossaryEntry, QaEntry, SegmentInput } from './types.js';

const EMBED_DIM = 128;

const PHRASE_TRANSLATIONS: Array<[RegExp, string]> = [
  [/\bcan we deploy\b/gi, 'podemos desplegar'],
  [/\bbefore friday\b/gi, 'antes del viernes'],
  [/\bnext week\b/gi, 'la próxima semana'],
  [/\bstaging environment\b/gi, 'entorno de staging'],
  [/\bproduction rollout\b/gi, 'despliegue a producción'],
  [/\bwe need to confirm\b/gi, 'necesitamos confirmar'],
  [/\bwe agreed to\b/gi, 'acordamos'],
  [/\bthe deadline is\b/gi, 'la fecha límite es'],
  [/\bwhat is the status of\b/gi, 'cuál es el estado de'],
  [/\bhow does\b/gi, 'cómo funciona'],
  [/\bplease\b/gi, 'por favor'],
  [/\bthank you\b/gi, 'gracias'],
  [/\bhello\b/gi, 'hola'],
];

const FALLBACK_UTTERANCES = [
  'Can we deploy the billing export module before Friday?',
  'We need to confirm the staging environment schedule with QA.',
  'What is the status of the invoice reconciliation migration?',
  'We agreed to review the API contract during our next sync.',
];

function hashTokenToBucket(token: string): { idx: number; sign: number } {
  let h = 2166136261;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const unsigned = h >>> 0;
  return {
    idx: unsigned % EMBED_DIM,
    sign: (unsigned & 1) === 0 ? 1 : -1,
  };
}

function deterministicEmbed(text: string): Float32Array {
  const vec = new Float32Array(EMBED_DIM);
  const cleaned = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ');
  const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 2);

  for (const token of tokens) {
    const { idx, sign } = hashTokenToBucket(token);
    vec[idx] = (vec[idx] ?? 0) + sign * 2.0;

    // Add character trigrams for light morphological/cross-lingual similarity
    for (let i = 0; i <= token.length - 3; i++) {
      const tri = token.slice(i, i + 3);
      const tb = hashTokenToBucket(`tri:${tri}`);
      vec[tb.idx] = (vec[tb.idx] ?? 0) + tb.sign * 0.5;
    }
  }
  return normalizeVector(vec);
}

function isQuestionText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.includes('?')) return true;
  return /^(can|could|would|should|do|does|did|is|are|will|what|when|where|why|how|who|podemos|pueden|cuando|cuál|cual|cómo|como|qué|que)\b/i.test(
    trimmed,
  );
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class MockAIProvider implements AIProvider {
  readonly name = 'mock' as const;
  private utteranceCounter = 0;

  async transcribePcm(
    pcm: Buffer,
    opts: { sampleRate: number; language: string; channel: 'remote' | 'local'; hintText?: string },
  ): Promise<{ text: string; confidence: number }> {
    if (opts.hintText && opts.hintText.trim().length > 0) {
      return { text: opts.hintText.trim(), confidence: 0.96 };
    }
    // Check for subtle embedded silence-only PCM
    if (pcm.byteLength < 64) {
      return { text: '', confidence: 0 };
    }
    const idx = this.utteranceCounter % FALLBACK_UTTERANCES.length;
    this.utteranceCounter += 1;
    const text =
      opts.channel === 'local'
        ? 'We can validate the changes in staging today and confirm the release date.'
        : (FALLBACK_UTTERANCES[idx] ?? FALLBACK_UTTERANCES[0]!);
    return { text, confidence: 0.92 };
  }

  async translateWithGlossary(
    text: string,
    opts: { sourceLang: string; targetLang: string; glossary: GlossaryEntry[] },
  ): Promise<{ translatedText: string; glossaryHits: string[] }> {
    let translated = text;
    const glossaryHits: string[] = [];

    // Apply glossary terms longest-first so multi-word phrases take precedence
    const sorted = [...opts.glossary].sort((a, b) => b.sourceTerm.length - a.sourceTerm.length);
    for (const entry of sorted) {
      const re = new RegExp(`\\b${escapeRegExp(entry.sourceTerm)}\\b`, 'gi');
      if (re.test(translated)) {
        glossaryHits.push(entry.sourceTerm);
        translated = translated.replace(re, entry.targetTerm);
      }
    }

    if (opts.sourceLang !== opts.targetLang && opts.targetLang.startsWith('es')) {
      for (const [pattern, replacement] of PHRASE_TRANSLATIONS) {
        translated = translated.replace(pattern, replacement);
      }
      if (translated === text) {
        translated = `[ES] ${translated}`;
      }
    }

    return { translatedText: translated, glossaryHits };
  }

  async detectQuestionAndSuggest(opts: {
    utterance: string;
    recentTranscript: string[];
    contextChunks: string[];
    qaMemory: QaEntry[];
    glossary: GlossaryEntry[];
    toneProfile?: string | null;
    force?: boolean;
  }): Promise<{ isQuestion: boolean; options: SuggestionOption[] }> {
    const isQuestion = isQuestionText(opts.utterance);
    if (!isQuestion && !opts.force) {
      return { isQuestion: false, options: [] };
    }

    const options: SuggestionOption[] = [];
    const topQa = opts.qaMemory[0];
    if (topQa) {
      options.push({
        en: topQa.approvedAnswerEn,
        es: topQa.approvedAnswerEs,
        tone: 'verified-memory',
      });
    }

    const snippet = opts.contextChunks[0]?.slice(0, 140).trim();
    if (snippet) {
      options.push({
        en: `Based on our project notes (${snippet}), we can confirm the next step after reviewing the current status with the team.`,
        es: `Según nuestras notas del proyecto (${snippet}), podemos confirmar el siguiente paso tras revisar el estado actual con el equipo.`,
        tone: 'grounded',
      });
    } else {
      options.push({
        en: 'We can validate this in staging first and confirm the production rollout after QA sign-off.',
        es: 'Podemos validarlo primero en staging y confirmar el despliegue a producción tras la aprobación de QA.',
        tone: 'pragmatic',
      });
    }

    if (options.length < 3) {
      options.push({
        en: 'Let me double-check the exact ticket details and send you a firm update right after this call.',
        es: 'Déjame verificar los detalles exactos del ticket y te envío una actualización firme justo al terminar la llamada.',
        tone: 'cautious',
      });
    }

    return { isQuestion: isQuestion || Boolean(opts.force), options: options.slice(0, 3) };
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((t) => deterministicEmbed(t));
  }

  async diarizeAndSummarize(opts: {
    segments: SegmentInput[];
    glossary: GlossaryEntry[];
    clientName: string;
  }): Promise<{
    diarizedSegments: Array<{ segmentId: string; speakerLabel: string }>;
    summaryMd: string;
    decisions: string[];
    actionItems: ActionItem[];
    candidateGlossaryTerms: CandidateGlossaryTerm[];
  }> {
    const diarizedSegments = opts.segments.map((seg) => ({
      segmentId: seg.id,
      speakerLabel: seg.channel === 'local' ? 'Team Member' : `${opts.clientName} Speaker 1`,
    }));

    const questions = opts.segments.filter((s) => isQuestionText(s.originalText));
    const decisions = opts.segments
      .filter((s) => /\b(agreed|confirm|confirmed|decide|decided|acordamos|confirmamos)\b/i.test(s.originalText))
      .map((s) => s.originalText)
      .slice(0, 5);
    if (decisions.length === 0 && opts.segments.length > 0) {
      decisions.push(`Follow up on key discussion items with ${opts.clientName}.`);
    }

    const actionItems: ActionItem[] = questions.slice(0, 3).map((q) => ({
      owner: 'Team Member',
      task: `Follow up on: ${q.originalText.slice(0, 120)}`,
    }));
    if (actionItems.length === 0 && opts.segments.length > 0) {
      actionItems.push({
        owner: 'Team Member',
        task: `Share meeting recap and next steps with ${opts.clientName}.`,
      });
    }

    // Extract uppercase acronyms or capitalized technical terms not already in glossary
    const existing = new Set(opts.glossary.map((g) => g.sourceTerm.toLowerCase()));
    const candidatesMap = new Map<string, CandidateGlossaryTerm>();
    for (const seg of opts.segments) {
      const matches = seg.originalText.match(/\b[A-Z]{2,6}\b|\b[A-Z][a-z]+[A-Z][A-Za-z0-9]*\b/g) ?? [];
      for (const m of matches) {
        const key = m.toLowerCase();
        if (existing.has(key) || candidatesMap.has(key)) continue;
        if (['THE', 'AND', 'FOR', 'NOT', 'YES', 'BUT', 'CAN', 'ARE'].includes(m)) continue;
        candidatesMap.set(key, {
          sourceTerm: m,
          targetTerm: m,
          contextNote: `Auto-detected in meeting with ${opts.clientName}`,
        });
      }
    }

    const summaryMd = [
      `## Resumen — ${opts.clientName}`,
      '',
      `- **Segmentos procesados:** ${opts.segments.length}`,
      `- **Preguntas detectadas:** ${questions.length}`,
      `- **Decisiones clave:** ${decisions.length}`,
      '',
      decisions.length > 0 ? `### Acuerdos\n${decisions.map((d) => `- ${d}`).join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return {
      diarizedSegments,
      summaryMd,
      decisions,
      actionItems,
      candidateGlossaryTerms: Array.from(candidatesMap.values()).slice(0, 8),
    };
  }
}
