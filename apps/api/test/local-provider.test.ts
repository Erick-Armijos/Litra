import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalAIProvider, wrapPcmAsWav } from '../src/ai/local-provider.js';
import { loadConfig } from '../src/config.js';

describe('LocalAIProvider (Dual-GPU HTTP contract)', () => {
  let server: http.Server;
  let baseUrl = '';
  let lastSttContentType = '';
  let lastSttBytes = 0;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        if (req.url === '/v1/audio/transcriptions') {
          lastSttContentType = String(req.headers['content-type'] ?? '');
          lastSttBytes = body.byteLength;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ text: 'Can we ship the ERP webhook today?' }));
          return;
        }
        if (req.url === '/v1/embeddings') {
          const parsed = JSON.parse(body.toString('utf8')) as { input: string[] };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              data: parsed.input.map((_, i) => ({
                index: i,
                embedding: [i + 1, 2, 0],
              })),
            }),
          );
          return;
        }
        if (req.url === '/v1/chat/completions') {
          const parsed = JSON.parse(body.toString('utf8')) as {
            messages: Array<{ role: string; content: string }>;
          };
          const system = parsed.messages[0]?.content ?? '';
          res.writeHead(200, { 'content-type': 'application/json' });
          if (system.includes('translator')) {
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      content: '```json\n{"translatedText":"¿Podemos lanzar el webhook del ERP hoy?","glossaryHits":["ERP"]}\n```',
                    },
                  },
                ],
              }),
            );
            return;
          }
          if (system.includes('copilot')) {
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        isQuestion: true,
                        options: [
                          { en: 'Yes, after QA signs off.', es: 'Sí, tras aprobación de QA.', tone: 'pragmatic' },
                        ],
                      }),
                    },
                  },
                ],
              }),
            );
            return;
          }
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      summaryMd: '## Summary',
                      decisions: ['Ship webhook after QA'],
                      actionItems: [{ owner: 'Dev', task: 'Run regression tests' }],
                      candidateGlossaryTerms: [{ sourceTerm: 'ERP', targetTerm: 'ERP', contextNote: 'Core system' }],
                    }),
                  },
                },
              ],
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('No address');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('builds valid WAV headers and communicates with GPU1/GPU2 OpenAI-compatible endpoints', async () => {
    const pcm = Buffer.alloc(3200, 1);
    const wav = wrapPcmAsWav(pcm, 16000, 1, 16);
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt32LE(40)).toBe(pcm.byteLength);

    const cfg = loadConfig({
      AI_PROVIDER: 'local',
      GPU1_STT_URL: baseUrl,
      GPU1_EMBED_URL: baseUrl,
      GPU2_LLM_URL: baseUrl,
      GPU2_LLM_MODEL: 'test-model',
    });
    const provider = new LocalAIProvider(cfg);

    const stt = await provider.transcribePcm(pcm, { sampleRate: 16000, language: 'en', channel: 'remote' });
    expect(stt.text).toBe('Can we ship the ERP webhook today?');
    expect(lastSttContentType).toContain('multipart/form-data');
    expect(lastSttBytes).toBeGreaterThan(pcm.byteLength);

    const tr = await provider.translateWithGlossary(stt.text, {
      sourceLang: 'en',
      targetLang: 'es',
      glossary: [{ sourceTerm: 'ERP', targetTerm: 'ERP' }],
    });
    expect(tr.translatedText).toContain('ERP');
    expect(tr.glossaryHits).toEqual(['ERP']);

    const sug = await provider.detectQuestionAndSuggest({
      utterance: stt.text,
      recentTranscript: [],
      contextChunks: ['QA sign-off required'],
      qaMemory: [],
      glossary: [],
    });
    expect(sug.isQuestion).toBe(true);
    expect(sug.options[0]?.en).toContain('QA');

    const embeds = await provider.embed(['first', 'second']);
    expect(embeds).toHaveLength(2);
    expect(embeds[0]?.length).toBe(3);

    const summary = await provider.diarizeAndSummarize({
      clientName: 'Acme',
      glossary: [],
      segments: [{ id: 's1', channel: 'remote', speakerLabel: 'remote', startMs: 0, endMs: 1000, originalText: stt.text }],
    });
    expect(summary.decisions).toContain('Ship webhook after QA');
    expect(summary.candidateGlossaryTerms[0]?.sourceTerm).toBe('ERP');
  });
});
