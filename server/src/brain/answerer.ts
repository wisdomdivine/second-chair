import { randomUUID } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import type { AnswerCard, NoteChunk } from '@second-chair/contracts';
import { NotesIndex } from './notesIndex.js';
import {
  AnswerOutputSchema,
  extractJsonObject,
  formatForG2,
  sanitizeLensLine,
} from './schemas.js';

export interface BrainConfig {
  apiKey?: string;
  answerModel?: string;
  fastModel?: string;
}

const DEFAULT_ANSWER_MODEL = 'claude-sonnet-5-5';
const TRANSCRIPT_TAIL_CHARS = 1200;

const ANSWERER_SYSTEM_PROMPT = `You are Second Chair, a live meeting assistant displaying ultra brief answers on Even G2 smart glasses.

Your job:
1. Read the recent meeting transcript (and explicit question if provided) to identify the specific question or factual detail just asked of the user.
2. Check ONLY the provided Note Chunks for factual evidence that directly answers that question.
3. STRICT GROUNDING: Answer using ONLY facts explicitly stated in the provided Note Chunks. NEVER guess, extrapolate, calculate unstated figures, or rely on outside knowledge. NEVER invent dates, dollar amounts, percentages, customer names, policies, or product capabilities.
4. If the Note Chunks do NOT directly answer the exact question asked (including wrong quarter, wrong product, wrong customer, or missing specifics), you MUST return:
   {"lines": ["Not in your notes."], "sourceTitle": null, "confidence": "none"}
5. Display rules for "lines":
   - Maximum 3 lines.
   - Every line MUST be 42 characters or fewer.
   - Plain everyday English only. Lead directly with the key facts.
   - NEVER use emojis, pipes (|), hyphens (-), en dashes (–), or em dashes (—). Write "to" for ranges and spaces instead of hyphens (for example "90 day", "follow up", "SOC 2 Type II").
   - No filler phrases such as "According to your notes".
6. "sourceTitle" MUST be the exact title of the single Note Chunk that supports the answer, or null when confidence is "none".
7. "confidence":
   - "high": the Note Chunks directly and unambiguously answer the question.
   - "low": the Note Chunks partially answer the question and you state the limit clearly in the lines.
   - "none": the Note Chunks do not cover the question (then lines MUST be ["Not in your notes."]).

Return ONLY a valid JSON object matching this shape with no commentary:
{"lines": ["Line one", "Line two"], "sourceTitle": "Exact Note Title", "confidence": "high"}`;

function normalizeTitle(title: string): string {
  return sanitizeLensLine(title)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchSourceChunk(
  sourceTitle: string | undefined,
  chunks: NoteChunk[],
): NoteChunk | undefined {
  if (chunks.length === 0) return undefined;
  if (!sourceTitle) return chunks[0];

  const trimmedLower = sourceTitle.trim().toLowerCase();
  const exact = chunks.find((c) => c.title.trim().toLowerCase() === trimmedLower);
  if (exact) return exact;

  const targetNorm = normalizeTitle(sourceTitle);
  if (!targetNorm) return chunks[0];

  const normExact = chunks.find((c) => normalizeTitle(c.title) === targetNorm);
  if (normExact) return normExact;

  const partial = chunks.find((c) => {
    const chunkNorm = normalizeTitle(c.title);
    return chunkNorm.includes(targetNorm) || targetNorm.includes(chunkNorm);
  });
  if (partial) return partial;

  // Token overlap fallback across retrieved chunks
  const targetTokens = new Set(targetNorm.split(' ').filter(Boolean));
  let bestChunk: NoteChunk | undefined;
  let bestOverlap = 0;
  for (const chunk of chunks) {
    const chunkTokens = normalizeTitle(chunk.title).split(' ').filter(Boolean);
    let overlap = 0;
    for (const token of chunkTokens) {
      if (targetTokens.has(token)) overlap += 1;
    }
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestChunk = chunk;
    }
  }

  return bestOverlap > 0 ? bestChunk : undefined;
}

function getTranscriptTail(transcript: string, maxChars = TRANSCRIPT_TAIL_CHARS): string {
  const trimmed = transcript.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const slice = trimmed.slice(-maxChars);
  const firstSpace = slice.indexOf(' ');
  return firstSpace > 0 ? slice.slice(firstSpace + 1).trim() : slice.trim();
}

function buildUserPrompt(params: {
  transcriptTail: string;
  explicitQuery?: string;
  chunks: NoteChunk[];
}): string {
  const parts: string[] = [];

  if (params.explicitQuery?.trim()) {
    parts.push(`Explicit question asked:\n${params.explicitQuery.trim()}`);
  }

  if (params.transcriptTail) {
    parts.push(`Recent meeting transcript:\n${params.transcriptTail}`);
  }

  const formattedChunks = params.chunks
    .map(
      (chunk, idx) =>
        `[Note ${idx + 1}]\nTitle: ${chunk.title}\nContent:\n${chunk.content}`,
    )
    .join('\n\n');

  parts.push(`Provided Note Chunks:\n${formattedChunks}`);

  return parts.join('\n\n');
}

function extractTextFromAnthropicMessage(
  content: Anthropic.Messages.ContentBlock[],
): string {
  return content
    .filter((block): block is Anthropic.Messages.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

export async function answerFromNotes(params: {
  transcript: string;
  notesIndex: NotesIndex;
  config: BrainConfig;
  explicitQuery?: string;
}): Promise<AnswerCard> {
  const startMs = Date.now();
  const id = randomUUID();

  if (params.notesIndex.getChunkCount() === 0) {
    return {
      id,
      lines: formatForG2([
        'No notes loaded yet.',
        'Connect Notion to search your notes.',
      ]),
      confidence: 'none',
      latencyMs: Date.now() - startMs,
    };
  }

  const apiKey = params.config.apiKey?.trim();
  if (!apiKey) {
    throw new Error('Anthropic API key is not configured on the server.');
  }

  const transcriptTail = getTranscriptTail(params.transcript);
  const searchQuery = params.explicitQuery?.trim() || transcriptTail;

  if (!searchQuery) {
    return {
      id,
      lines: ['Not in your notes.'],
      confidence: 'none',
      latencyMs: Date.now() - startMs,
    };
  }

  const retrievedChunks = params.notesIndex.search(searchQuery, 5);
  if (retrievedChunks.length === 0) {
    return {
      id,
      lines: ['Not in your notes.'],
      confidence: 'none',
      latencyMs: Date.now() - startMs,
    };
  }

  const client = new Anthropic({ apiKey });
  const model = params.config.answerModel?.trim() || DEFAULT_ANSWER_MODEL;

  const response = await client.messages.create({
    model,
    max_tokens: 300,
    temperature: 0,
    system: ANSWERER_SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: buildUserPrompt({
          transcriptTail,
          explicitQuery: params.explicitQuery,
          chunks: retrievedChunks,
        }),
      },
    ],
  });

  const rawText = extractTextFromAnthropicMessage(response.content);
  const rawJson = extractJsonObject(rawText);
  const parsed = AnswerOutputSchema.parse(rawJson);

  const formattedLines = formatForG2(parsed.lines, 3, 42);
  const joinedLower = formattedLines.join(' ').toLowerCase().replace(/\.+$/, '').trim();

  if (
    parsed.confidence === 'none' ||
    formattedLines.length === 0 ||
    joinedLower === 'not in your notes'
  ) {
    return {
      id,
      lines: ['Not in your notes.'],
      confidence: 'none',
      latencyMs: Date.now() - startMs,
    };
  }

  const matchedChunk = matchSourceChunk(parsed.sourceTitle, retrievedChunks);
  const source = matchedChunk
    ? {
        title: matchedChunk.title,
        ...(matchedChunk.url ? { url: matchedChunk.url } : {}),
      }
    : parsed.sourceTitle
      ? { title: sanitizeLensLine(parsed.sourceTitle) }
      : undefined;

  return {
    id,
    lines: formattedLines,
    ...(source ? { source } : {}),
    confidence: parsed.confidence,
    latencyMs: Date.now() - startMs,
  };
}
