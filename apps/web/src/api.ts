export interface ApiUser {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'member';
  isActive: boolean;
  createdAt: string;
}

export interface ApiClient {
  id: string;
  name: string;
  slug: string;
  defaultSourceLang: string;
  defaultTargetLang: string;
  toneProfile: string | null;
  summaryMemory: string | null;
  permission: 'owner' | 'editor' | 'viewer' | 'admin';
  updatedAt: string;
}

export interface ApiGlossaryTerm {
  id: string;
  clientId: string;
  sourceTerm: string;
  targetTerm: string;
  contextNote: string | null;
  autoExtracted: boolean;
  verified: boolean;
}

export interface ApiDocument {
  id: string;
  clientId: string;
  title: string;
  mimeType: string;
  status: 'pending' | 'indexed' | 'failed';
  createdAt: string;
}

export interface ApiMeeting {
  id: string;
  clientId: string;
  title: string;
  platform: string;
  status: 'live' | 'processing' | 'completed' | 'failed';
  startedAt: string;
  endedAt: string | null;
  audioPath: string | null;
  summaryMd: string | null;
  decisionsJson: string[] | null;
  actionItemsJson: Array<{ owner: string; task: string; due?: string }> | null;
}

export interface ApiSegment {
  id: string;
  speakerLabel: string;
  startMs: number;
  endMs: number;
  originalText: string;
  translatedText: string | null;
  isQuestion: boolean;
}

export interface ApiSuggestion {
  id: string;
  triggerText: string;
  suggestionsJson: Array<{ en: string; es: string; tone: string }>;
  rating: 'helpful' | 'edited' | 'dismissed' | null;
}

export interface ApiQaItem {
  id: string;
  questionText: string;
  approvedAnswerEn: string;
  approvedAnswerEs: string;
  source: 'manual' | 'feedback' | 'extracted';
  verified: boolean;
  usageCount: number;
}

export interface ApiSearchHit {
  id: string;
  sourceType: 'meeting' | 'document' | 'qa' | 'note';
  sourceId: string;
  content: string;
  score: number;
}

export interface ApiMember {
  userId: string;
  permission: 'owner' | 'editor' | 'viewer';
  email: string;
  name: string;
  role: 'admin' | 'member';
}

const TOKEN_KEY = 'litra_auth_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function apiRequest<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options?.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options?.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { ...options, headers });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (typeof data.error === 'string') message = data.error;
    } catch {
      // Keep status message
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}
