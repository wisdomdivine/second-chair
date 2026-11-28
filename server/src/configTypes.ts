import type { IntegrationStatus } from '@second-chair/contracts';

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

export function cleanEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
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
