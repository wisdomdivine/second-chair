import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanEnv, getIntegrationStatus, type ServerConfig } from './configTypes.js';

export { cleanEnv, getIntegrationStatus, type ServerConfig } from './configTypes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load repo-root .env first, then optional server/.env overrides
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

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
    geminiApiKey: cleanEnv(process.env.GEMINI_API_KEY),
    geminiAnswerModel: cleanEnv(process.env.GEMINI_ANSWER_MODEL) ?? 'gemini-3.5-flash-lite',
    geminiFastModel: cleanEnv(process.env.GEMINI_FAST_MODEL) ?? 'gemini-3.5-flash-lite',
    groqApiKey: cleanEnv(process.env.GROQ_API_KEY),
    groqAnswerModel: cleanEnv(process.env.GROQ_ANSWER_MODEL) ?? 'openai/gpt-oss-120b',
    groqFastModel: cleanEnv(process.env.GROQ_FAST_MODEL) ?? 'openai/gpt-oss-20b',
    openaiApiKey: cleanEnv(process.env.OPENAI_API_KEY),
    notionToken: cleanEnv(process.env.NOTION_TOKEN),
    notionNotesRootId: cleanEnv(process.env.NOTION_NOTES_ROOT_ID),
    notionTasksDbId: cleanEnv(process.env.NOTION_TASKS_DB_ID),
    googleClientId: cleanEnv(process.env.GOOGLE_CLIENT_ID),
    googleClientSecret: cleanEnv(process.env.GOOGLE_CLIENT_SECRET),
  };
}
