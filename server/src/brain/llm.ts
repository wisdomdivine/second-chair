import { GoogleGenAI } from '@google/genai';
import type { z } from 'zod';
import { extractJsonObject } from './schemas.js';

export interface BrainConfig {
  geminiApiKey?: string;
  groqApiKey?: string;
  geminiAnswerModel?: string;
  geminiFastModel?: string;
  groqAnswerModel?: string;
  groqFastModel?: string;
}

export const DEFAULT_GEMINI_ANSWER_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_FAST_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GROQ_ANSWER_MODEL = 'openai/gpt-oss-120b';
export const DEFAULT_GROQ_FAST_MODEL = 'openai/gpt-oss-20b';

const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
const PROVIDER_TIMEOUT_MS = 12_000;

interface InteractionContentBlock {
  type?: string;
  text?: string;
}

interface InteractionStep {
  type?: string;
  content?: InteractionContentBlock[] | unknown;
}

interface InteractionLike {
  output_text?: string;
  steps?: InteractionStep[];
  outputs?: InteractionContentBlock[];
}

function extractTextFromInteraction(interaction: InteractionLike): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }

  const parts: string[] = [];

  if (Array.isArray(interaction.steps)) {
    for (const step of interaction.steps) {
      if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
      for (const block of step.content) {
        if (block?.type === 'text' && typeof block.text === 'string') {
          parts.push(block.text);
        }
      }
    }
  }

  if (parts.length === 0 && Array.isArray(interaction.outputs)) {
    for (const block of interaction.outputs) {
      if (block?.type === 'text' && typeof block.text === 'string') {
        parts.push(block.text);
      }
    }
  }

  return parts.join('\n').trim();
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callGeminiInteraction(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  temperature: number;
  maxTokens: number;
  jsonSchema?: Record<string, unknown>;
}): Promise<string> {
  const ai = new GoogleGenAI({
    apiKey: params.apiKey,
    httpOptions: { timeout: PROVIDER_TIMEOUT_MS },
  });

  const responseFormat = params.jsonSchema
    ? {
        type: 'text' as const,
        mime_type: 'application/json' as const,
        schema: params.jsonSchema,
      }
    : {
        type: 'text' as const,
        mime_type: 'application/json' as const,
      };

  const interaction = await withTimeout(
    ai.interactions.create({
      model: params.model,
      input: params.userPrompt,
      system_instruction: params.systemPrompt,
      generation_config: {
        temperature: params.temperature,
        max_output_tokens: Math.max(params.maxTokens, 512),
        thinking_level: 'minimal',
      },
      response_format: responseFormat,
      store: false,
    }),
    PROVIDER_TIMEOUT_MS,
    `Gemini (${params.model})`,
  );

  const rawText = extractTextFromInteraction(interaction as InteractionLike);
  if (!rawText) {
    throw new Error(`Gemini (${params.model}) returned empty output.`);
  }
  return rawText;
}

interface GroqChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
  error?: {
    message?: string;
  };
}

async function callGroqChatCompletion(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  temperature: number;
  maxTokens: number;
}): Promise<string> {
  const response = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: params.model,
      temperature: params.temperature,
      max_completion_tokens: Math.max(params.maxTokens * 3, 1200),
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });

  const payload = (await response.json().catch(() => null)) as GroqChatCompletionResponse | null;

  if (!response.ok) {
    const detail = payload?.error?.message ?? `HTTP ${response.status}`;
    throw new Error(`Groq (${params.model}) failed: ${detail}`);
  }

  const rawText = payload?.choices?.[0]?.message?.content?.trim();
  if (!rawText) {
    throw new Error(`Groq (${params.model}) returned empty output.`);
  }
  return rawText;
}

interface ProviderAttempt {
  provider: 'gemini' | 'groq';
  model: string;
  apiKey: string;
}

function buildAttempts(task: 'answer' | 'fast', config: BrainConfig): ProviderAttempt[] {
  const geminiKey = config.geminiApiKey?.trim();
  const groqKey = config.groqApiKey?.trim();
  const attempts: ProviderAttempt[] = [];
  const seen = new Set<string>();

  const pushAttempt = (provider: 'gemini' | 'groq', model: string, apiKey: string) => {
    const cleanModel = model.trim();
    if (!cleanModel) return;
    const key = `${provider}:${cleanModel}`;
    if (seen.has(key)) return;
    seen.add(key);
    attempts.push({ provider, model: cleanModel, apiKey });
  };

  if (geminiKey) {
    const primaryGemini =
      task === 'answer'
        ? config.geminiAnswerModel?.trim() || DEFAULT_GEMINI_ANSWER_MODEL
        : config.geminiFastModel?.trim() || DEFAULT_GEMINI_FAST_MODEL;
    const backupGemini =
      task === 'answer'
        ? config.geminiFastModel?.trim() || DEFAULT_GEMINI_FAST_MODEL
        : DEFAULT_GEMINI_FAST_MODEL;

    pushAttempt('gemini', primaryGemini, geminiKey);
    pushAttempt('gemini', backupGemini, geminiKey);
  }

  if (groqKey) {
    const primaryGroq =
      task === 'answer'
        ? config.groqAnswerModel?.trim() || DEFAULT_GROQ_ANSWER_MODEL
        : config.groqFastModel?.trim() || DEFAULT_GROQ_FAST_MODEL;
    const backupGroq =
      task === 'answer'
        ? config.groqFastModel?.trim() || DEFAULT_GROQ_FAST_MODEL
        : config.groqAnswerModel?.trim() || DEFAULT_GROQ_ANSWER_MODEL;

    pushAttempt('groq', primaryGroq, groqKey);
    pushAttempt('groq', backupGroq, groqKey);
  }

  return attempts;
}

export async function generateStructuredJson<T>(params: {
  task: 'answer' | 'fast';
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  jsonSchema?: Record<string, unknown>;
  temperature: number;
  maxTokens: number;
  config: BrainConfig;
}): Promise<{ data: T; provider: 'gemini' | 'groq'; model: string }> {
  const attempts = buildAttempts(params.task, params.config);
  if (attempts.length === 0) {
    throw new Error('Add a Gemini or Groq API key on the server to enable live AI.');
  }

  const errors: string[] = [];

  for (const attempt of attempts) {
    try {
      const rawText =
        attempt.provider === 'gemini'
          ? await callGeminiInteraction({
              apiKey: attempt.apiKey,
              model: attempt.model,
              systemPrompt: params.systemPrompt,
              userPrompt: params.userPrompt,
              temperature: params.temperature,
              maxTokens: params.maxTokens,
              jsonSchema: params.jsonSchema,
            })
          : await callGroqChatCompletion({
              apiKey: attempt.apiKey,
              model: attempt.model,
              systemPrompt: params.systemPrompt,
              userPrompt: params.userPrompt,
              temperature: params.temperature,
              maxTokens: params.maxTokens,
            });

      const rawJson = extractJsonObject(rawText);
      const data = params.schema.parse(rawJson);
      return { data, provider: attempt.provider, model: attempt.model };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(`${attempt.provider}:${attempt.model}: ${msg}`);
    }
  }

  throw new Error(`All configured AI providers failed. ${errors.join(' ; ')}`);
}
