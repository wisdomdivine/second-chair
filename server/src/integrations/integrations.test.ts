import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Commitment } from '@second-chair/contracts';
import { decryptSecret, encryptSecret } from './crypto.js';
import {
  buildGoogleAuthUrl,
  createGmailDraft,
  encodeRawDraftEmail,
  exchangeGoogleCode,
  generatePairingCode,
  refreshGoogleAccessToken,
  signOAuthState,
  verifyOAuthState,
} from './google.js';
import {
  clearNotionSchemaCache,
  createNotionTask,
  fetchWorkspaceNotes,
} from './notion.js';
import { createDataStore } from './store.js';

const TEST_SECRET = 'second-chair-test-secret-key-2026-32-bytes';

afterEach(() => {
  vi.restoreAllMocks();
  clearNotionSchemaCache();
});

describe('crypto (AES-256-GCM)', () => {
  it('encrypts and decrypts UTF-8 payloads with unique IVs', () => {
    const plaintext = JSON.stringify({
      accessToken: 'ya29.token-abc',
      refreshToken: '1//refresh-xyz',
      email: 'alex@example.com',
      note: 'Café résumé 日本語',
    });

    const blobA = encryptSecret(plaintext, TEST_SECRET);
    const blobB = encryptSecret(plaintext, TEST_SECRET);

    expect(blobA.iv).not.toBe(blobB.iv);
    expect(blobA.encryptedPayload).not.toBe(blobB.encryptedPayload);
    expect(Buffer.from(blobA.iv, 'base64').length).toBe(12);
    expect(Buffer.from(blobA.authTag, 'base64').length).toBe(16);

    expect(decryptSecret(blobA, TEST_SECRET)).toBe(plaintext);
    expect(decryptSecret(blobB, TEST_SECRET)).toBe(plaintext);
  });

  it('detects tampering in ciphertext, IV, auth tag, and wrong secret key', () => {
    const blob = encryptSecret('sensitive-oauth-token', TEST_SECRET);

    const flippedPayload = Buffer.from(blob.encryptedPayload, 'base64');
    flippedPayload[0] ^= 0xff;
    expect(() =>
      decryptSecret({ ...blob, encryptedPayload: flippedPayload.toString('base64') }, TEST_SECRET),
    ).toThrow();

    const flippedIv = Buffer.from(blob.iv, 'base64');
    flippedIv[0] ^= 0xff;
    expect(() =>
      decryptSecret({ ...blob, iv: flippedIv.toString('base64') }, TEST_SECRET),
    ).toThrow();

    const flippedTag = Buffer.from(blob.authTag, 'base64');
    flippedTag[0] ^= 0xff;
    expect(() =>
      decryptSecret({ ...blob, authTag: flippedTag.toString('base64') }, TEST_SECRET),
    ).toThrow();

    expect(() => decryptSecret(blob, 'wrong-secret-key')).toThrow();
    expect(() =>
      decryptSecret({ ...blob, authTag: Buffer.alloc(8).toString('base64') }, TEST_SECRET),
    ).toThrow(/authentication tag length/);
    expect(() => encryptSecret('hello', '   ')).toThrow(/non-empty/);
  });
});

describe('google helpers and OAuth safety', () => {
  it('generates 6-character unambiguous uppercase pairing codes', () => {
    const allowedPattern = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
    const generated = new Set<string>();

    for (let i = 0; i < 60; i += 1) {
      const code = generatePairingCode();
      expect(code).toMatch(allowedPattern);
      expect(code).not.toMatch(/[01IO]/);
      generated.add(code);
    }

    expect(generated.size).toBeGreaterThan(50);
  });

  it('signs and verifies OAuth state using HMAC-SHA256 and rejects tampering', () => {
    const state = signOAuthState('ab23cd', TEST_SECRET);
    expect(verifyOAuthState(state, TEST_SECRET)).toBe('AB23CD');

    const [payload, sig] = state.split('.');
    const tamperedSig = `${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
    expect(verifyOAuthState(`${payload}.${tamperedSig}`, TEST_SECRET)).toBeNull();

    const tamperedPayload = Buffer.from('ZZ99ZZ', 'utf8').toString('base64url');
    expect(verifyOAuthState(`${tamperedPayload}.${sig}`, TEST_SECRET)).toBeNull();
    expect(verifyOAuthState(state, 'different-secret')).toBeNull();
    expect(verifyOAuthState('not-a-valid-state', TEST_SECRET)).toBeNull();
    expect(verifyOAuthState('', TEST_SECRET)).toBeNull();
  });

  it('builds Google OAuth URL requesting gmail.compose and userinfo.email only', () => {
    const authUrl = buildGoogleAuthUrl(
      {
        clientId: '12345.apps.googleusercontent.com',
        publicUrl: 'https://secondchair.example.com/',
        sessionSecret: TEST_SECRET,
      },
      'K7M2P9',
    );

    const parsed = new URL(authUrl);
    expect(parsed.origin + parsed.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(parsed.searchParams.get('client_id')).toBe('12345.apps.googleusercontent.com');
    expect(parsed.searchParams.get('redirect_uri')).toBe(
      'https://secondchair.example.com/auth/google/callback',
    );

    const scopes = (parsed.searchParams.get('scope') ?? '').split(' ');
    expect(scopes).toEqual([
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/userinfo.email',
    ]);
    expect(authUrl).not.toContain('gmail.send');
    expect(parsed.searchParams.get('include_granted_scopes')).toBe('false');

    const state = parsed.searchParams.get('state') ?? '';
    expect(verifyOAuthState(state, TEST_SECRET)).toBe('K7M2P9');

    expect(() =>
      buildGoogleAuthUrl(
        { publicUrl: 'https://secondchair.example.com', sessionSecret: TEST_SECRET },
        'K7M2P9',
      ),
    ).toThrow(/client ID/i);
  });

  it('encodes RFC 2822 UTF-8 MIME messages as base64url and strips header injection', () => {
    const raw = encodeRawDraftEmail({
      to: 'team@example.com\r\nBcc: evil@example.com',
      subject: 'Meeting recap',
      body: 'Hi team,\n\nI will send the deck Friday.\nThanks, Café',
    });

    expect(raw).not.toMatch(/[+/=]/);
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');

    expect(decoded).toContain('To: team@example.com Bcc: evil@example.com\r\n');
    expect(decoded).not.toContain('\r\nBcc: evil@example.com\r\n');
    expect(decoded).toContain('Subject: Meeting recap\r\n');
    expect(decoded).toContain('MIME-Version: 1.0\r\n');
    expect(decoded).toContain('Content-Type: text/plain; charset="UTF-8"\r\n');
    expect(decoded).toContain('\r\n\r\nHi team,\r\n\r\nI will send the deck Friday.\r\nThanks, Café');

    const utf8SubjectRaw = encodeRawDraftEmail({
      subject: 'Résumé follow up',
      body: 'Hello',
    });
    const decodedUtf8 = Buffer.from(utf8SubjectRaw, 'base64url').toString('utf8');
    expect(decodedUtf8).toContain('Subject: =?UTF-8?B?');
  });

  it('exchanges auth codes, refreshes tokens, and creates Gmail drafts via live endpoints', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'access-123',
            refresh_token: 'refresh-456',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ email: 'founder@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'access-refreshed', expires_in: 1800 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'draft-789' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    const googleConfig = {
      clientId: 'cid',
      clientSecret: 'csecret',
      publicUrl: 'https://app.example.com',
      sessionSecret: TEST_SECRET,
    };

    const tokens = await exchangeGoogleCode(googleConfig, 'code-abc');
    expect(tokens.accessToken).toBe('access-123');
    expect(tokens.refreshToken).toBe('refresh-456');
    expect(tokens.email).toBe('founder@example.com');
    expect(tokens.expiresAt).toBeGreaterThan(Date.now());

    const refreshed = await refreshGoogleAccessToken(googleConfig, 'refresh-456');
    expect(refreshed.accessToken).toBe('access-refreshed');
    expect(refreshed.expiresAt).toBeGreaterThan(Date.now());

    const draft = await createGmailDraft({
      accessToken: refreshed.accessToken,
      subject: 'Follow up',
      body: 'Attached the slides.',
      to: 'client@example.com',
    });
    expect(draft).toEqual({
      draftId: 'draft-789',
      url: 'https://mail.google.com/mail/u/0/#drafts',
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
    );
  });
});

describe('DataStore (node:sqlite :memory: lifecycle)', () => {
  it('supports full session, pairing, encrypted OAuth, and commitment CRUD', async () => {
    const store = createDataStore({
      sessionSecret: TEST_SECRET,
      sqlitePath: ':memory:',
    });

    expect(store.backend).toBe('sqlite');

    const session1 = await store.createSession();
    expect(session1.status).toBe('idle');
    expect(session1.gmailConnected).toBe(false);
    expect(session1.capturedCount).toBe(0);
    expect(session1.notesIndexedCount).toBe(0);

    expect(await store.getSession('does-not-exist')).toBeNull();
    expect(await store.updateSession('does-not-exist', { status: 'listening' })).toBeNull();

    const updatedSession = await store.updateSession(session1.id, {
      status: 'listening',
      notesIndexedCount: 14,
      gmailDraftUrl: 'https://mail.google.com/mail/u/0/#drafts',
    });
    expect(updatedSession).not.toBeNull();
    expect(updatedSession?.status).toBe('listening');
    expect(updatedSession?.notesIndexedCount).toBe(14);

    const expiresAt = Date.now() + 10 * 60 * 1000;
    await store.createPairingCode(session1.id, 'ab23cd', expiresAt);
    const pairBefore = await store.getPairingCode('AB23CD');
    expect(pairBefore).toEqual({
      code: 'AB23CD',
      sessionId: session1.id,
      linked: false,
      expiresAt,
    });

    await store.markPairingLinked('ab23cd', 'owner@example.com');
    const pairAfter = await store.getPairingCode('ab23cd');
    expect(pairAfter).toEqual({
      code: 'AB23CD',
      sessionId: session1.id,
      linked: true,
      email: 'owner@example.com',
      expiresAt,
    });

    expect(await store.getOAuthTokens(session1.id)).toBeNull();
    const tokenExpiry = Date.now() + 3600 * 1000;
    await store.saveOAuthTokens(session1.id, {
      accessToken: 'secret-access-token',
      refreshToken: 'secret-refresh-token',
      expiresAt: tokenExpiry,
      email: 'owner@example.com',
    });

    const loadedTokens = await store.getOAuthTokens(session1.id);
    expect(loadedTokens).toEqual({
      accessToken: 'secret-access-token',
      refreshToken: 'secret-refresh-token',
      expiresAt: tokenExpiry,
      email: 'owner@example.com',
    });

    const linkedSession = await store.getSession(session1.id);
    expect(linkedSession?.gmailConnected).toBe(true);
    expect(linkedSession?.gmailEmail).toBe('owner@example.com');

    // Upsert OAuth tokens cleanly replaces previous token payload.
    await store.saveOAuthTokens(session1.id, {
      accessToken: 'rotated-access-token',
      refreshToken: 'secret-refresh-token',
      expiresAt: tokenExpiry + 1000,
      email: 'owner@example.com',
    });
    expect((await store.getOAuthTokens(session1.id))?.accessToken).toBe('rotated-access-token');

    const commitment1: Commitment = {
      id: 'c-1',
      text: 'Send the Q4 deck',
      owner: 'me',
      due: '2026-12-01',
      evidence: 'I will send the Q4 deck on Tuesday.',
      status: 'pending',
    };
    const commitment2: Commitment = {
      id: 'c-2',
      text: 'Share onboarding timeline',
      owner: 'Sam',
      evidence: 'Sam will share the onboarding timeline.',
      status: 'pending',
    };

    const saved1 = await store.addCommitment(session1.id, commitment1);
    const saved2 = await store.addCommitment(session1.id, commitment2);
    expect(saved1).toEqual(commitment1);
    expect(saved2).toEqual(commitment2);

    const listed = await store.listCommitments(session1.id);
    expect(listed).toEqual([commitment1, commitment2]);

    const approved = await store.updateCommitment(session1.id, 'c-1', {
      status: 'created',
      notionUrl: 'https://www.notion.so/task-1',
    });
    expect(approved).toEqual({
      ...commitment1,
      status: 'created',
      notionUrl: 'https://www.notion.so/task-1',
    });

    const session2 = await store.createSession();
    // Cross-session update must be rejected cleanly.
    expect(
      await store.updateCommitment(session2.id, 'c-1', { status: 'skipped' }),
    ).toBeNull();

    const endedAt = Date.now();
    await store.updateSession(session1.id, { status: 'finalized', endedAt });

    const finalized = await store.getSession(session1.id);
    expect(finalized?.status).toBe('finalized');
    expect(finalized?.endedAt).toBe(endedAt);
    expect(finalized?.capturedCount).toBe(2);

    const recent = await store.listRecentSessions(10);
    expect(recent.length).toBe(2);
    expect(recent[0]?.id).toBe(session2.id);
    expect(recent[1]?.id).toBe(session1.id);
    expect(recent[1]?.capturedCount).toBe(2);

    const limited = await store.listRecentSessions(1);
    expect(limited.length).toBe(1);
    expect(limited[0]?.id).toBe(session2.id);
  });
});

describe('notion integration', () => {
  it('throws clear errors when credentials are not configured', async () => {
    await expect(fetchWorkspaceNotes({})).rejects.toThrow(/Notion integration token/i);
    await expect(
      createNotionTask(
        { token: 'ntn_test' },
        {
          id: 'c1',
          text: 'Send contract',
          owner: 'me',
          evidence: 'I will send the contract.',
          status: 'approved',
        },
      ),
    ).rejects.toThrow(/tasks database ID/i);
  });

  it('fetches workspace pages, recurses one block level, and creates dynamic Notion tasks', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (method === 'POST' && url.endsWith('/v1/search')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'page-1',
                url: 'https://www.notion.so/page-1',
                properties: {
                  Name: {
                    type: 'title',
                    title: [{ plain_text: 'Pricing Notes' }],
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (method === 'GET' && url.includes('/v1/blocks/page-1/children')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'blk-1',
                type: 'heading_2',
                heading_2: { rich_text: [{ plain_text: 'Enterprise tier' }] },
              },
              {
                id: 'blk-2',
                type: 'toggle',
                has_children: true,
                toggle: { rich_text: [{ plain_text: 'Annual pricing details' }] },
              },
            ],
            has_more: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (method === 'GET' && url.includes('/v1/blocks/blk-2/children')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 'blk-3',
                type: 'paragraph',
                paragraph: {
                  rich_text: [{ plain_text: 'Annual seats start at 49 USD per user.' }],
                },
              },
            ],
            has_more: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (method === 'GET' && url.endsWith('/v1/databases/db-tasks')) {
        return new Response(
          JSON.stringify({
            id: 'db-tasks',
            properties: {
              Task: { type: 'title' },
              Owner: { type: 'rich_text' },
              Due: { type: 'date' },
              Source: { type: 'select' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (method === 'POST' && url.endsWith('/v1/pages')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          properties: Record<string, unknown>;
        };
        expect(body.properties).toHaveProperty('Task');
        expect(body.properties).toHaveProperty('Owner');
        expect(body.properties).toHaveProperty('Due', { date: { start: '2026-11-30' } });
        expect(body.properties).toHaveProperty('Source', { select: { name: 'Second Chair' } });

        return new Response(
          JSON.stringify({
            id: 'task-page-99',
            url: 'https://www.notion.so/task-page-99',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ message: `Unexpected request: ${method} ${url}` }), {
        status: 404,
      });
    });

    const notes = await fetchWorkspaceNotes({ token: 'ntn_live_token' });
    expect(notes.pageCount).toBe(1);
    expect(notes.chunks.length).toBe(1);
    expect(notes.chunks[0]?.title).toBe('Pricing Notes');
    expect(notes.chunks[0]?.content).toContain('Annual seats start at 49 USD per user.');

    const task = await createNotionTask(
      { token: 'ntn_live_token', tasksDbId: 'db-tasks' },
      {
        id: 'c-99',
        text: 'Send revised enterprise proposal',
        owner: 'me',
        due: '2026-11-30',
        evidence: 'I will send the revised enterprise proposal on Monday.',
        status: 'approved',
      },
    );

    expect(task).toEqual({
      pageId: 'task-page-99',
      url: 'https://www.notion.so/task-page-99',
    });
    expect(fetchMock).toHaveBeenCalled();
  });
});
