import { wrapPcm16ToWav } from './wav.js';

const GROQ_TRANSCRIPTIONS_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const OPENAI_TRANSCRIPTIONS_URL = 'https://api.openai.com/openai/v1/audio/transcriptions';

const GROQ_MODEL = 'whisper-large-v3-turbo';
const OPENAI_MODEL = 'whisper-1';
const REQUEST_TIMEOUT_MS = 20_000;

const SILENCE_TOKEN_PATTERN =
  /\[(?:blank_audio|blank audio|silence|inaudible|no audio)\]|\((?:blank audio|silence|inaudible|no audio)\)/gi;

const PUNCTUATION_ONLY_PATTERN = /^[\s.,!?;:\u2026\u2014\u2013'"()[\]\-]+$/;

const KNOWN_HALLUCINATIONS = new Set<string>([
  'thank you',
  'thank you very much',
  'thanks for watching',
  'thank you for watching',
  'thanks for listening',
  'thank you for listening',
  'please subscribe',
  'subscribe',
  'subtitles by the amara.org community',
  'amara.org',
  'you',
]);

export interface SttConfig {
  groqApiKey?: string;
  openaiApiKey?: string;
  language?: string;
}

export interface TranscribeResult {
  text: string;
  provider: 'groq' | 'openai';
  latencyMs: number;
}

interface TranscriptionApiPayload {
  text?: unknown;
}

/**
 * Strips known Whisper silence hallucination artifacts and normalizes whitespace.
 */
export function sanitizeTranscriptText(raw: string): string {
  const withoutMarkers = raw.replace(SILENCE_TOKEN_PATTERN, ' ');
  const normalized = withoutMarkers.replace(/\s+/g, ' ').trim();

  if (normalized.length === 0 || PUNCTUATION_ONLY_PATTERN.test(normalized)) {
    return '';
  }

  const canonical = normalized
    .replace(/^[.,!?;:\u2026\s]+|[.,!?;:\u2026\s]+$/g, '')
    .toLowerCase();

  if (canonical.length === 0 || KNOWN_HALLUCINATIONS.has(canonical)) {
    return '';
  }

  return normalized;
}

function buildAudioFormData(wav: Buffer, model: string, language?: string): FormData {
  const wavCopy = new Uint8Array(wav.byteLength);
  wavCopy.set(wav);

  const form = new FormData();
  form.append('file', new Blob([wavCopy], { type: 'audio/wav' }), 'audio.wav');
  form.append('model', model);
  form.append('response_format', 'json');
  form.append('temperature', '0');

  const trimmedLanguage = language?.trim();
  if (trimmedLanguage) {
    form.append('language', trimmedLanguage);
  }

  return form;
}

async function callWhisperEndpoint(
  url: string,
  apiKey: string,
  providerLabel: string,
  model: string,
  wav: Buffer,
  language?: string,
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: buildAudioFormData(wav, model, language),
      signal: controller.signal,
    });

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).trim().slice(0, 200);
      const suffix = detail ? ` ${detail}` : '';
      throw new Error(`${providerLabel} transcription failed with status ${response.status}.${suffix}`);
    }

    const payload = (await response.json()) as TranscriptionApiPayload;
    if (typeof payload?.text !== 'string') {
      throw new Error(`${providerLabel} transcription returned an unexpected response.`);
    }

    return sanitizeTranscriptText(payload.text);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`${providerLabel} transcription timed out.`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Transcribes 16 kHz s16le mono PCM audio via Groq Whisper with automatic OpenAI Whisper fallback.
 */
export async function transcribePcm(pcm: Buffer, config: SttConfig): Promise<TranscribeResult> {
  const groqKey = config.groqApiKey?.trim() || '';
  const openaiKey = config.openaiApiKey?.trim() || '';

  if (!groqKey && !openaiKey) {
    throw new Error(
      'Speech transcription is not configured. Add a Groq or OpenAI API key to enable live transcription.',
    );
  }

  if (pcm.byteLength < 2) {
    return {
      text: '',
      provider: groqKey ? 'groq' : 'openai',
      latencyMs: 0,
    };
  }

  const startedAt = performance.now();
  const wav = wrapPcm16ToWav(pcm, 16000, 1);

  if (groqKey) {
    try {
      const text = await callWhisperEndpoint(
        GROQ_TRANSCRIPTIONS_URL,
        groqKey,
        'Groq',
        GROQ_MODEL,
        wav,
        config.language,
      );
      return {
        text,
        provider: 'groq',
        latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
      };
    } catch (groqError) {
      if (!openaiKey) {
        throw groqError;
      }

      try {
        const text = await callWhisperEndpoint(
          OPENAI_TRANSCRIPTIONS_URL,
          openaiKey,
          'OpenAI',
          OPENAI_MODEL,
          wav,
          config.language,
        );
        return {
          text,
          provider: 'openai',
          latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
        };
      } catch (openaiError) {
        const groqMsg = groqError instanceof Error ? groqError.message : String(groqError);
        const openaiMsg = openaiError instanceof Error ? openaiError.message : String(openaiError);
        throw new Error(`Speech transcription failed on both providers. ${groqMsg} ${openaiMsg}`);
      }
    }
  }

  const text = await callWhisperEndpoint(
    OPENAI_TRANSCRIPTIONS_URL,
    openaiKey,
    'OpenAI',
    OPENAI_MODEL,
    wav,
    config.language,
  );
  return {
    text,
    provider: 'openai',
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
  };
}
