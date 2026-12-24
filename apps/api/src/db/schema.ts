import {
  boolean,
  char,
  customType,
  datetime,
  int,
  json,
  longtext,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  smallint,
  text,
  tinyint,
  varchar,
} from 'drizzle-orm/mysql-core';
import type { ActionItem, SuggestionOption } from '@litra/shared';

const longblob = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'longblob';
  },
});

export const users = mysqlTable('users', {
  id: char('id', { length: 36 }).primaryKey(),
  email: varchar('email', { length: 190 }).notNull().unique(),
  name: varchar('name', { length: 120 }).notNull(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  role: mysqlEnum('role', ['admin', 'member']).notNull().default('member'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: datetime('created_at', { fsp: 3 }).notNull(),
  updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
});

export const sessions = mysqlTable('sessions', {
  id: char('id', { length: 36 }).primaryKey(),
  userId: char('user_id', { length: 36 }).notNull(),
  tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
  expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
  createdAt: datetime('created_at', { fsp: 3 }).notNull(),
});

export const clients = mysqlTable('clients', {
  id: char('id', { length: 36 }).primaryKey(),
  name: varchar('name', { length: 160 }).notNull(),
  slug: varchar('slug', { length: 160 }).notNull().unique(),
  defaultSourceLang: varchar('default_source_lang', { length: 10 }).notNull().default('en'),
  defaultTargetLang: varchar('default_target_lang', { length: 10 }).notNull().default('es'),
  toneProfile: text('tone_profile'),
  summaryMemory: mediumtext('summary_memory'),
  createdBy: char('created_by', { length: 36 }).notNull(),
  createdAt: datetime('created_at', { fsp: 3 }).notNull(),
  updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
});

export const clientMembers = mysqlTable(
  'client_members',
  {
    clientId: char('client_id', { length: 36 }).notNull(),
    userId: char('user_id', { length: 36 }).notNull(),
    permission: mysqlEnum('permission', ['owner', 'editor', 'viewer']).notNull().default('editor'),
    createdAt: datetime('created_at', { fsp: 3 }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.clientId, table.userId] })],
);

export const glossaryTerms = mysqlTable('glossary_terms', {
  id: char('id', { length: 36 }).primaryKey(),
  clientId: char('client_id', { length: 36 }).notNull(),
  sourceTerm: varchar('source_term', { length: 160 }).notNull(),
  targetTerm: varchar('target_term', { length: 160 }).notNull(),
  contextNote: varchar('context_note', { length: 500 }),
  autoExtracted: boolean('auto_extracted').notNull().default(false),
  verified: boolean('verified').notNull().default(false),
  createdBy: char('created_by', { length: 36 }),
  updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
});

export const clientDocuments = mysqlTable('client_documents', {
  id: char('id', { length: 36 }).primaryKey(),
  clientId: char('client_id', { length: 36 }).notNull(),
  title: varchar('title', { length: 255 }).notNull(),
  filePath: varchar('file_path', { length: 500 }).notNull(),
  mimeType: varchar('mime_type', { length: 120 }).notNull(),
  extractedText: longtext('extracted_text'),
  status: mysqlEnum('status', ['pending', 'indexed', 'failed']).notNull().default('pending'),
  uploadedBy: char('uploaded_by', { length: 36 }).notNull(),
  createdAt: datetime('created_at', { fsp: 3 }).notNull(),
});

export const meetings = mysqlTable('meetings', {
  id: char('id', { length: 36 }).primaryKey(),
  clientId: char('client_id', { length: 36 }).notNull(),
  createdBy: char('created_by', { length: 36 }).notNull(),
  title: varchar('title', { length: 255 }).notNull(),
  platform: varchar('platform', { length: 60 }).notNull().default('browser'),
  startedAt: datetime('started_at', { fsp: 3 }).notNull(),
  endedAt: datetime('ended_at', { fsp: 3 }),
  audioPath: varchar('audio_path', { length: 500 }),
  status: mysqlEnum('status', ['live', 'processing', 'completed', 'failed']).notNull().default('live'),
  summaryMd: mediumtext('summary_md'),
  decisionsJson: json('decisions_json').$type<string[] | null>(),
  actionItemsJson: json('action_items_json').$type<ActionItem[] | null>(),
  createdAt: datetime('created_at', { fsp: 3 }).notNull(),
});

export const meetingSegments = mysqlTable('meeting_segments', {
  id: char('id', { length: 36 }).primaryKey(),
  meetingId: char('meeting_id', { length: 36 }).notNull(),
  speakerLabel: varchar('speaker_label', { length: 80 }).notNull().default('remote'),
  startMs: int('start_ms', { unsigned: true }).notNull(),
  endMs: int('end_ms', { unsigned: true }).notNull(),
  originalText: text('original_text').notNull(),
  translatedText: text('translated_text'),
  isQuestion: boolean('is_question').notNull().default(false),
  createdAt: datetime('created_at', { fsp: 3 }).notNull(),
});

export const suggestedReplies = mysqlTable('suggested_replies', {
  id: char('id', { length: 36 }).primaryKey(),
  meetingId: char('meeting_id', { length: 36 }).notNull(),
  segmentId: char('segment_id', { length: 36 }),
  triggerText: text('trigger_text').notNull(),
  suggestionsJson: json('suggestions_json').$type<SuggestionOption[]>().notNull(),
  selectedIndex: tinyint('selected_index', { unsigned: true }),
  editedReply: text('edited_reply'),
  rating: mysqlEnum('rating', ['helpful', 'edited', 'dismissed']),
  createdAt: datetime('created_at', { fsp: 3 }).notNull(),
});

export const qaMemory = mysqlTable('qa_memory', {
  id: char('id', { length: 36 }).primaryKey(),
  clientId: char('client_id', { length: 36 }).notNull(),
  sourceMeetingId: char('source_meeting_id', { length: 36 }),
  questionText: text('question_text').notNull(),
  approvedAnswerEn: text('approved_answer_en').notNull(),
  approvedAnswerEs: text('approved_answer_es').notNull(),
  source: mysqlEnum('source', ['manual', 'feedback', 'extracted']).notNull().default('feedback'),
  verified: boolean('verified').notNull().default(false),
  usageCount: int('usage_count', { unsigned: true }).notNull().default(0),
  updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
});

export const knowledgeChunks = mysqlTable('knowledge_chunks', {
  id: char('id', { length: 36 }).primaryKey(),
  clientId: char('client_id', { length: 36 }).notNull(),
  sourceType: mysqlEnum('source_type', ['meeting', 'document', 'qa', 'note']).notNull(),
  sourceId: char('source_id', { length: 36 }).notNull(),
  content: text('content').notNull(),
  embeddingBlob: longblob('embedding_blob'),
  embeddingDim: smallint('embedding_dim', { unsigned: true }),
  createdAt: datetime('created_at', { fsp: 3 }).notNull(),
});

export const processingJobs = mysqlTable('processing_jobs', {
  id: char('id', { length: 36 }).primaryKey(),
  type: mysqlEnum('type', ['post_meeting', 'ingest_doc', 'reembed']).notNull(),
  payloadJson: json('payload_json').$type<Record<string, unknown>>().notNull(),
  status: mysqlEnum('status', ['pending', 'running', 'done', 'failed']).notNull().default('pending'),
  attempts: tinyint('attempts', { unsigned: true }).notNull().default(0),
  maxAttempts: tinyint('max_attempts', { unsigned: true }).notNull().default(3),
  runAfter: datetime('run_after', { fsp: 3 }).notNull(),
  lastError: text('last_error'),
  createdAt: datetime('created_at', { fsp: 3 }).notNull(),
  updatedAt: datetime('updated_at', { fsp: 3 }).notNull(),
});
