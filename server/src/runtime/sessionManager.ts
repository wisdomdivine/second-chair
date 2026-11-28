import type {
  AnswerCard,
  Commitment,
  FinalizeResult,
  MeetingSession,
  ServerEvent,
  SessionStatus,
  TranscriptChunk,
} from '@second-chair/contracts';
import { SessionAudioBuffer } from '../audio/buffer.js';
import { transcribePcm } from '../audio/stt.js';
import { hasVoiceActivity } from '../audio/wav.js';
import { answerFromNotes } from '../brain/answerer.js';
import { draftFollowUpEmail } from '../brain/drafter.js';
import { NotesIndex } from '../brain/notesIndex.js';
import { extractCommitments } from '../brain/scribe.js';
import type { ServerConfig } from '../configTypes.js';
import {
  buildGoogleAuthUrl,
  createGmailDraft,
  exchangeGoogleCode,
  generatePairingCode,
  refreshGoogleAccessToken,
  verifyOAuthState,
} from '../integrations/google.js';
import { createNotionTask, fetchWorkspaceNotes } from '../integrations/notion.js';
import type { DataStore } from '../integrations/store.js';

type EventListener = (event: ServerEvent) => void;

interface ActiveSessionRuntime {
  sessionId: string;
  audioBuffer: SessionAudioBuffer;
  notesIndex: NotesIndex;
  listeners: Set<EventListener>;
  lastScribeChunkId?: string;
  scribeRunning: boolean;
  scribeTimer?: NodeJS.Timeout;
  transcribing: boolean;
  pendingWindows: Buffer[];
  status: SessionStatus;
  capturedCount: number;
}

const SCRIBE_INTERVAL_MS = 18_000;
const PAIRING_TTL_MS = 10 * 60 * 1000;

export class SessionManager {
  private readonly runtimes = new Map<string, ActiveSessionRuntime>();

  constructor(
    private readonly config: ServerConfig,
    private readonly store: DataStore,
  ) {}

  getStoreBackend(): 'supabase' | 'sqlite' {
    return this.store.backend;
  }

  async createSession(): Promise<MeetingSession> {
    const session = await this.store.createSession();
    const runtime = this.ensureRuntime(session.id);

    // Index Notion notes in the background at session creation if configured
    if (this.config.notionToken) {
      this.refreshNotes(session.id).catch((err) => {
        this.emit(runtime, {
          type: 'error',
          code: 'notion_index_failed',
          message: err instanceof Error ? err.message : 'Unable to load Notion notes.',
        });
      });
    }

    return session;
  }

  async getSession(sessionId: string): Promise<MeetingSession | null> {
    return this.store.getSession(sessionId);
  }

  async listRecentSessions(limit = 10): Promise<MeetingSession[]> {
    return this.store.listRecentSessions(limit);
  }

  async refreshNotes(sessionId: string): Promise<{ chunkCount: number; pageCount: number }> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found.');
    }
    if (!this.config.notionToken) {
      throw new Error('Add your Notion integration key on the server to load your notes.');
    }

    const runtime = this.ensureRuntime(sessionId);
    const { chunks, pageCount } = await fetchWorkspaceNotes({
      token: this.config.notionToken,
      notesRootId: this.config.notionNotesRootId,
      tasksDbId: this.config.notionTasksDbId,
    });

    runtime.notesIndex.clear();
    runtime.notesIndex.indexChunks(chunks);

    await this.store.updateSession(sessionId, { notesIndexedCount: pageCount });
    this.emitStatus(runtime);

    return { chunkCount: chunks.length, pageCount };
  }

  async startListening(sessionId: string): Promise<MeetingSession> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found.');
    }

    const runtime = this.ensureRuntime(sessionId);
    runtime.status = 'listening';

    const updated = await this.store.updateSession(sessionId, { status: 'listening' });
    this.startScribeLoop(runtime);
    this.emitStatus(runtime);

    // Trigger notes load if none indexed yet and Notion token exists
    if (runtime.notesIndex.getChunkCount() === 0 && this.config.notionToken) {
      this.refreshNotes(sessionId).catch(() => undefined);
    }

    return updated ?? session;
  }

  async endListening(sessionId: string): Promise<{ session: MeetingSession; commitments: Commitment[] }> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found.');
    }

    const runtime = this.ensureRuntime(sessionId);
    this.stopScribeLoop(runtime);

    // Flush any remaining pending audio and run one final Scribe pass before entering review
    const tail = runtime.audioBuffer.flushPendingPcm(400);
    if (tail && hasVoiceActivity(tail)) {
      await this.processAudioWindow(runtime, tail).catch(() => undefined);
    }
    await this.runScribeOnce(runtime).catch(() => undefined);

    runtime.status = 'reviewing';
    const updated = await this.store.updateSession(sessionId, {
      status: 'reviewing',
      endedAt: Date.now(),
    });
    const commitments = await this.store.listCommitments(sessionId);
    runtime.capturedCount = commitments.length;
    this.emitStatus(runtime);

    return { session: updated ?? session, commitments };
  }

  subscribe(sessionId: string, listener: EventListener): () => void {
    const runtime = this.ensureRuntime(sessionId);
    runtime.listeners.add(listener);
    this.emitStatus(runtime);

    return () => {
      runtime.listeners.delete(listener);
    };
  }

  async ingestAudioChunk(sessionId: string, pcm: Buffer, seq?: number): Promise<{ queued: boolean }> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found.');
    }

    const runtime = this.ensureRuntime(sessionId);
    if (runtime.status === 'idle') {
      runtime.status = 'listening';
      await this.store.updateSession(sessionId, { status: 'listening' });
      this.startScribeLoop(runtime);
      this.emitStatus(runtime);
    }

    const windowBuf = runtime.audioBuffer.appendPcm(pcm, seq);
    if (windowBuf) {
      if (hasVoiceActivity(windowBuf)) {
        runtime.pendingWindows.push(windowBuf);
        void this.drainAudioQueue(runtime);
      }
      return { queued: true };
    }
    return { queued: false };
  }

  async ingestTranscriptText(sessionId: string, text: string): Promise<TranscriptChunk> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found.');
    }

    const runtime = this.ensureRuntime(sessionId);
    if (runtime.status === 'idle') {
      runtime.status = 'listening';
      await this.store.updateSession(sessionId, { status: 'listening' });
      this.startScribeLoop(runtime);
    }

    const chunk = runtime.audioBuffer.addTranscript(text, 3000);
    this.emit(runtime, { type: 'transcript', chunk });
    this.emitStatus(runtime);

    // Run Scribe promptly when transcript is injected directly
    void this.runScribeOnce(runtime);

    return chunk;
  }

  async askNotes(sessionId: string, explicitQuery?: string): Promise<AnswerCard> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found.');
    }

    const runtime = this.ensureRuntime(sessionId);

    // Flush the latest spoken words so a question asked 1 second ago is captured
    const tail = runtime.audioBuffer.flushPendingPcm(500);
    if (tail && hasVoiceActivity(tail) && (this.config.groqApiKey || this.config.openaiApiKey)) {
      await this.processAudioWindow(runtime, tail).catch(() => undefined);
    }

    // Ensure Notion notes are loaded if configured
    if (runtime.notesIndex.getChunkCount() === 0 && this.config.notionToken) {
      await this.refreshNotes(sessionId).catch(() => undefined);
    }

    const transcript = runtime.audioBuffer.getRecentTranscriptText(60);
    if (!transcript.trim() && !explicitQuery?.trim()) {
      const emptyCard: AnswerCard = {
        id: crypto.randomUUID(),
        lines: ['Nothing heard yet.', 'Speak or type a question first.'],
        confidence: 'none',
        latencyMs: 0,
      };
      this.emit(runtime, { type: 'answer', answer: emptyCard });
      return emptyCard;
    }

    const card = await answerFromNotes({
      transcript,
      explicitQuery,
      notesIndex: runtime.notesIndex,
      config: {
        geminiApiKey: this.config.geminiApiKey,
        groqApiKey: this.config.groqApiKey,
        geminiAnswerModel: this.config.geminiAnswerModel,
        geminiFastModel: this.config.geminiFastModel,
        groqAnswerModel: this.config.groqAnswerModel,
        groqFastModel: this.config.groqFastModel,
      },
    });

    this.emit(runtime, { type: 'answer', answer: card });
    return card;
  }

  async listCommitments(sessionId: string): Promise<Commitment[]> {
    return this.store.listCommitments(sessionId);
  }

  async decideCommitment(
    sessionId: string,
    commitmentId: string,
    decision: 'approve' | 'skip',
  ): Promise<Commitment> {
    const status = decision === 'approve' ? 'approved' : 'skipped';
    const updated = await this.store.updateCommitment(sessionId, commitmentId, { status });
    if (!updated) {
      throw new Error('Promise item not found.');
    }
    return updated;
  }

  async startPairing(sessionId: string): Promise<{ code: string; pairUrl: string; expiresAt: number }> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found.');
    }
    const code = generatePairingCode();
    const expiresAt = Date.now() + PAIRING_TTL_MS;
    await this.store.createPairingCode(sessionId, code, expiresAt);

    const base = this.config.clientUrl.replace(/\/$/, '');
    return {
      code,
      pairUrl: `${base}/pair?code=${encodeURIComponent(code)}`,
      expiresAt,
    };
  }

  async getPairingStatus(code: string): Promise<{ code: string; linked: boolean; email?: string; expired: boolean }> {
    const normalized = code.trim().toUpperCase();
    const record = await this.store.getPairingCode(normalized);
    if (!record) {
      return { code: normalized, linked: false, expired: true };
    }
    const expired = Date.now() > record.expiresAt;
    return {
      code: record.code,
      linked: record.linked,
      email: record.email,
      expired,
    };
  }

  async buildGoogleStartUrl(code: string): Promise<string> {
    const normalized = code.trim().toUpperCase();
    const record = await this.store.getPairingCode(normalized);
    if (!record) {
      throw new Error('Pairing code not found. Start pairing from your glasses first.');
    }
    if (Date.now() > record.expiresAt) {
      throw new Error('That pairing code expired. Generate a fresh code and try again.');
    }

    return buildGoogleAuthUrl(
      {
        clientId: this.config.googleClientId,
        clientSecret: this.config.googleClientSecret,
        publicUrl: this.config.publicUrl,
        sessionSecret: this.config.sessionSecret,
      },
      normalized,
    );
  }

  async completeGoogleCallback(authCode: string, state: string): Promise<{ code: string; email?: string }> {
    const pairingCode = verifyOAuthState(state, this.config.sessionSecret);
    if (!pairingCode) {
      throw new Error('Invalid sign in state. Please start pairing again.');
    }

    const record = await this.store.getPairingCode(pairingCode);
    if (!record || Date.now() > record.expiresAt) {
      throw new Error('Pairing code expired before sign in finished.');
    }

    const tokens = await exchangeGoogleCode(
      {
        clientId: this.config.googleClientId,
        clientSecret: this.config.googleClientSecret,
        publicUrl: this.config.publicUrl,
        sessionSecret: this.config.sessionSecret,
      },
      authCode,
    );

    await this.store.saveOAuthTokens(record.sessionId, tokens);
    await this.store.markPairingLinked(pairingCode, tokens.email);
    await this.store.updateSession(record.sessionId, {
      gmailConnected: true,
      gmailEmail: tokens.email,
    });

    const runtime = this.runtimes.get(record.sessionId);
    if (runtime) {
      this.emit(runtime, { type: 'paired', email: tokens.email });
    }

    return { code: pairingCode, email: tokens.email };
  }

  async finalizeSession(sessionId: string): Promise<FinalizeResult> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found.');
    }

    const runtime = this.runtimes.get(sessionId);
    if (runtime) {
      this.stopScribeLoop(runtime);
    }

    const allCommitments = await this.store.listCommitments(sessionId);
    const approved = allCommitments.filter((c) => c.status === 'approved');
    const warnings: string[] = [];
    const notionTasks: FinalizeResult['notionTasks'] = [];

    // 1. Create Notion tasks for each approved commitment
    if (approved.length > 0) {
      if (this.config.notionToken && this.config.notionTasksDbId) {
        for (const item of approved) {
          try {
            const created = await createNotionTask(
              {
                token: this.config.notionToken,
                notesRootId: this.config.notionNotesRootId,
                tasksDbId: this.config.notionTasksDbId,
              },
              item,
              'Second Chair',
            );
            await this.store.updateCommitment(sessionId, item.id, {
              status: 'created',
              notionUrl: created.url,
            });
            notionTasks.push({
              commitmentId: item.id,
              title: item.text,
              url: created.url,
            });
          } catch (err) {
            warnings.push(
              `Could not save task "${item.text}" to Notion: ${err instanceof Error ? err.message : 'Unknown error'}`,
            );
          }
        }
      } else {
        warnings.push('Notion Tasks database is not configured on the server yet.');
      }
    }

    // 2. Draft follow up email (NEVER sent automatically)
    let gmailDraftUrl: string | undefined;
    let gmailDraftPreview: { subject: string; body: string } | undefined;

    if (approved.length > 0) {
      try {
        gmailDraftPreview = await draftFollowUpEmail({
          approvedCommitments: approved,
          config: {
            geminiApiKey: this.config.geminiApiKey,
            groqApiKey: this.config.groqApiKey,
            geminiAnswerModel: this.config.geminiAnswerModel,
            geminiFastModel: this.config.geminiFastModel,
            groqAnswerModel: this.config.groqAnswerModel,
            groqFastModel: this.config.groqFastModel,
          },
        });

        const storedTokens = await this.store.getOAuthTokens(sessionId);
        if (storedTokens) {
          let accessToken = storedTokens.accessToken;
          const isExpired = storedTokens.expiresAt && Date.now() >= storedTokens.expiresAt - 60_000;
          if (isExpired && storedTokens.refreshToken) {
            const refreshed = await refreshGoogleAccessToken(
              {
                clientId: this.config.googleClientId,
                clientSecret: this.config.googleClientSecret,
                publicUrl: this.config.publicUrl,
                sessionSecret: this.config.sessionSecret,
              },
              storedTokens.refreshToken,
            );
            accessToken = refreshed.accessToken;
            await this.store.saveOAuthTokens(sessionId, {
              ...storedTokens,
              accessToken: refreshed.accessToken,
              expiresAt: refreshed.expiresAt,
            });
          }

          const draft = await createGmailDraft({
            accessToken,
            subject: gmailDraftPreview.subject,
            body: gmailDraftPreview.body,
          });
          gmailDraftUrl = draft.url;
        } else {
          warnings.push('Gmail is not connected for this session. Draft text is shown below.');
        }
      } catch (err) {
        warnings.push(
          `Gmail draft creation paused: ${err instanceof Error ? err.message : 'Unknown error'}`,
        );
      }
    }

    // 3. Privacy guarantee: wipe all raw PCM audio & transcript chunks from RAM on finalize
    if (runtime) {
      runtime.audioBuffer.wipe();
      runtime.status = 'finalized';
      this.emitStatus(runtime);
    }

    await this.store.updateSession(sessionId, {
      status: 'finalized',
      endedAt: Date.now(),
      gmailDraftUrl,
    });

    return {
      notionTasks,
      gmailDraftUrl,
      gmailDraftPreview,
      sent: false,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }

  private ensureRuntime(sessionId: string): ActiveSessionRuntime {
    let runtime = this.runtimes.get(sessionId);
    if (!runtime) {
      runtime = {
        sessionId,
        audioBuffer: new SessionAudioBuffer({ windowMs: 3000, sampleRate: 16000 }),
        notesIndex: new NotesIndex(),
        listeners: new Set(),
        scribeRunning: false,
        transcribing: false,
        pendingWindows: [],
        status: 'idle',
        capturedCount: 0,
      };
      this.runtimes.set(sessionId, runtime);
    }
    return runtime;
  }

  private async drainAudioQueue(runtime: ActiveSessionRuntime): Promise<void> {
    if (runtime.transcribing) return;
    runtime.transcribing = true;
    try {
      while (runtime.pendingWindows.length > 0) {
        const nextWindow = runtime.pendingWindows.shift();
        if (!nextWindow) break;
        await this.processAudioWindow(runtime, nextWindow);
      }
    } finally {
      runtime.transcribing = false;
    }
  }

  private async processAudioWindow(runtime: ActiveSessionRuntime, pcm: Buffer): Promise<void> {
    if (!this.config.groqApiKey && !this.config.openaiApiKey) {
      this.emit(runtime, {
        type: 'error',
        code: 'stt_not_configured',
        message: 'Add a Groq or OpenAI key on the server to transcribe live audio.',
      });
      return;
    }

    try {
      const result = await transcribePcm(pcm, {
        groqApiKey: this.config.groqApiKey,
        openaiApiKey: this.config.openaiApiKey,
      });

      if (result.text.trim().length > 0) {
        const chunk = runtime.audioBuffer.addTranscript(result.text, 3000);
        this.emit(runtime, { type: 'transcript', chunk });
      }
    } catch (err) {
      this.emit(runtime, {
        type: 'error',
        code: 'stt_error',
        message: err instanceof Error ? err.message : 'Transcription failed.',
      });
    }
  }

  private startScribeLoop(runtime: ActiveSessionRuntime): void {
    if (runtime.scribeTimer) return;
    runtime.scribeTimer = setInterval(() => {
      void this.runScribeOnce(runtime);
    }, SCRIBE_INTERVAL_MS);
  }

  private stopScribeLoop(runtime: ActiveSessionRuntime): void {
    if (runtime.scribeTimer) {
      clearInterval(runtime.scribeTimer);
      runtime.scribeTimer = undefined;
    }
  }

  private async runScribeOnce(runtime: ActiveSessionRuntime): Promise<void> {
    if (runtime.scribeRunning) return;
    if (!this.config.geminiApiKey && !this.config.groqApiKey) return;

    const { text, latestChunkId } = runtime.audioBuffer.getNewTranscriptSince(runtime.lastScribeChunkId);
    if (!text.trim() || text.trim().length < 20) return;

    runtime.scribeRunning = true;
    try {
      const existing = await this.store.listCommitments(runtime.sessionId);
      const extracted = await extractCommitments({
        newTranscript: text,
        existingCommitments: existing,
        todayIso: new Date().toISOString().slice(0, 10),
        config: {
          geminiApiKey: this.config.geminiApiKey,
          groqApiKey: this.config.groqApiKey,
          geminiAnswerModel: this.config.geminiAnswerModel,
          geminiFastModel: this.config.geminiFastModel,
          groqAnswerModel: this.config.groqAnswerModel,
          groqFastModel: this.config.groqFastModel,
        },
      });

      runtime.lastScribeChunkId = latestChunkId;

      for (const item of extracted) {
        const saved = await this.store.addCommitment(runtime.sessionId, item);
        runtime.capturedCount += 1;
        this.emit(runtime, { type: 'commitment', commitment: saved });
      }

      if (extracted.length > 0) {
        this.emitStatus(runtime);
      }
    } catch (err) {
      this.emit(runtime, {
        type: 'error',
        code: 'scribe_error',
        message: err instanceof Error ? err.message : 'Could not scan for promises.',
      });
    } finally {
      runtime.scribeRunning = false;
    }
  }

  private emit(runtime: ActiveSessionRuntime, event: ServerEvent): void {
    for (const listener of runtime.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private emitStatus(runtime: ActiveSessionRuntime): void {
    this.emit(runtime, {
      type: 'status',
      listening: runtime.status === 'listening',
      captured: runtime.capturedCount,
      notesCount: runtime.notesIndex.getPageCount(),
      status: runtime.status,
    });
  }
}
