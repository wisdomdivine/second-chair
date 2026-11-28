import type {
  AnswerCard,
  Commitment,
  FinalizeResult,
  IntegrationStatus,
  MeetingSession,
  PairStartResponse,
  PairStatusResponse,
  ServerEvent,
  TranscriptChunk,
} from '@second-chair/contracts';

const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');

function apiUrl(path: string): string {
  return API_BASE ? `${API_BASE}${path}` : path;
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchIntegrationStatus(): Promise<IntegrationStatus> {
  const res = await fetch(apiUrl('/api/config/status'));
  return parseJson<IntegrationStatus>(res);
}

export async function fetchRecentSessions(): Promise<MeetingSession[]> {
  const res = await fetch(apiUrl('/api/sessions'));
  const data = await parseJson<{ sessions: MeetingSession[] }>(res);
  return data.sessions;
}

export async function createSession(): Promise<{ sessionId: string; session: MeetingSession }> {
  const res = await fetch(apiUrl('/api/session'), { method: 'POST' });
  return parseJson<{ sessionId: string; session: MeetingSession }>(res);
}

export async function fetchSession(
  sessionId: string,
): Promise<{ session: MeetingSession; commitments: Commitment[] }> {
  const res = await fetch(apiUrl(`/api/session/${encodeURIComponent(sessionId)}`));
  return parseJson<{ session: MeetingSession; commitments: Commitment[] }>(res);
}

export async function startSession(sessionId: string): Promise<MeetingSession> {
  const res = await fetch(apiUrl('/api/session/start'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  const data = await parseJson<{ session: MeetingSession }>(res);
  return data.session;
}

export async function endSession(
  sessionId: string,
): Promise<{ session: MeetingSession; commitments: Commitment[] }> {
  const res = await fetch(apiUrl('/api/session/end'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  return parseJson<{ session: MeetingSession; commitments: Commitment[] }>(res);
}

export async function refreshNotes(sessionId: string): Promise<{ chunkCount: number; pageCount: number }> {
  const res = await fetch(apiUrl('/api/notes/refresh'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  return parseJson<{ chunkCount: number; pageCount: number }>(res);
}

export async function uploadAudioChunk(sessionId: string, pcm: Uint8Array, seq: number): Promise<void> {
  const copy = new Uint8Array(pcm.byteLength);
  copy.set(pcm);
  await fetch(apiUrl(`/api/audio?sessionId=${encodeURIComponent(sessionId)}&seq=${seq}`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: copy.buffer,
  });
}

export async function sendTranscriptText(sessionId: string, text: string): Promise<TranscriptChunk> {
  const res = await fetch(apiUrl('/api/transcript'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, text }),
  });
  const data = await parseJson<{ chunk: TranscriptChunk }>(res);
  return data.chunk;
}

export async function askNotes(sessionId: string, query?: string): Promise<AnswerCard> {
  const res = await fetch(apiUrl('/api/ask'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, query }),
  });
  return parseJson<AnswerCard>(res);
}

export async function fetchCommitments(sessionId: string): Promise<Commitment[]> {
  const res = await fetch(apiUrl(`/api/commitments?sessionId=${encodeURIComponent(sessionId)}`));
  const data = await parseJson<{ commitments: Commitment[] }>(res);
  return data.commitments;
}

export async function decideCommitment(
  sessionId: string,
  commitmentId: string,
  decision: 'approve' | 'skip',
): Promise<Commitment> {
  const res = await fetch(apiUrl(`/api/commitments/${encodeURIComponent(commitmentId)}/decision`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, decision }),
  });
  const data = await parseJson<{ commitment: Commitment }>(res);
  return data.commitment;
}

export async function finalizeMeeting(sessionId: string): Promise<FinalizeResult> {
  const res = await fetch(apiUrl('/api/finalize'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  return parseJson<FinalizeResult>(res);
}

export async function startPairing(sessionId: string): Promise<PairStartResponse> {
  const res = await fetch(apiUrl('/api/pair/start'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  return parseJson<PairStartResponse>(res);
}

export async function fetchPairingStatus(code: string): Promise<PairStatusResponse> {
  const res = await fetch(apiUrl(`/api/pair/status?code=${encodeURIComponent(code)}`));
  return parseJson<PairStatusResponse>(res);
}

export function getGoogleAuthStartUrl(code: string): string {
  return apiUrl(`/auth/google/start?code=${encodeURIComponent(code)}`);
}

export function subscribeSessionEvents(
  sessionId: string,
  onEvent: (event: ServerEvent) => void,
): () => void {
  const source = new EventSource(apiUrl(`/api/stream?sessionId=${encodeURIComponent(sessionId)}`));
  const eventTypes: ServerEvent['type'][] = [
    'transcript',
    'commitment',
    'answer',
    'status',
    'paired',
    'error',
  ];

  const handler = (raw: MessageEvent) => {
    try {
      const parsed = JSON.parse(raw.data) as ServerEvent;
      onEvent(parsed);
    } catch {
      // Ignore malformed frames
    }
  };

  for (const type of eventTypes) {
    source.addEventListener(type, handler as EventListener);
  }

  return () => {
    source.close();
  };
}
