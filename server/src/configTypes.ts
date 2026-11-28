import type { IntegrationStatus } from '@second-chair/contracts';

export interface ServerConfig {
  port: number;
  publicUrl: string;
  clientUrl: string;
  sessionSecret: string;
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  geminiApiKey?: string;
  geminiAnswerModel: string;
  geminiFastModel: string;
  groqApiKey?: string;
  groqAnswerModel: string;
  groqFastModel: string;
  openaiApiKey?: string;
  notionToken?: string;
  notionNotesRootId?: string;
  notionTasksDbId?: string;
  googleClientId?: string;
  googleClientSecret?: string;
}

export function cleanEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function getIntegrationStatus(
  config: ServerConfig,
  storageBackend: 'supabase' | 'sqlite',
): IntegrationStatus {
  const hasGemini = Boolean(config.geminiApiKey);
  const hasGroq = Boolean(config.groqApiKey);
  const ai =
    hasGemini && hasGroq ? 'gemini-groq' : hasGemini ? 'gemini' : hasGroq ? 'groq' : 'none';

  return {
    supabase: Boolean(config.supabaseUrl && config.supabaseServiceRoleKey),
    ai,
    gemini: hasGemini,
    stt: config.groqApiKey ? 'groq' : config.openaiApiKey ? 'openai' : 'none',
    notion: Boolean(config.notionToken),
    googleOAuth: Boolean(config.googleClientId && config.googleClientSecret),
    storageBackend,
  };
}
