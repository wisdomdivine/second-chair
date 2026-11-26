import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IntegrationStatus } from '@second-chair/contracts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load repo-root .env first, then optional server/.env overrides
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export interface ServerConfig {
  port: number;
  publicUrl: string;
  clientUrl: string;
  sessionSecret: string;
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  anthropicApiKey?: string;
  anthropicAnswerModel: string;
  anthropicFastModel: string;
  groqApiKey?: string;
  openaiApiKey?: string;
  notionToken?: string;
  notionNotesRootId?: string;
  notionTasksDbId?: string;
  googleClientId?: string;
  googleClientSecret?: string;
}

function cleanEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function loadConfig(): ServerConfig {
  const port = Number(process.env.PORT ?? 8787) || 8787;
  return {
    port,
    publicUrl: cleanEnv(process.env.PUBLIC_URL) ?? `http://localhost:${port}`,
    clientUrl: cleanEnv(process.env.CLIENT_URL) ?? 'http://localhost:5173',
    sessionSecret:
      cleanEnv(process.env.SESSION_SECRET) ??
      'second-chair-local-dev-secret-change-in-production-32b',
    supabaseUrl: cleanEnv(process.env.SUPABASE_URL),
    supabaseServiceRoleKey: cleanEnv(process.env.SUPABASE_SERVICE_ROLE_KEY),
    anthropicApiKey: cleanEnv(process.env.ANTHROPIC_API_KEY),
    anthropicAnswerModel: cleanEnv(process.env.ANTHROPIC_ANSWER_MODEL) ?? 'claude-sonnet-5-5',
    anthropicFastModel: cleanEnv(process.env.ANTHROPIC_FAST_MODEL) ?? 'claude-haiku-5-5',
    groqApiKey: cleanEnv(process.env.GROQ_API_KEY),
    openaiApiKey: cleanEnv(process.env.OPENAI_API_KEY),
    notionToken: cleanEnv(process.env.NOTION_TOKEN),
    notionNotesRootId: cleanEnv(process.env.NOTION_NOTES_ROOT_ID),
    notionTasksDbId: cleanEnv(process.env.NOTION_TASKS_DB_ID),
    googleClientId: cleanEnv(process.env.GOOGLE_CLIENT_ID),
    googleClientSecret: cleanEnv(process.env.GOOGLE_CLIENT_SECRET),
  };
}

export function getIntegrationStatus(
  config: ServerConfig,
  storageBackend: 'supabase' | 'sqlite',
): IntegrationStatus {
  return {
    supabase: Boolean(config.supabaseUrl && config.supabaseServiceRoleKey),
    anthropic: Boolean(config.anthropicApiKey),
    stt: config.groqApiKey ? 'groq' : config.openaiApiKey ? 'openai' : 'none',
    notion: Boolean(config.notionToken),
    googleOAuth: Boolean(config.googleClientId && config.googleClientSecret),
    storageBackend,
  };
}
