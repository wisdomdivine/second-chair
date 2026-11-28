import type { Hono } from 'hono';
import { cleanEnv, type ServerConfig } from './configTypes.js';
import { SupabaseDataStore } from './integrations/supabaseStore.js';
import { createApp } from './routes/api.js';
import { SessionManager } from './runtime/sessionManager.js';

interface FetcherBinding {
  fetch(request: Request): Promise<Response>;
}

interface DurableObjectStubLike {
  fetch(request: Request): Promise<Response>;
}

interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface WorkerEnv {
  ASSETS: FetcherBinding;
  MEETING_HUB: DurableObjectNamespaceLike;
  PUBLIC_URL?: string;
  CLIENT_URL?: string;
  SESSION_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  GEMINI_API_KEY?: string;
  GEMINI_ANSWER_MODEL?: string;
  GEMINI_FAST_MODEL?: string;
  GROQ_API_KEY?: string;
  GROQ_ANSWER_MODEL?: string;
  GROQ_FAST_MODEL?: string;
  OPENAI_API_KEY?: string;
  NOTION_TOKEN?: string;
  NOTION_NOTES_ROOT_ID?: string;
  NOTION_TASKS_DB_ID?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

function buildConfigFromEnv(env: WorkerEnv, requestOrigin: string): ServerConfig {
  const origin = requestOrigin.replace(/\/$/, '');
  return {
    port: 443,
    publicUrl: cleanEnv(env.PUBLIC_URL) ?? origin,
    clientUrl: cleanEnv(env.CLIENT_URL) ?? origin,
    sessionSecret:
      cleanEnv(env.SESSION_SECRET) ?? 'second-chair-worker-default-secret-set-via-wrangler',
    supabaseUrl: cleanEnv(env.SUPABASE_URL),
    supabaseServiceRoleKey: cleanEnv(env.SUPABASE_SERVICE_ROLE_KEY),
    geminiApiKey: cleanEnv(env.GEMINI_API_KEY),
    geminiAnswerModel: cleanEnv(env.GEMINI_ANSWER_MODEL) ?? 'gemini-3.5-flash-lite',
    geminiFastModel: cleanEnv(env.GEMINI_FAST_MODEL) ?? 'gemini-3.5-flash-lite',
    groqApiKey: cleanEnv(env.GROQ_API_KEY),
    groqAnswerModel: cleanEnv(env.GROQ_ANSWER_MODEL) ?? 'openai/gpt-oss-120b',
    groqFastModel: cleanEnv(env.GROQ_FAST_MODEL) ?? 'openai/gpt-oss-20b',
    openaiApiKey: cleanEnv(env.OPENAI_API_KEY),
    notionToken: cleanEnv(env.NOTION_TOKEN),
    notionNotesRootId: cleanEnv(env.NOTION_NOTES_ROOT_ID),
    notionTasksDbId: cleanEnv(env.NOTION_TASKS_DB_ID),
    googleClientId: cleanEnv(env.GOOGLE_CLIENT_ID),
    googleClientSecret: cleanEnv(env.GOOGLE_CLIENT_SECRET),
  };
}

// Stateful Cloudflare Durable Object holding the in-RAM audio buffer, MiniSearch notes index,
// concurrent Transcriber/Answerer/Scribe workers, and live SSE subscribers.
// Raw audio and transcripts stay strictly in RAM and are wiped on finalize.
export class MeetingHub {
  private app: Hono | null = null;
  private initializedOrigin: string | null = null;

  constructor(
    _state: unknown,
    private readonly env: WorkerEnv,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const origin = new URL(request.url).origin;

    if (!this.app || this.initializedOrigin !== origin) {
      const config = buildConfigFromEnv(this.env, origin);
      if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
        return new Response(
          JSON.stringify({
            error: 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY secrets must be set on the Worker.',
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const store = new SupabaseDataStore(
        config.supabaseUrl,
        config.supabaseServiceRoleKey,
        config.sessionSecret,
      );
      const manager = new SessionManager(config, store);
      this.app = createApp(config, manager);
      this.initializedOrigin = origin;
    }

    return this.app.fetch(request);
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) {
      const hubId = env.MEETING_HUB.idFromName('primary');
      const hub = env.MEETING_HUB.get(hubId);
      return hub.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
