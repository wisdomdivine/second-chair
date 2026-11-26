import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { StoredOAuthTokens } from './store.js';

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIRING_CODE_LENGTH = 6;

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GMAIL_DRAFTS_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/drafts';
const GMAIL_DRAFTS_WEB_URL = 'https://mail.google.com/mail/u/0/#drafts';

// Safety invariant: request gmail.compose only, never gmail.send.
export const GOOGLE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/userinfo.email',
] as const;

export interface GoogleConfig {
  clientId?: string;
  clientSecret?: string;
  publicUrl: string;
  sessionSecret: string;
}

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleUserInfoResponse {
  email?: string;
}

interface GmailDraftResponse {
  id?: string;
  error?: {
    message?: string;
    code?: number;
  };
}

function getRedirectUri(publicUrl: string): string {
  const cleaned = publicUrl.trim().replace(/\/$/, '');
  if (!cleaned) {
    throw new Error('Google OAuth requires a non-empty publicUrl.');
  }
  return `${cleaned}/auth/google/callback`;
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function encodeMimeSubject(subject: string): string {
  const clean = sanitizeHeaderValue(subject);
  if (/^[\x20-\x7E]*$/.test(clean)) {
    return clean;
  }
  const encoded = Buffer.from(clean, 'utf8').toString('base64');
  return `=?UTF-8?B?${encoded}?=`;
}

export function generatePairingCode(): string {
  let code = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) {
    code += PAIRING_ALPHABET[randomInt(0, PAIRING_ALPHABET.length)];
  }
  return code;
}

export function signOAuthState(code: string, sessionSecret: string): string {
  const normalizedCode = code.trim().toUpperCase();
  if (!normalizedCode) {
    throw new Error('Cannot sign an empty OAuth pairing code.');
  }
  if (!sessionSecret || sessionSecret.trim().length === 0) {
    throw new Error('Cannot sign OAuth state without a session secret.');
  }

  const payload = Buffer.from(normalizedCode, 'utf8').toString('base64url');
  const signature = createHmac('sha256', sessionSecret)
    .update(payload, 'utf8')
    .digest('base64url');

  return `${payload}.${signature}`;
}

export function verifyOAuthState(state: string, sessionSecret: string): string | null {
  if (!state || !sessionSecret || sessionSecret.trim().length === 0) {
    return null;
  }

  const parts = state.split('.');
  if (parts.length !== 2) {
    return null;
  }

  const [payload, providedSignature] = parts;
  if (!payload || !providedSignature) {
    return null;
  }

  const expectedSignature = createHmac('sha256', sessionSecret)
    .update(payload, 'utf8')
    .digest('base64url');

  const providedBuffer = Buffer.from(providedSignature, 'utf8');
  const expectedBuffer = Buffer.from(expectedSignature, 'utf8');

  if (providedBuffer.length !== expectedBuffer.length) {
    return null;
  }
  if (!timingSafeEqual(providedBuffer, expectedBuffer)) {
    return null;
  }

  const decoded = Buffer.from(payload, 'base64url').toString('utf8').trim();
  return decoded.length > 0 ? decoded : null;
}

export function buildGoogleAuthUrl(config: GoogleConfig, code: string): string {
  const clientId = config.clientId?.trim();
  if (!clientId) {
    throw new Error('Google OAuth client ID is not configured.');
  }

  const redirectUri = getRedirectUri(config.publicUrl);
  const state = signOAuthState(code, config.sessionSecret);

  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_OAUTH_SCOPES.join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'false');
  url.searchParams.set('state', state);

  return url.toString();
}

export async function exchangeGoogleCode(
  config: GoogleConfig,
  authCode: string,
): Promise<StoredOAuthTokens> {
  const clientId = config.clientId?.trim();
  const clientSecret = config.clientSecret?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth client credentials are not configured.');
  }
  if (!authCode || authCode.trim().length === 0) {
    throw new Error('Google OAuth authorization code is missing.');
  }

  const redirectUri = getRedirectUri(config.publicUrl);
  const form = new URLSearchParams({
    code: authCode.trim(),
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const tokenResponse = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });

  const tokenData = (await tokenResponse.json().catch(() => ({}))) as GoogleTokenResponse;

  if (!tokenResponse.ok || !tokenData.access_token) {
    const detail = tokenData.error_description || tokenData.error || tokenResponse.statusText;
    throw new Error(`Google token exchange failed (${tokenResponse.status}): ${detail}`);
  }

  const expiresAt =
    typeof tokenData.expires_in === 'number'
      ? Date.now() + tokenData.expires_in * 1000
      : undefined;

  let email: string | undefined;
  try {
    const userInfoResponse = await fetch(GOOGLE_USERINFO_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
      },
    });

    if (userInfoResponse.ok) {
      const userInfo = (await userInfoResponse.json()) as GoogleUserInfoResponse;
      if (typeof userInfo.email === 'string' && userInfo.email.trim().length > 0) {
        email = userInfo.email.trim();
      }
    }
  } catch {
    // Email lookup is informational; proceed with valid OAuth tokens if userinfo is transiently unavailable.
  }

  return {
    accessToken: tokenData.access_token,
    ...(tokenData.refresh_token ? { refreshToken: tokenData.refresh_token } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(email ? { email } : {}),
  };
}

export async function refreshGoogleAccessToken(
  config: GoogleConfig,
  refreshToken: string,
): Promise<{ accessToken: string; expiresAt: number }> {
  const clientId = config.clientId?.trim();
  const clientSecret = config.clientSecret?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth client credentials are not configured.');
  }
  if (!refreshToken || refreshToken.trim().length === 0) {
    throw new Error('Google refresh token is missing.');
  }

  const form = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken.trim(),
    grant_type: 'refresh_token',
  });

  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });

  const data = (await response.json().catch(() => ({}))) as GoogleTokenResponse;

  if (!response.ok || !data.access_token) {
    const detail = data.error_description || data.error || response.statusText;
    throw new Error(`Google token refresh failed (${response.status}): ${detail}`);
  }

  const expiresInSeconds = typeof data.expires_in === 'number' ? data.expires_in : 3600;
  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + expiresInSeconds * 1000,
  };
}

export function encodeRawDraftEmail(params: {
  subject: string;
  body: string;
  to?: string;
}): string {
  const headers: string[] = [];
  const cleanTo = params.to ? sanitizeHeaderValue(params.to) : '';
  if (cleanTo.length > 0) {
    headers.push(`To: ${cleanTo}`);
  }

  headers.push(`Subject: ${encodeMimeSubject(params.subject)}`);
  headers.push('MIME-Version: 1.0');
  headers.push('Content-Type: text/plain; charset="UTF-8"');
  headers.push('Content-Transfer-Encoding: 8bit');

  const normalizedBody = params.body
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n/g, '\r\n');

  const mimeMessage = `${headers.join('\r\n')}\r\n\r\n${normalizedBody}`;
  return Buffer.from(mimeMessage, 'utf8').toString('base64url');
}

export async function createGmailDraft(params: {
  accessToken: string;
  subject: string;
  body: string;
  to?: string;
}): Promise<{ draftId: string; url: string }> {
  const accessToken = params.accessToken?.trim();
  if (!accessToken) {
    throw new Error('Gmail access token is not configured.');
  }

  const raw = encodeRawDraftEmail({
    subject: params.subject,
    body: params.body,
    to: params.to,
  });

  const response = await fetch(GMAIL_DRAFTS_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        raw,
      },
    }),
  });

  const data = (await response.json().catch(() => ({}))) as GmailDraftResponse;

  if (!response.ok || !data.id) {
    const detail = data.error?.message || response.statusText || 'Unknown Gmail API error';
    throw new Error(`Gmail draft creation failed (${response.status}): ${detail}`);
  }

  return {
    draftId: data.id,
    url: GMAIL_DRAFTS_WEB_URL,
  };
}
