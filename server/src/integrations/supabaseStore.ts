import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  Commitment,
  CommitmentStatus,
  MeetingSession,
  SessionStatus,
} from '@second-chair/contracts';
import { decryptSecret, encryptSecret } from './crypto.js';

export interface StoredOAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  email?: string;
}

export interface PairingRecord {
  code: string;
  sessionId: string;
  linked: boolean;
  email?: string;
  expiresAt: number;
}

export type SessionUpdatePatch = Partial<
  Pick<
    MeetingSession,
    'status' | 'endedAt' | 'notesIndexedCount' | 'gmailConnected' | 'gmailEmail'
  >
> & {
  gmailDraftUrl?: string;
};

export type CommitmentUpdatePatch = Partial<Pick<Commitment, 'status' | 'notionUrl'>>;

export interface DataStoreOptions {
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  sessionSecret: string;
  sqlitePath?: string;
}

export interface DataStore {
  readonly backend: 'supabase' | 'sqlite';
  createSession(): Promise<MeetingSession>;
  getSession(id: string): Promise<MeetingSession | null>;
  updateSession(id: string, patch: SessionUpdatePatch): Promise<MeetingSession | null>;
  listRecentSessions(limit?: number): Promise<MeetingSession[]>;
  createPairingCode(sessionId: string, code: string, expiresAt: number): Promise<void>;
  getPairingCode(code: string): Promise<PairingRecord | null>;
  markPairingLinked(code: string, email?: string): Promise<void>;
  saveOAuthTokens(sessionId: string, tokens: StoredOAuthTokens): Promise<void>;
  getOAuthTokens(sessionId: string): Promise<StoredOAuthTokens | null>;
  addCommitment(sessionId: string, commitment: Commitment): Promise<Commitment>;
  listCommitments(sessionId: string): Promise<Commitment[]>;
  updateCommitment(
    sessionId: string,
    commitmentId: string,
    patch: CommitmentUpdatePatch,
  ): Promise<Commitment | null>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizePairingCode(code: string): string {
  return code.trim().toUpperCase();
}

export function clampLimit(limit?: number): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    return 20;
  }
  return Math.max(1, Math.min(Math.trunc(limit), 100));
}

export function parseStoredTokens(plaintext: string, fallbackEmail?: string | null, fallbackExpiresAt?: number): StoredOAuthTokens {
  const parsed = JSON.parse(plaintext) as Partial<StoredOAuthTokens>;
  if (!parsed || typeof parsed.accessToken !== 'string' || parsed.accessToken.length === 0) {
    throw new Error('Decrypted OAuth token payload is missing an access token.');
  }

  return {
    accessToken: parsed.accessToken,
    ...(typeof parsed.refreshToken === 'string' && parsed.refreshToken.length > 0
      ? { refreshToken: parsed.refreshToken }
      : {}),
    ...(typeof parsed.expiresAt === 'number'
      ? { expiresAt: parsed.expiresAt }
      : fallbackExpiresAt !== undefined
        ? { expiresAt: fallbackExpiresAt }
        : {}),
    ...(typeof parsed.email === 'string' && parsed.email.length > 0
      ? { email: parsed.email }
      : fallbackEmail
        ? { email: fallbackEmail }
        : {}),
  };
}

interface SupabaseSessionRow {
  id: string;
  status: SessionStatus;
  started_at: string;
  ended_at: string | null;
  notes_indexed_count: number;
  gmail_email: string | null;
}

interface SupabasePairingRow {
  code: string;
  session_id: string;
  linked: boolean;
  gmail_email: string | null;
  expires_at: string;
}

interface SupabaseOAuthRow {
  session_id: string;
  account_email: string | null;
  encrypted_payload: string;
  iv: string;
  auth_tag: string;
  expires_at: string | null;
}

interface SupabaseCommitmentRow {
  id: string;
  session_id: string;
  text: string;
  owner: string;
  due: string | null;
  evidence: string;
  status: CommitmentStatus;
  notion_url: string | null;
}

function isInvalidUuidError(error: { code?: string } | null): boolean {
  return error?.code === '22P02';
}

function mapSupabaseCommitment(row: SupabaseCommitmentRow): Commitment {
  return {
    id: row.id,
    text: row.text,
    owner: row.owner,
    ...(row.due ? { due: row.due } : {}),
    evidence: row.evidence,
    status: row.status,
    ...(row.notion_url ? { notionUrl: row.notion_url } : {}),
  };
}

export class SupabaseDataStore implements DataStore {
  public readonly backend = 'supabase' as const;
  private readonly client: SupabaseClient;
  private readonly sessionSecret: string;

  constructor(supabaseUrl: string, supabaseServiceRoleKey: string, sessionSecret: string) {
    this.client = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    this.sessionSecret = sessionSecret;
  }

  async createSession(): Promise<MeetingSession> {
    const { data, error } = await this.client
      .from('sessions')
      .insert({
        status: 'idle',
        notes_indexed_count: 0,
      })
      .select('id, status, started_at, ended_at, notes_indexed_count, gmail_email')
      .single();

    if (error || !data) {
      throw new Error(`Failed to create session in Supabase: ${error?.message ?? 'no row returned'}`);
    }

    const row = data as SupabaseSessionRow;
    return {
      id: row.id,
      status: row.status,
      startedAt: Date.parse(row.started_at),
      ...(row.ended_at ? { endedAt: Date.parse(row.ended_at) } : {}),
      notesIndexedCount: row.notes_indexed_count,
      gmailConnected: Boolean(row.gmail_email),
      ...(row.gmail_email ? { gmailEmail: row.gmail_email } : {}),
      capturedCount: 0,
    };
  }

  async getSession(id: string): Promise<MeetingSession | null> {
    const { data, error } = await this.client
      .from('sessions')
      .select('id, status, started_at, ended_at, notes_indexed_count, gmail_email')
      .eq('id', id)
      .maybeSingle();

    if (isInvalidUuidError(error)) {
      return null;
    }
    if (error) {
      throw new Error(`Failed to load session from Supabase: ${error.message}`);
    }
    if (!data) {
      return null;
    }

    const row = data as SupabaseSessionRow;

    const [commitmentsCountResult, tokenResult] = await Promise.all([
      this.client
        .from('commitments')
        .select('id', { count: 'exact', head: true })
        .eq('session_id', id),
      this.client
        .from('oauth_tokens')
        .select('session_id, account_email')
        .eq('session_id', id)
        .maybeSingle(),
    ]);

    if (commitmentsCountResult.error) {
      throw new Error(
        `Failed to count session commitments in Supabase: ${commitmentsCountResult.error.message}`,
      );
    }
    if (tokenResult.error) {
      throw new Error(
        `Failed to inspect session OAuth state in Supabase: ${tokenResult.error.message}`,
      );
    }

    const tokenRow = tokenResult.data as { session_id: string; account_email: string | null } | null;
    const gmailEmail = row.gmail_email ?? tokenRow?.account_email ?? undefined;

    return {
      id: row.id,
      status: row.status,
      startedAt: Date.parse(row.started_at),
      ...(row.ended_at ? { endedAt: Date.parse(row.ended_at) } : {}),
      notesIndexedCount: row.notes_indexed_count,
      gmailConnected: Boolean(tokenRow || gmailEmail),
      ...(gmailEmail ? { gmailEmail } : {}),
      capturedCount: commitmentsCountResult.count ?? 0,
    };
  }

  async updateSession(id: string, patch: SessionUpdatePatch): Promise<MeetingSession | null> {
    const updates: Record<string, unknown> = {};

    if (patch.status !== undefined) {
      updates.status = patch.status;
    }
    if (patch.endedAt !== undefined) {
      updates.ended_at = new Date(patch.endedAt).toISOString();
    }
    if (patch.notesIndexedCount !== undefined) {
      updates.notes_indexed_count = patch.notesIndexedCount;
    }
    if (patch.gmailEmail !== undefined) {
      updates.gmail_email = patch.gmailEmail;
    } else if (patch.gmailConnected === false) {
      updates.gmail_email = null;
    }
    if (patch.gmailDraftUrl !== undefined) {
      updates.gmail_draft_url = patch.gmailDraftUrl;
    }

    if (Object.keys(updates).length > 0) {
      const { data, error } = await this.client
        .from('sessions')
        .update(updates)
        .eq('id', id)
        .select('id')
        .maybeSingle();

      if (isInvalidUuidError(error)) {
        return null;
      }
      if (error) {
        throw new Error(`Failed to update session in Supabase: ${error.message}`);
      }
      if (!data) {
        return null;
      }
    }

    const session = await this.getSession(id);
    if (!session) {
      return null;
    }

    if (patch.gmailConnected !== undefined) {
      return {
        ...session,
        gmailConnected: patch.gmailConnected,
      };
    }

    return session;
  }

  async listRecentSessions(limit = 20): Promise<MeetingSession[]> {
    const safeLimit = clampLimit(limit);

    const { data, error } = await this.client
      .from('sessions')
      .select('id, status, started_at, ended_at, notes_indexed_count, gmail_email')
      .order('started_at', { ascending: false })
      .limit(safeLimit);

    if (error) {
      throw new Error(`Failed to list sessions from Supabase: ${error.message}`);
    }

    const rows = (data ?? []) as SupabaseSessionRow[];
    if (rows.length === 0) {
      return [];
    }

    const sessionIds = rows.map((row) => row.id);

    const [commitmentsResult, tokensResult] = await Promise.all([
      this.client.from('commitments').select('session_id').in('session_id', sessionIds),
      this.client
        .from('oauth_tokens')
        .select('session_id, account_email')
        .in('session_id', sessionIds),
    ]);

    if (commitmentsResult.error) {
      throw new Error(
        `Failed to load commitment counts from Supabase: ${commitmentsResult.error.message}`,
      );
    }
    if (tokensResult.error) {
      throw new Error(`Failed to load OAuth status from Supabase: ${tokensResult.error.message}`);
    }

    const countBySession = new Map<string, number>();
    for (const item of (commitmentsResult.data ?? []) as { session_id: string }[]) {
      countBySession.set(item.session_id, (countBySession.get(item.session_id) ?? 0) + 1);
    }

    const tokenBySession = new Map<string, string | null>();
    for (const item of (tokensResult.data ?? []) as {
      session_id: string;
      account_email: string | null;
    }[]) {
      tokenBySession.set(item.session_id, item.account_email);
    }

    return rows.map((row) => {
      const hasToken = tokenBySession.has(row.id);
      const gmailEmail = row.gmail_email ?? tokenBySession.get(row.id) ?? undefined;
      return {
        id: row.id,
        status: row.status,
        startedAt: Date.parse(row.started_at),
        ...(row.ended_at ? { endedAt: Date.parse(row.ended_at) } : {}),
        notesIndexedCount: row.notes_indexed_count,
        gmailConnected: Boolean(hasToken || gmailEmail),
        ...(gmailEmail ? { gmailEmail } : {}),
        capturedCount: countBySession.get(row.id) ?? 0,
      };
    });
  }

  async createPairingCode(sessionId: string, code: string, expiresAt: number): Promise<void> {
    const normalizedCode = normalizePairingCode(code);
    const { error } = await this.client.from('pairing_codes').upsert(
      {
        code: normalizedCode,
        session_id: sessionId,
        linked: false,
        gmail_email: null,
        expires_at: new Date(expiresAt).toISOString(),
      },
      { onConflict: 'code' },
    );

    if (error) {
      throw new Error(`Failed to store pairing code in Supabase: ${error.message}`);
    }
  }

  async getPairingCode(code: string): Promise<PairingRecord | null> {
    const normalizedCode = normalizePairingCode(code);
    const { data, error } = await this.client
      .from('pairing_codes')
      .select('code, session_id, linked, gmail_email, expires_at')
      .eq('code', normalizedCode)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to fetch pairing code from Supabase: ${error.message}`);
    }
    if (!data) {
      return null;
    }

    const row = data as SupabasePairingRow;
    return {
      code: row.code,
      sessionId: row.session_id,
      linked: row.linked,
      ...(row.gmail_email ? { email: row.gmail_email } : {}),
      expiresAt: Date.parse(row.expires_at),
    };
  }

  async markPairingLinked(code: string, email?: string): Promise<void> {
    const normalizedCode = normalizePairingCode(code);
    const updates: Record<string, unknown> = { linked: true };
    if (email !== undefined) {
      updates.gmail_email = email;
    }

    const { error } = await this.client
      .from('pairing_codes')
      .update(updates)
      .eq('code', normalizedCode);

    if (error) {
      throw new Error(`Failed to mark pairing code linked in Supabase: ${error.message}`);
    }
  }

  async saveOAuthTokens(sessionId: string, tokens: StoredOAuthTokens): Promise<void> {
    const encrypted = encryptSecret(JSON.stringify(tokens), this.sessionSecret);

    const { error } = await this.client.from('oauth_tokens').upsert(
      {
        session_id: sessionId,
        provider: 'google',
        account_email: tokens.email ?? null,
        encrypted_payload: encrypted.encryptedPayload,
        iv: encrypted.iv,
        auth_tag: encrypted.authTag,
        expires_at: tokens.expiresAt ? new Date(tokens.expiresAt).toISOString() : null,
      },
      { onConflict: 'session_id' },
    );

    if (error) {
      throw new Error(`Failed to save OAuth tokens in Supabase: ${error.message}`);
    }

    if (tokens.email) {
      const { error: sessionError } = await this.client
        .from('sessions')
        .update({ gmail_email: tokens.email })
        .eq('id', sessionId);

      if (sessionError) {
        throw new Error(`Failed to update session Gmail email in Supabase: ${sessionError.message}`);
      }
    }
  }

  async getOAuthTokens(sessionId: string): Promise<StoredOAuthTokens | null> {
    const { data, error } = await this.client
      .from('oauth_tokens')
      .select('session_id, account_email, encrypted_payload, iv, auth_tag, expires_at')
      .eq('session_id', sessionId)
      .maybeSingle();

    if (isInvalidUuidError(error)) {
      return null;
    }
    if (error) {
      throw new Error(`Failed to load OAuth tokens from Supabase: ${error.message}`);
    }
    if (!data) {
      return null;
    }

    const row = data as SupabaseOAuthRow;
    const plaintext = decryptSecret(
      {
        encryptedPayload: row.encrypted_payload,
        iv: row.iv,
        authTag: row.auth_tag,
      },
      this.sessionSecret,
    );

    return parseStoredTokens(
      plaintext,
      row.account_email,
      row.expires_at ? Date.parse(row.expires_at) : undefined,
    );
  }

  async addCommitment(sessionId: string, commitment: Commitment): Promise<Commitment> {
    const id = UUID_PATTERN.test(commitment.id) ? commitment.id : randomUUID();

    const { data, error } = await this.client
      .from('commitments')
      .insert({
        id,
        session_id: sessionId,
        text: commitment.text,
        owner: commitment.owner,
        due: commitment.due ?? null,
        evidence: commitment.evidence,
        status: commitment.status,
        notion_url: commitment.notionUrl ?? null,
      })
      .select('id, session_id, text, owner, due, evidence, status, notion_url')
      .single();

    if (error || !data) {
      throw new Error(`Failed to save commitment in Supabase: ${error?.message ?? 'no row returned'}`);
    }

    return mapSupabaseCommitment(data as SupabaseCommitmentRow);
  }

  async listCommitments(sessionId: string): Promise<Commitment[]> {
    const { data, error } = await this.client
      .from('commitments')
      .select('id, session_id, text, owner, due, evidence, status, notion_url')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: true });

    if (isInvalidUuidError(error)) {
      return [];
    }
    if (error) {
      throw new Error(`Failed to list commitments from Supabase: ${error.message}`);
    }

    return ((data ?? []) as SupabaseCommitmentRow[]).map(mapSupabaseCommitment);
  }

  async updateCommitment(
    sessionId: string,
    commitmentId: string,
    patch: CommitmentUpdatePatch,
  ): Promise<Commitment | null> {
    const updates: Record<string, unknown> = {};
    if (patch.status !== undefined) {
      updates.status = patch.status;
    }
    if (patch.notionUrl !== undefined) {
      updates.notion_url = patch.notionUrl;
    }

    if (Object.keys(updates).length === 0) {
      const { data, error } = await this.client
        .from('commitments')
        .select('id, session_id, text, owner, due, evidence, status, notion_url')
        .eq('id', commitmentId)
        .eq('session_id', sessionId)
        .maybeSingle();

      if (isInvalidUuidError(error)) {
        return null;
      }
      if (error) {
        throw new Error(`Failed to fetch commitment from Supabase: ${error.message}`);
      }
      return data ? mapSupabaseCommitment(data as SupabaseCommitmentRow) : null;
    }

    const { data, error } = await this.client
      .from('commitments')
      .update(updates)
      .eq('id', commitmentId)
      .eq('session_id', sessionId)
      .select('id, session_id, text, owner, due, evidence, status, notion_url')
      .maybeSingle();

    if (isInvalidUuidError(error)) {
      return null;
    }
    if (error) {
      throw new Error(`Failed to update commitment in Supabase: ${error.message}`);
    }

    return data ? mapSupabaseCommitment(data as SupabaseCommitmentRow) : null;
  }
}
