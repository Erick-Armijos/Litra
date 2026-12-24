import { normalizeVector, type ActionItem, type SuggestionOption } from '@litra/shared';
import type { AppConfig } from '../config.js';
import type { AIProvider, CandidateGlossaryTerm, GlossaryEntry, QaEntry, SegmentInput } from './types.js';

export function wrapPcmAsWav(pcm: Buffer, sampleRate = 16000, channels = 1, bitsPerSample = 16): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, pcm]);
}

function parseJsonBlock<T>(raw: string): T | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    return null;
  }
}

export class LocalAIProvider implements AIProvider {
  readonly name = 'local' as const;

  constructor(private readonly cfg: AppConfig) {}

  private async chatJson<T>(systemPrompt: string, userPrompt: string, maxTokens = 512): Promise<{ raw: string; json: T | null }> {
    const url = `${this.cfg.gpu2LlmUrl.replace(/\/$/, '')}/v1/chat/completions`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.cfg.gpu2LlmModel,
        temperature: 0.2,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`GPU2 LLM error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content ?? '';
    return { raw, json: parseJsonBlock<T>(raw) };
  }

  async transcribePcm(
    pcm: Buffer,
    opts: { sampleRate: number; language: string; channel: 'remote' | 'local'; hintText?: string },
  ): Promise<{ text: string; confidence: number }> {
    const wav = wrapPcmAsWav(pcm, opts.sampleRate, 1, 16);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'chunk.wav');
    form.append('model', this.cfg.gpu1SttModel);
    if (opts.language) {
      form.append('language', opts.language);
    }
    form.append('response_format', 'json');

    const url = `${this.cfg.gpu1SttUrl.replace(/\/$/, '')}/v1/audio/transcriptions`;
    const res = await fetch(url, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      throw new Error(`GPU1 STT error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as { text?: string };
    return { text: (data.text ?? '').trim(), confidence: 0.9 };
  }

  async translateWithGlossary(
    text: string,
    opts: { sourceLang: string; targetLang: string; glossary: GlossaryEntry[] },
  ): Promise<{ translatedText: string; glossaryHits: string[] }> {
    const glossaryLines = opts.glossary
      .slice(0, 80)
      .map((g) => `- "${g.sourceTerm}" => "${g.targetTerm}"${g.contextNote ? ` (${g.contextNote})` : ''}`)
      .join('\n');

    const { raw, json } = await this.chatJson<{ translatedText?: string; glossaryHits?: string[] }>(
      [
        `You are a real-time technical meeting translator (${opts.sourceLang} -> ${opts.targetLang}).`,
        'Return strict JSON: {"translatedText": string, "glossaryHits": string[]}.',
        glossaryLines ? `Always respect this client glossary:\n${glossaryLines}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      text,
      256,
    );

    if (json?.translatedText) {
      return {
        translatedText: json.translatedText,
        glossaryHits: Array.isArray(json.glossaryHits) ? json.glossaryHits : [],
      };
    }
    return { translatedText: raw.trim(), glossaryHits: [] };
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
    const contextBlock = opts.contextChunks.map((c, i) => `[Doc ${i + 1}] ${c}`).join('\n');
    const qaBlock = opts.qaMemory
      .map((q, i) => `[QA ${i + 1}] Q: ${q.questionText}\nEN: ${q.approvedAnswerEn}\nES: ${q.approvedAnswerEs}`)
      .join('\n');
    const system = [
      'You are a bilingual meeting copilot assisting a software engineer in a live client call.',
      'Only ground suggestions in the provided client context and verified Q&A memory. Never invent commitments or dates.',
      opts.toneProfile ? `Preferred tone: ${opts.toneProfile}` : '',
      'Return strict JSON: {"isQuestion": boolean, "options": [{"en": string, "es": string, "tone": string}]}.',
      'Provide 2 to 3 concise, natural reply options if isQuestion is true or force=true; otherwise options=[].',
    ]
      .filter(Boolean)
      .join('\n');

    const user = [
      `force=${Boolean(opts.force)}`,
      `Latest utterance: ${opts.utterance}`,
      opts.recentTranscript.length ? `Recent transcript:\n${opts.recentTranscript.slice(-6).join('\n')}` : '',
      contextBlock ? `Client knowledge:\n${contextBlock}` : '',
      qaBlock ? `Verified Q&A:\n${qaBlock}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const { json } = await this.chatJson<{ isQuestion?: boolean; options?: SuggestionOption[] }>(
      system,
      user,
      512,
    );
    const options = Array.isArray(json?.options)
      ? json.options.filter((o) => o && typeof o.en === 'string' && typeof o.es === 'string').slice(0, 3)
      : [];
    return {
      isQuestion: Boolean(json?.isQuestion || opts.force),
      options,
    };
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const url = `${this.cfg.gpu1EmbedUrl.replace(/\/$/, '')}/v1/embeddings`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.cfg.embedModel,
        input: texts,
      }),
    });
    if (!res.ok) {
      throw new Error(`GPU1 Embeddings error (${res.status}): ${await res.text()}`);
    }
    const data = (await res.json()) as {
      data?: Array<{ embedding: number[]; index: number }>;
    };
    const items = (data.data ?? []).sort((a, b) => a.index - b.index);
    return items.map((item) => normalizeVector(item.embedding));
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
    const transcript = opts.segments
      .map((s) => `[${s.id}] (${s.channel}) ${s.originalText}`)
      .join('\n');

    const { json } = await this.chatJson<{
      summaryMd?: string;
      decisions?: string[];
      actionItems?: ActionItem[];
      candidateGlossaryTerms?: CandidateGlossaryTerm[];
    }>(
      [
        `You summarize engineering client meetings for "${opts.clientName}".`,
        'Return strict JSON:',
        '{"summaryMd": string, "decisions": string[], "actionItems": [{"owner": string, "task": string, "due"?: string}], "candidateGlossaryTerms": [{"sourceTerm": string, "targetTerm": string, "contextNote": string}]}',
      ].join('\n'),
      transcript,
      1024,
    );

    const diarizedSegments = opts.segments.map((seg) => ({
      segmentId: seg.id,
      speakerLabel: seg.channel === 'local' ? 'Team Member' : `${opts.clientName} Speaker 1`,
    }));

    return {
      diarizedSegments,
      summaryMd: json?.summaryMd ?? `## Resumen — ${opts.clientName}\n\nReunión procesada.`,
      decisions: Array.isArray(json?.decisions) ? json.decisions : [],
      actionItems: Array.isArray(json?.actionItems) ? json.actionItems : [],
      candidateGlossaryTerms: Array.isArray(json?.candidateGlossaryTerms)
        ? json.candidateGlossaryTerms
        : [],
    };
  }
}
