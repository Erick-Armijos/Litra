import { z } from 'zod';
import { suggestionOptionSchema, suggestionRatingSchema } from './meeting.js';

export const AUDIO_CHANNEL_REMOTE = 0x01;
export const AUDIO_CHANNEL_LOCAL = 0x02;

export type AudioChannel = 'remote' | 'local';

export function encodePcmFrame(channel: AudioChannel, pcmBytes: Uint8Array): Uint8Array {
  const frame = new Uint8Array(1 + pcmBytes.byteLength);
  frame[0] = channel === 'remote' ? AUDIO_CHANNEL_REMOTE : AUDIO_CHANNEL_LOCAL;
  frame.set(pcmBytes, 1);
  return frame;
}

export function decodePcmFrame(buffer: Uint8Array): { channel: AudioChannel; pcm: Uint8Array } {
  if (buffer.byteLength < 1) {
    throw new Error('PCM frame is empty');
  }
  const tag = buffer[0];
  if (tag !== AUDIO_CHANNEL_REMOTE && tag !== AUDIO_CHANNEL_LOCAL) {
    throw new Error(`Invalid PCM channel byte: 0x${(tag ?? 0).toString(16)}`);
  }
  return {
    channel: tag === AUDIO_CHANNEL_REMOTE ? 'remote' : 'local',
    pcm: buffer.subarray(1),
  };
}

function envelope<T extends string, P extends z.ZodTypeAny>(type: T, payload: P) {
  return z.object({
    type: z.literal(type),
    ts: z.number().int().nonnegative(),
    payload,
  });
}

// Client -> Server events
export const wsAuthMsgSchema = envelope(
  'auth',
  z.object({
    token: z.string().min(1),
  }),
);

export const wsSessionStartMsgSchema = envelope(
  'session.start',
  z.object({
    clientId: z.string().uuid(),
    title: z.string().trim().min(1).max(255).optional(),
    platform: z.string().trim().min(1).max(60).optional(),
    sourceLang: z.string().trim().min(2).max(10).default('en'),
    targetLang: z.string().trim().min(2).max(10).default('es'),
  }),
);

export const wsAudioMetaMsgSchema = envelope(
  'audio.meta',
  z.object({
    sampleRate: z.number().int().min(8000).max(48000).default(16000),
    micEnabled: z.boolean().default(false),
    sourceLang: z.string().trim().min(2).max(10).optional(),
    targetLang: z.string().trim().min(2).max(10).optional(),
    hintText: z.string().max(2000).optional(),
  }),
);

export const wsSuggestionRequestMsgSchema = envelope(
  'suggestion.request',
  z.object({
    contextText: z.string().trim().max(4000).optional(),
    segmentId: z.string().uuid().optional(),
  }),
);

export const wsSuggestionFeedbackMsgSchema = envelope(
  'suggestion.feedback',
  z.object({
    suggestionId: z.string().uuid(),
    selectedIndex: z.number().int().min(0).max(10).nullable().optional(),
    editedReply: z.string().trim().max(4000).nullable().optional(),
    editedReplyEs: z.string().trim().max(4000).nullable().optional(),
    rating: suggestionRatingSchema,
  }),
);

export const wsNoteAddMsgSchema = envelope(
  'note.add',
  z.object({
    text: z.string().trim().min(1).max(4000),
    segmentId: z.string().uuid().optional(),
  }),
);

export const wsSessionEndMsgSchema = envelope(
  'session.end',
  z.object({
    reason: z.enum(['user_stop', 'tab_closed']).default('user_stop'),
  }),
);

export const wsClientMessageSchema = z.discriminatedUnion('type', [
  wsAuthMsgSchema,
  wsSessionStartMsgSchema,
  wsAudioMetaMsgSchema,
  wsSuggestionRequestMsgSchema,
  wsSuggestionFeedbackMsgSchema,
  wsNoteAddMsgSchema,
  wsSessionEndMsgSchema,
]);
export type WsClientMessage = z.infer<typeof wsClientMessageSchema>;

// Server -> Client events
export const wsAuthOkMsgSchema = envelope(
  'auth.ok',
  z.object({
    meetingId: z.string().uuid(),
    userId: z.string().uuid(),
    clientId: z.string().uuid(),
    clientName: z.string(),
    glossaryCount: z.number().int().nonnegative(),
  }),
);

export const wsTranscriptPartialMsgSchema = envelope(
  'transcript.partial',
  z.object({
    tempId: z.string(),
    channel: z.enum(['remote', 'local']),
    startMs: z.number().int().nonnegative(),
    text: z.string(),
  }),
);

export const wsTranscriptFinalMsgSchema = envelope(
  'transcript.final',
  z.object({
    segmentId: z.string().uuid(),
    channel: z.enum(['remote', 'local']),
    speakerLabel: z.string(),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative(),
    text: z.string(),
    isQuestion: z.boolean(),
  }),
);

export const wsTranslationFinalMsgSchema = envelope(
  'translation.final',
  z.object({
    segmentId: z.string().uuid(),
    translatedText: z.string(),
    glossaryHits: z.array(z.string()),
  }),
);

export const wsSuggestionReadyMsgSchema = envelope(
  'suggestion.ready',
  z.object({
    suggestionId: z.string().uuid(),
    segmentId: z.string().uuid().optional(),
    triggerText: z.string(),
    options: z.array(suggestionOptionSchema),
  }),
);

export const wsJobQueuedMsgSchema = envelope(
  'job.queued',
  z.object({
    meetingId: z.string().uuid(),
    jobId: z.string().uuid(),
    jobType: z.enum(['post_meeting', 'ingest_doc', 'reembed']),
  }),
);

export const wsErrorMsgSchema = envelope(
  'error',
  z.object({
    code: z.string(),
    message: z.string(),
    fatal: z.boolean(),
  }),
);

export const wsServerMessageSchema = z.discriminatedUnion('type', [
  wsAuthOkMsgSchema,
  wsTranscriptPartialMsgSchema,
  wsTranscriptFinalMsgSchema,
  wsTranslationFinalMsgSchema,
  wsSuggestionReadyMsgSchema,
  wsJobQueuedMsgSchema,
  wsErrorMsgSchema,
]);
export type WsServerMessage = z.infer<typeof wsServerMessageSchema>;
