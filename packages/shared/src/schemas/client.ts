import { z } from 'zod';

export const clientPermissionSchema = z.enum(['owner', 'editor', 'viewer']);
export type ClientPermission = z.infer<typeof clientPermissionSchema>;

export const createClientSchema = z.object({
  name: z.string().trim().min(2).max(160),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(160)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain only lowercase letters, numbers, and hyphens')
    .optional(),
  defaultSourceLang: z.string().trim().min(2).max(10).default('en'),
  defaultTargetLang: z.string().trim().min(2).max(10).default('es'),
  toneProfile: z.string().trim().max(2000).nullable().optional(),
});
export type CreateClientInput = z.infer<typeof createClientSchema>;

export const updateClientSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  defaultSourceLang: z.string().trim().min(2).max(10).optional(),
  defaultTargetLang: z.string().trim().min(2).max(10).optional(),
  toneProfile: z.string().trim().max(2000).nullable().optional(),
  summaryMemory: z.string().trim().max(20000).nullable().optional(),
});
export type UpdateClientInput = z.infer<typeof updateClientSchema>;

export const clientMemberSchema = z.object({
  userId: z.string().uuid(),
  permission: clientPermissionSchema.default('editor'),
});
export type ClientMemberInput = z.infer<typeof clientMemberSchema>;

export const glossaryTermSchema = z.object({
  sourceTerm: z.string().trim().min(1).max(160),
  targetTerm: z.string().trim().min(1).max(160),
  contextNote: z.string().trim().max(500).nullable().optional(),
  verified: z.boolean().optional(),
});
export type GlossaryTermInput = z.infer<typeof glossaryTermSchema>;

export const updateGlossaryTermSchema = z.object({
  sourceTerm: z.string().trim().min(1).max(160).optional(),
  targetTerm: z.string().trim().min(1).max(160).optional(),
  contextNote: z.string().trim().max(500).nullable().optional(),
  verified: z.boolean().optional(),
});
export type UpdateGlossaryTermInput = z.infer<typeof updateGlossaryTermSchema>;

export const documentStatusSchema = z.enum(['pending', 'indexed', 'failed']);
export type DocumentStatus = z.infer<typeof documentStatusSchema>;

export const documentDtoSchema = z.object({
  id: z.string().uuid(),
  clientId: z.string().uuid(),
  title: z.string(),
  mimeType: z.string(),
  status: documentStatusSchema,
  uploadedBy: z.string().uuid(),
  createdAt: z.string(),
});
export type DocumentDto = z.infer<typeof documentDtoSchema>;

export const searchSourceTypeSchema = z.enum(['meeting', 'document', 'qa', 'note']);
export type SearchSourceType = z.infer<typeof searchSourceTypeSchema>;

export const searchQuerySchema = z.object({
  query: z.string().trim().min(1).max(1000),
  topK: z.number().int().min(1).max(30).default(8),
  sourceTypes: z.array(searchSourceTypeSchema).optional(),
});
export type SearchQueryInput = z.infer<typeof searchQuerySchema>;
