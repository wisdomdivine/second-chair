import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { getIntegrationStatus, type ServerConfig } from '../configTypes.js';
import type { SessionManager } from '../runtime/sessionManager.js';

const AskBodySchema = z.object({
  sessionId: z.string().min(1),
  query: z.string().max(500).optional(),
});

const TranscriptBodySchema = z.object({
  sessionId: z.string().min(1),
  text: z.string().min(1).max(4000),
});

const DecisionBodySchema = z.object({
  sessionId: z.string().min(1),
  decision: z.enum(['approve', 'skip']),
});

const SessionIdBodySchema = z.object({
  sessionId: z.string().min(1),
});

export function createApp(config: ServerConfig, manager: SessionManager): Hono {
  const app = new Hono();

  app.use(
    '*',
    cors({
      origin: '*',
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      service: 'second-chair',
      integrations: getIntegrationStatus(config, manager.getStoreBackend()),
    });
  });

  app.get('/api/config/status', (c) => {
    return c.json(getIntegrationStatus(config, manager.getStoreBackend()));
  });

  app.get('/api/sessions', async (c) => {
    const sessions = await manager.listRecentSessions(12);
    return c.json({ sessions });
  });

  app.post('/api/session', async (c) => {
    const session = await manager.createSession();
    return c.json({ sessionId: session.id, session });
  });

  app.get('/api/session/:id', async (c) => {
    const session = await manager.getSession(c.req.param('id'));
    if (!session) {
      return c.json({ error: 'Session not found.' }, 404);
    }
    const commitments = await manager.listCommitments(session.id);
    return c.json({ session, commitments });
  });

  app.post('/api/session/start', async (c) => {
    const parsed = SessionIdBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: 'Session ID is required.' }, 400);
    }
    try {
      const session = await manager.startListening(parsed.data.sessionId);
      return c.json({ session });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to start session.' }, 400);
    }
  });

  app.post('/api/session/end', async (c) => {
    const parsed = SessionIdBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: 'Session ID is required.' }, 400);
    }
    try {
      const result = await manager.endListening(parsed.data.sessionId);
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to end session.' }, 400);
    }
  });

  app.post('/api/notes/refresh', async (c) => {
    const parsed = SessionIdBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: 'Session ID is required.' }, 400);
    }
    try {
      const stats = await manager.refreshNotes(parsed.data.sessionId);
      return c.json(stats);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to load Notion notes.' }, 400);
    }
  });

  // Google pairing flow
  app.post('/api/pair/start', async (c) => {
    const parsed = SessionIdBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: 'Session ID is required.' }, 400);
    }
    try {
      const result = await manager.startPairing(parsed.data.sessionId);
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to start pairing.' }, 400);
    }
  });

  app.get('/api/pair/status', async (c) => {
    const code = c.req.query('code') ?? '';
    if (!code.trim()) {
      return c.json({ error: 'Code is required.' }, 400);
    }
    const status = await manager.getPairingStatus(code);
    return c.json(status);
  });

  app.get('/auth/google/start', async (c) => {
    const code = c.req.query('code') ?? '';
    if (!code.trim()) {
      return c.json({ error: 'Enter the pairing code shown on your glasses.' }, 400);
    }
    try {
      const url = await manager.buildGoogleStartUrl(code);
      return c.redirect(url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign in is not available.';
      const target = `${config.clientUrl.replace(/\/$/, '')}/pair?code=${encodeURIComponent(code)}&error=${encodeURIComponent(msg)}`;
      return c.redirect(target);
    }
  });

  app.get('/auth/google/callback', async (c) => {
    const authCode = c.req.query('code') ?? '';
    const state = c.req.query('state') ?? '';
    const oauthError = c.req.query('error');

    if (oauthError) {
      const target = `${config.clientUrl.replace(/\/$/, '')}/pair?error=${encodeURIComponent('Google sign in was cancelled.')}`;
      return c.redirect(target);
    }

    try {
      const result = await manager.completeGoogleCallback(authCode, state);
      const target = `${config.clientUrl.replace(/\/$/, '')}/pair?code=${encodeURIComponent(result.code)}&linked=1&email=${encodeURIComponent(result.email ?? '')}`;
      return c.redirect(target);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete Google sign in.';
      const target = `${config.clientUrl.replace(/\/$/, '')}/pair?error=${encodeURIComponent(msg)}`;
      return c.redirect(target);
    }
  });

  // Live PCM16 s16le 16kHz mono audio ingestion (RAM only)
  app.post('/api/audio', async (c) => {
    const sessionId = c.req.query('sessionId') ?? '';
    const seqRaw = c.req.query('seq');
    const seq = seqRaw ? Number(seqRaw) : undefined;

    if (!sessionId) {
      return c.json({ error: 'sessionId query parameter is required.' }, 400);
    }

    try {
      const arrayBuf = await c.req.arrayBuffer();
      const pcm = Buffer.from(arrayBuf);
      const res = await manager.ingestAudioChunk(sessionId, pcm, seq);
      return c.json({ ok: true, bytes: pcm.byteLength, ...res });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Audio ingestion failed.' }, 400);
    }
  });

  // Direct transcript text input (also feeds Answerer & Scribe dynamically)
  app.post('/api/transcript', async (c) => {
    const parsed = TranscriptBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: 'sessionId and text are required.' }, 400);
    }
    try {
      const chunk = await manager.ingestTranscriptText(parsed.data.sessionId, parsed.data.text);
      return c.json({ chunk });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to process text.' }, 400);
    }
  });

  // Server-Sent Events stream for glasses + companion app (/api/stream avoids ad blockers; /api/events kept for compatibility)
  const handleSseStream = (c: Context) => {
    const sessionId = c.req.query('sessionId') ?? '';
    if (!sessionId) {
      return c.json({ error: 'sessionId query parameter is required.' }, 400);
    }

    return streamSSE(c, async (stream) => {
      let open = true;
      const unsubscribe = manager.subscribe(sessionId, (event) => {
        if (!open) return;
        void stream.writeSSE({
          event: event.type,
          data: JSON.stringify(event),
        });
      });

      const heartbeat = setInterval(() => {
        if (!open) return;
        void stream.writeSSE({ event: 'ping', data: '{}' });
      }, 15_000);

      stream.onAbort(() => {
        open = false;
        clearInterval(heartbeat);
        unsubscribe();
      });

      while (open) {
        await stream.sleep(1000);
      }
    });
  };

  app.get('/api/stream', handleSseStream);
  app.get('/api/events', handleSseStream);

  // On-demand Answerer (tap while listening)
  app.post('/api/ask', async (c) => {
    const parsed = AskBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: 'sessionId is required.' }, 400);
    }
    try {
      const answer = await manager.askNotes(parsed.data.sessionId, parsed.data.query);
      return c.json(answer);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to answer right now.' }, 500);
    }
  });

  // Commitments review & decisions
  app.get('/api/commitments', async (c) => {
    const sessionId = c.req.query('sessionId') ?? '';
    if (!sessionId) {
      return c.json({ error: 'sessionId query parameter is required.' }, 400);
    }
    const commitments = await manager.listCommitments(sessionId);
    return c.json({ commitments });
  });

  app.post('/api/commitments/:id/decision', async (c) => {
    const parsed = DecisionBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: 'sessionId and decision (approve or skip) are required.' }, 400);
    }
    try {
      const commitment = await manager.decideCommitment(
        parsed.data.sessionId,
        c.req.param('id'),
        parsed.data.decision,
      );
      return c.json({ commitment });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to save decision.' }, 404);
    }
  });

  // Finalize meeting: create Notion tasks, save Gmail draft, wipe RAM transcripts
  app.post('/api/finalize', async (c) => {
    const parsed = SessionIdBodySchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json({ error: 'sessionId is required.' }, 400);
    }
    try {
      const result = await manager.finalizeSession(parsed.data.sessionId);
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to finish meeting.' }, 500);
    }
  });

  return app;
}
