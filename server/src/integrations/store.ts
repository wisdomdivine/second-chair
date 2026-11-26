import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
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

function normalizePairingCode(code: string): string {
  return code.trim().toUpperCase();
}

function clampLimit(limit?: number): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    return 20;
  }
  return Math.max(1, Math.min(Math.trunc(limit), 100));
}

function parseStoredTokens(plaintext: string, fallbackEmail?: string | null, fallbackExpiresAt?: number): StoredOAuthTokens {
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

class SupabaseDataStore implements DataStore {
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

interface SqliteSessionRow {
  id: string;
  status: SessionStatus;
  started_at: number;
  ended_at: number | null;
  notes_indexed_count: number;
  gmail_connected: number;
  gmail_email: string | null;
  oauth_exists: number;
  oauth_email: string | null;
  captured_count: number;
}

interface SqlitePairingRow {
  code: string;
  session_id: string;
  linked: number;
  gmail_email: string | null;
  expires_at: number;
}

interface SqliteOAuthRow {
  account_email: string | null;
  encrypted_payload: string;
  iv: string;
  auth_tag: string;
  expires_at: number | null;
}

interface SqliteCommitmentRow {
  id: string;
  text: string;
  owner: string;
  due: string | null;
  evidence: string;
  status: CommitmentStatus;
  notion_url: string | null;
}

function mapSqliteSession(row: SqliteSessionRow): MeetingSession {
  const gmailEmail = row.gmail_email ?? row.oauth_email ?? undefined;
  const gmailConnected =
    row.gmail_connected === 1 || row.oauth_exists > 0 || Boolean(gmailEmail);

  return {
    id: row.id,
    status: row.status,
    startedAt: Number(row.started_at),
    ...(row.ended_at !== null ? { endedAt: Number(row.ended_at) } : {}),
    notesIndexedCount: Number(row.notes_indexed_count),
    gmailConnected,
    ...(gmailEmail ? { gmailEmail } : {}),
    capturedCount: Number(row.captured_count),
  };
}

function mapSqliteCommitment(row: SqliteCommitmentRow): Commitment {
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

class SqliteDataStore implements DataStore {
  public readonly backend = 'sqlite' as const;
  private readonly db: DatabaseSync;
  private readonly sessionSecret: string;

  constructor(sqlitePath: string, sessionSecret: string) {
    this.sessionSecret = sessionSecret;

    if (sqlitePath !== ':memory:') {
      mkdirSync(path.dirname(sqlitePath), { recursive: true });
    }

    this.db = new DatabaseSync(sqlitePath, {
      enableForeignKeyConstraints: true,
      timeout: 5000,
    });

    if (sqlitePath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');

    this.initializeSchema();
  }

  private initializeSchema(): void {
    // Privacy guarantee: never create tables or columns for audio or raw transcripts.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'idle'
          CHECK (status IN ('idle', 'listening', 'reviewing', 'finalized')),
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        notes_indexed_count INTEGER NOT NULL DEFAULT 0,
        gmail_connected INTEGER NOT NULL DEFAULT 0,
        gmail_email TEXT,
        gmail_draft_url TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pairing_codes (
        code TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        linked INTEGER NOT NULL DEFAULT 0,
        gmail_email TEXT,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pairing_codes_session_id
        ON pairing_codes(session_id);
      CREATE INDEX IF NOT EXISTS idx_pairing_codes_expires_at
        ON pairing_codes(expires_at);

      CREATE TABLE IF NOT EXISTS oauth_tokens (
        session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
        provider TEXT NOT NULL DEFAULT 'google',
        account_email TEXT,
        encrypted_payload TEXT NOT NULL,
        iv TEXT NOT NULL,
        auth_tag TEXT NOT NULL,
        expires_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS commitments (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        owner TEXT NOT NULL DEFAULT 'me',
        due TEXT,
        evidence TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'approved', 'skipped', 'created')),
        notion_url TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_commitments_session_id
        ON commitments(session_id);
    `);
  }

  async createSession(): Promise<MeetingSession> {
    const id = randomUUID();
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO sessions (
          id, status, started_at, notes_indexed_count, gmail_connected, created_at, updated_at
        ) VALUES (?, 'idle', ?, 0, 0, ?, ?)`,
      )
      .run(id, now, now, now);

    return {
      id,
      status: 'idle',
      startedAt: now,
      notesIndexedCount: 0,
      gmailConnected: false,
      capturedCount: 0,
    };
  }

  async getSession(id: string): Promise<MeetingSession | null> {
    const row = this.db
      .prepare(
        `SELECT
          s.id,
          s.status,
          s.started_at,
          s.ended_at,
          s.notes_indexed_count,
          s.gmail_connected,
          s.gmail_email,
          (SELECT COUNT(*) FROM oauth_tokens ot WHERE ot.session_id = s.id) AS oauth_exists,
          (SELECT ot.account_email FROM oauth_tokens ot WHERE ot.session_id = s.id) AS oauth_email,
          (SELECT COUNT(*) FROM commitments c WHERE c.session_id = s.id) AS captured_count
        FROM sessions s
        WHERE s.id = ?`,
      )
      .get(id) as SqliteSessionRow | undefined;

    return row ? mapSqliteSession(row) : null;
  }

  async updateSession(id: string, patch: SessionUpdatePatch): Promise<MeetingSession | null> {
    const existing = await this.getSession(id);
    if (!existing) {
      return null;
    }

    const assignments: string[] = [];
    const values: SQLInputValue[] = [];

    if (patch.status !== undefined) {
      assignments.push('status = ?');
      values.push(patch.status);
    }
    if (patch.endedAt !== undefined) {
      assignments.push('ended_at = ?');
      values.push(patch.endedAt);
    }
    if (patch.notesIndexedCount !== undefined) {
      assignments.push('notes_indexed_count = ?');
      values.push(patch.notesIndexedCount);
    }
    if (patch.gmailConnected !== undefined) {
      assignments.push('gmail_connected = ?');
      values.push(patch.gmailConnected ? 1 : 0);
      if (patch.gmailConnected === false && patch.gmailEmail === undefined) {
        assignments.push('gmail_email = NULL');
      }
    }
    if (patch.gmailEmail !== undefined) {
      assignments.push('gmail_email = ?');
      values.push(patch.gmailEmail);
      if (patch.gmailConnected === undefined) {
        assignments.push('gmail_connected = 1');
      }
    }
    if (patch.gmailDraftUrl !== undefined) {
      assignments.push('gmail_draft_url = ?');
      values.push(patch.gmailDraftUrl);
    }

    if (assignments.length > 0) {
      assignments.push('updated_at = ?');
      values.push(Date.now());
      values.push(id);

      this.db
        .prepare(`UPDATE sessions SET ${assignments.join(', ')} WHERE id = ?`)
        .run(...values);
    }

    const updated = await this.getSession(id);
    if (!updated) {
      return null;
    }
    if (patch.gmailConnected !== undefined) {
      return {
        ...updated,
        gmailConnected: patch.gmailConnected,
      };
    }
    return updated;
  }

  async listRecentSessions(limit = 20): Promise<MeetingSession[]> {
    const safeLimit = clampLimit(limit);

    const rows = this.db
      .prepare(
        `SELECT
          s.id,
          s.status,
          s.started_at,
          s.ended_at,
          s.notes_indexed_count,
          s.gmail_connected,
          s.gmail_email,
          (SELECT COUNT(*) FROM oauth_tokens ot WHERE ot.session_id = s.id) AS oauth_exists,
          (SELECT ot.account_email FROM oauth_tokens ot WHERE ot.session_id = s.id) AS oauth_email,
          (SELECT COUNT(*) FROM commitments c WHERE c.session_id = s.id) AS captured_count
        FROM sessions s
        ORDER BY s.started_at DESC, s.rowid DESC
        LIMIT ?`,
      )
      .all(safeLimit) as unknown as SqliteSessionRow[];

    return rows.map(mapSqliteSession);
  }

  async createPairingCode(sessionId: string, code: string, expiresAt: number): Promise<void> {
    const normalizedCode = normalizePairingCode(code);
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO pairing_codes (code, session_id, linked, gmail_email, expires_at, created_at)
        VALUES (?, ?, 0, NULL, ?, ?)
        ON CONFLICT(code) DO UPDATE SET
          session_id = excluded.session_id,
          linked = 0,
          gmail_email = NULL,
          expires_at = excluded.expires_at,
          created_at = excluded.created_at`,
      )
      .run(normalizedCode, sessionId, expiresAt, now);
  }

  async getPairingCode(code: string): Promise<PairingRecord | null> {
    const normalizedCode = normalizePairingCode(code);
    const row = this.db
      .prepare(
        `SELECT code, session_id, linked, gmail_email, expires_at
        FROM pairing_codes
        WHERE code = ?`,
      )
      .get(normalizedCode) as SqlitePairingRow | undefined;

    if (!row) {
      return null;
    }

    return {
      code: row.code,
      sessionId: row.session_id,
      linked: row.linked === 1,
      ...(row.gmail_email ? { email: row.gmail_email } : {}),
      expiresAt: Number(row.expires_at),
    };
  }

  async markPairingLinked(code: string, email?: string): Promise<void> {
    const normalizedCode = normalizePairingCode(code);
    if (email !== undefined) {
      this.db
        .prepare('UPDATE pairing_codes SET linked = 1, gmail_email = ? WHERE code = ?')
        .run(email, normalizedCode);
    } else {
      this.db
        .prepare('UPDATE pairing_codes SET linked = 1 WHERE code = ?')
        .run(normalizedCode);
    }
  }

  async saveOAuthTokens(sessionId: string, tokens: StoredOAuthTokens): Promise<void> {
    const encrypted = encryptSecret(JSON.stringify(tokens), this.sessionSecret);
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO oauth_tokens (
          session_id, provider, account_email, encrypted_payload, iv, auth_tag, expires_at, created_at, updated_at
        ) VALUES (?, 'google', ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          account_email = excluded.account_email,
          encrypted_payload = excluded.encrypted_payload,
          iv = excluded.iv,
          auth_tag = excluded.auth_tag,
          expires_at = excluded.expires_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        sessionId,
        tokens.email ?? null,
        encrypted.encryptedPayload,
        encrypted.iv,
        encrypted.authTag,
        tokens.expiresAt ?? null,
        now,
        now,
      );

    if (tokens.email) {
      this.db
        .prepare(
          'UPDATE sessions SET gmail_connected = 1, gmail_email = ?, updated_at = ? WHERE id = ?',
        )
        .run(tokens.email, now, sessionId);
    } else {
      this.db
        .prepare('UPDATE sessions SET gmail_connected = 1, updated_at = ? WHERE id = ?')
        .run(now, sessionId);
    }
  }

  async getOAuthTokens(sessionId: string): Promise<StoredOAuthTokens | null> {
    const row = this.db
      .prepare(
        `SELECT account_email, encrypted_payload, iv, auth_tag, expires_at
        FROM oauth_tokens
        WHERE session_id = ?`,
      )
      .get(sessionId) as SqliteOAuthRow | undefined;

    if (!row) {
      return null;
    }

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
      row.expires_at !== null ? Number(row.expires_at) : undefined,
    );
  }

  async addCommitment(sessionId: string, commitment: Commitment): Promise<Commitment> {
    const id = commitment.id && commitment.id.trim().length > 0 ? commitment.id : randomUUID();
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO commitments (
          id, session_id, text, owner, due, evidence, status, notion_url, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        sessionId,
        commitment.text,
        commitment.owner,
        commitment.due ?? null,
        commitment.evidence,
        commitment.status,
        commitment.notionUrl ?? null,
        now,
        now,
      );

    return {
      id,
      text: commitment.text,
      owner: commitment.owner,
      ...(commitment.due ? { due: commitment.due } : {}),
      evidence: commitment.evidence,
      status: commitment.status,
      ...(commitment.notionUrl ? { notionUrl: commitment.notionUrl } : {}),
    };
  }

  async listCommitments(sessionId: string): Promise<Commitment[]> {
    const rows = this.db
      .prepare(
        `SELECT id, text, owner, due, evidence, status, notion_url
        FROM commitments
        WHERE session_id = ?
        ORDER BY created_at ASC, rowid ASC`,
      )
      .all(sessionId) as unknown as SqliteCommitmentRow[];

    return rows.map(mapSqliteCommitment);
  }

  async updateCommitment(
    sessionId: string,
    commitmentId: string,
    patch: CommitmentUpdatePatch,
  ): Promise<Commitment | null> {
    const existing = this.db
      .prepare(
        `SELECT id, text, owner, due, evidence, status, notion_url
        FROM commitments
        WHERE id = ? AND session_id = ?`,
      )
      .get(commitmentId, sessionId) as SqliteCommitmentRow | undefined;

    if (!existing) {
      return null;
    }

    const assignments: string[] = [];
    const values: SQLInputValue[] = [];

    if (patch.status !== undefined) {
      assignments.push('status = ?');
      values.push(patch.status);
    }
    if (patch.notionUrl !== undefined) {
      assignments.push('notion_url = ?');
      values.push(patch.notionUrl);
    }

    if (assignments.length > 0) {
      assignments.push('updated_at = ?');
      values.push(Date.now());
      values.push(commitmentId, sessionId);

      this.db
        .prepare(
          `UPDATE commitments SET ${assignments.join(', ')} WHERE id = ? AND session_id = ?`,
        )
        .run(...values);
    }

    const updated = this.db
      .prepare(
        `SELECT id, text, owner, due, evidence, status, notion_url
        FROM commitments
        WHERE id = ? AND session_id = ?`,
      )
      .get(commitmentId, sessionId) as SqliteCommitmentRow | undefined;

    return updated ? mapSqliteCommitment(updated) : null;
  }
}

export function createDataStore(options: DataStoreOptions): DataStore {
  if (!options.sessionSecret || options.sessionSecret.trim().length === 0) {
    throw new Error('DataStore requires a non-empty sessionSecret for encrypting OAuth tokens.');
  }

  const supabaseUrl = options.supabaseUrl?.trim();
  const supabaseServiceRoleKey = options.supabaseServiceRoleKey?.trim();

  if (supabaseUrl && supabaseServiceRoleKey) {
    return new SupabaseDataStore(supabaseUrl, supabaseServiceRoleKey, options.sessionSecret);
  }

  const sqlitePath =
    options.sqlitePath?.trim() || path.resolve(process.cwd(), 'data', 'second-chair.sqlite');
  return new SqliteDataStore(sqlitePath, options.sessionSecret);
}
