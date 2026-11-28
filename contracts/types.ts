export type TranscriptChunk = {
  id: string;
  t0: number;
  t1: number;
  text: string;
};

export type AnswerConfidence = 'high' | 'low' | 'none';

export type AnswerCard = {
  id: string;
  lines: string[]; // max 3 lines, each <= 42 chars
  source?: {
    title: string;
    url?: string;
  };
  confidence: AnswerConfidence;
  latencyMs?: number;
};

export type CommitmentStatus = 'pending' | 'approved' | 'skipped' | 'created';

export type Commitment = {
  id: string;
  text: string; // <= 60 chars, verb first
  owner: string; // name as spoken, or 'me'
  due?: string; // ISO date if resolvable, e.g. 2026-11-30
  evidence: string; // transcript sentence it came from
  status: CommitmentStatus;
  notionUrl?: string;
};

export type NoteChunk = {
  id: string;
  pageId: string;
  title: string;
  url?: string;
  content: string;
};

export type SessionStatus = 'idle' | 'listening' | 'reviewing' | 'finalized';

export type MeetingSession = {
  id: string;
  status: SessionStatus;
  startedAt: number;
  endedAt?: number;
  notesIndexedCount: number;
  gmailConnected: boolean;
  gmailEmail?: string;
  capturedCount: number;
};

export type IntegrationStatus = {
  supabase: boolean;
  ai: 'gemini-groq' | 'gemini' | 'groq' | 'none';
  gemini: boolean;
  stt: 'groq' | 'openai' | 'none';
  notion: boolean;
  googleOAuth: boolean;
  storageBackend: 'supabase' | 'sqlite';
};

export type PairStartResponse = {
  code: string;
  pairUrl: string;
  expiresAt: number;
};

export type PairStatusResponse = {
  code: string;
  linked: boolean;
  email?: string;
  expired: boolean;
};

export type ServerEvent =
  | { type: 'transcript'; chunk: TranscriptChunk }
  | { type: 'commitment'; commitment: Commitment }
  | { type: 'answer'; answer: AnswerCard }
  | { type: 'status'; listening: boolean; captured: number; notesCount: number; status: SessionStatus }
  | { type: 'paired'; email?: string }
  | { type: 'error'; code: string; message: string };

export type FinalizeResult = {
  notionTasks: { commitmentId: string; title: string; url: string }[];
  gmailDraftUrl?: string;
  gmailDraftPreview?: {
    subject: string;
    body: string;
  };
  sent: false; // always false, nothing is ever auto sent
  warnings?: string[];
};

export type GlassesScreen = 'IDLE' | 'PAIR' | 'LISTENING' | 'ANSWER' | 'REVIEW' | 'DONE';
