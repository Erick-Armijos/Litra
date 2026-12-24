import { z } from 'zod';

export const meetingStatusSchema = z.enum(['live', 'processing', 'completed', 'failed']);
export type MeetingStatus = z.infer<typeof meetingStatusSchema>;

export const createMeetingSchema = z.object({
  title: z.string().trim().min(2).max(255),
  platform: z.string().trim().min(2).max(60).default('browser'),
});
export type CreateMeetingInput = z.infer<typeof createMeetingSchema>;

export const segmentDtoSchema = z.object({
  id: z.string().uuid(),
  meetingId: z.string().uuid(),
  speakerLabel: z.string(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  originalText: z.string(),
  translatedText: z.string().nullable(),
  isQuestion: z.boolean(),
  createdAt: z.string(),
});
export type SegmentDto = z.infer<typeof segmentDtoSchema>;

export const suggestionOptionSchema = z.object({
  en: z.string().min(1),
  es: z.string().min(1),
  tone: z.string().min(1),
});
export type SuggestionOption = z.infer<typeof suggestionOptionSchema>;

export const suggestionRatingSchema = z.enum(['helpful', 'edited', 'dismissed']);
export type SuggestionRating = z.infer<typeof suggestionRatingSchema>;

export const suggestionFeedbackSchema = z.object({
  suggestionId: z.string().uuid(),
  selectedIndex: z.number().int().min(0).max(10).nullable().optional(),
  editedReply: z.string().trim().max(4000).nullable().optional(),
  editedReplyEs: z.string().trim().max(4000).nullable().optional(),
  rating: suggestionRatingSchema,
});
export type SuggestionFeedbackInput = z.infer<typeof suggestionFeedbackSchema>;

export const qaSourceSchema = z.enum(['manual', 'feedback', 'extracted']);
export type QaSource = z.infer<typeof qaSourceSchema>;

export const qaMemorySchema = z.object({
  questionText: z.string().trim().min(2).max(4000),
  approvedAnswerEn: z.string().trim().min(1).max(4000),
  approvedAnswerEs: z.string().trim().min(1).max(4000),
  sourceMeetingId: z.string().uuid().nullable().optional(),
  source: qaSourceSchema.optional(),
  verified: z.boolean().optional(),
});
export type QaMemoryInput = z.infer<typeof qaMemorySchema>;

export const updateQaMemorySchema = z.object({
  questionText: z.string().trim().min(2).max(4000).optional(),
  approvedAnswerEn: z.string().trim().min(1).max(4000).optional(),
  approvedAnswerEs: z.string().trim().min(1).max(4000).optional(),
  verified: z.boolean().optional(),
});
export type UpdateQaMemoryInput = z.infer<typeof updateQaMemorySchema>;

export const noteCreateSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  segmentId: z.string().uuid().optional(),
});
export type NoteCreateInput = z.infer<typeof noteCreateSchema>;

export const actionItemSchema = z.object({
  owner: z.string(),
  task: z.string(),
  due: z.string().optional(),
});
export type ActionItem = z.infer<typeof actionItemSchema>;
