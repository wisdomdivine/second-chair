import { z } from 'zod';

const EMOJI_REGEX =
  /[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Regional_Indicator}\p{Emoji_Modifier}\u200D\uFE0E\uFE0F\u20E3]/gu;

const PIPE_REGEX = /[|¦｜]+/g;

const HYPHEN_DASH_REGEX = /[\u002D\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]+/g;

const ISO_DATE_INLINE_REGEX = /\b(\d{4}-\d{2}-\d{2})\b/g;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function isValidIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function formatIsoDatePlainEnglish(isoDate: string): string | null {
  if (!isValidIsoDate(isoDate)) return null;
  const [yearStr, monthStr, dayStr] = isoDate.split('-');
  const monthName = MONTH_NAMES[Number(monthStr) - 1];
  if (!monthName) return null;
  return `${monthName} ${Number(dayStr)}, ${yearStr}`;
}

export function replaceIsoDatesWithPlainEnglish(text: string): string {
  return text.replace(ISO_DATE_INLINE_REGEX, (match) => {
    return formatIsoDatePlainEnglish(match) ?? match;
  });
}

export const AnswerOutputSchema = z.object({
  lines: z.array(z.string().trim().min(1)).min(1),
  sourceTitle: z
    .string()
    .nullable()
    .optional()
    .transform((value) => {
      const trimmed = value?.trim();
      return trimmed && trimmed.length > 0 ? trimmed : undefined;
    }),
  confidence: z.enum(['high', 'low', 'none']),
});

export type AnswerOutput = z.infer<typeof AnswerOutputSchema>;

export const ScribeCommitmentItemSchema = z.object({
  text: z.string().trim().min(1),
  owner: z.string().trim().min(1),
  due: z
    .string()
    .nullable()
    .optional()
    .transform((value) => {
      const trimmed = value?.trim();
      if (!trimmed) return undefined;
      return isValidIsoDate(trimmed) ? trimmed : undefined;
    }),
  evidence: z.string().trim().min(1),
});

export const ScribeOutputSchema = z.object({
  commitments: z.array(ScribeCommitmentItemSchema),
});

export type ScribeOutput = z.infer<typeof ScribeOutputSchema>;

export const DraftOutputSchema = z.object({
  subject: z.string().trim().min(1),
  body: z.string().trim().min(1),
});

export type DraftOutput = z.infer<typeof DraftOutputSchema>;

export function containsForbiddenLensChars(text: string): boolean {
  EMOJI_REGEX.lastIndex = 0;
  PIPE_REGEX.lastIndex = 0;
  HYPHEN_DASH_REGEX.lastIndex = 0;
  return (
    EMOJI_REGEX.test(text) ||
    PIPE_REGEX.test(text) ||
    HYPHEN_DASH_REGEX.test(text)
  );
}

/**
 * Strips emojis, pipes, and hyphens/dashes (replacing hyphens between words
 * with spaces) and collapses extra whitespace for clean Even G2 lens display.
 */
export function sanitizeLensLine(text: string): string {
  const withPlainDates = replaceIsoDatesWithPlainEnglish(text);
  return withPlainDates
    .replace(EMOJI_REGEX, ' ')
    .replace(PIPE_REGEX, ' ')
    .replace(HYPHEN_DASH_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?<=\w)\s+([.,!?;:])/g, '$1')
    .trim();
}

/**
 * Sanitizes multi-line copy (such as drafted email bodies) while preserving
 * paragraph and line breaks and guaranteeing zero emojis, pipes, or hyphens.
 */
export function sanitizeMultilineCopy(text: string): string {
  const normalized = replaceIsoDatesWithPlainEnglish(text).replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n').map((line) => sanitizeLensLine(line));

  const output: string[] = [];
  let consecutiveEmpty = 0;

  for (const line of lines) {
    if (line.length === 0) {
      consecutiveEmpty += 1;
      if (output.length > 0 && consecutiveEmpty === 1) {
        output.push('');
      }
    } else {
      consecutiveEmpty = 0;
      output.push(line);
    }
  }

  while (output.length > 0 && output[output.length - 1] === '') {
    output.pop();
  }

  return output.join('\n');
}

function wrapSingleLine(text: string, maxChars: number): string[] {
  if (maxChars <= 0) return [];
  if (text.length <= maxChars) return [text];

  const words = text.split(' ').filter(Boolean);
  const wrapped: string[] = [];
  let current = '';

  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        wrapped.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxChars) {
        const piece = word.slice(i, i + maxChars);
        if (piece.length === maxChars) {
          wrapped.push(piece);
        } else {
          current = piece;
        }
      }
      continue;
    }

    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      wrapped.push(current);
      current = word;
    }
  }

  if (current) {
    wrapped.push(current);
  }

  return wrapped;
}

function truncateLineWithEllipsis(line: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  if (maxChars <= 3) return line.slice(0, maxChars);

  const budget = maxChars - 3;
  if (line.length <= budget) {
    const cleaned = line.replace(/[,;:.\s]+$/, '').trim();
    return cleaned ? `${cleaned}...` : `${line.slice(0, budget)}...`;
  }

  const window = line.slice(0, budget + 1);
  const lastSpace = window.lastIndexOf(' ');
  let cut = lastSpace > 0 ? window.slice(0, lastSpace) : line.slice(0, budget);
  cut = cut.replace(/[,;:.\s]+$/, '').trim();
  if (!cut) {
    cut = line.slice(0, budget).trim();
  }
  return `${cut}...`;
}

/**
 * Sanitizes and wraps text onto at most `maxLines` lines where every line is
 * guaranteed to be <= `maxChars` characters, breaking cleanly at word boundaries.
 */
export function formatForG2(
  lines: string[],
  maxLines = 3,
  maxChars = 42,
): string[] {
  if (maxLines <= 0 || maxChars <= 0) return [];

  const sanitized = lines
    .flatMap((line) => line.split(/\r?\n/))
    .map((line) => sanitizeLensLine(line))
    .filter((line) => line.length > 0);

  if (sanitized.length === 0) return [];

  // Preserve intentional line breaks when they fit within maxLines
  const preserved: string[] = [];
  for (const line of sanitized) {
    preserved.push(...wrapSingleLine(line, maxChars));
  }

  if (preserved.length <= maxLines) {
    return preserved;
  }

  // Otherwise reflow cleanly across the available lines
  const reflowed = wrapSingleLine(sanitized.join(' '), maxChars);
  if (reflowed.length <= maxLines) {
    return reflowed;
  }

  const trimmed = reflowed.slice(0, maxLines);
  trimmed[maxLines - 1] = truncateLineWithEllipsis(
    trimmed[maxLines - 1] ?? '',
    maxChars,
  );
  return trimmed;
}

/**
 * Extracts and parses a JSON object from an LLM text response, handling
 * optional markdown code fences and surrounding prose.
 */
export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Model returned an empty response.');
  }

  // Try direct parse first
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall through to fence/brace extraction
  }

  // Strip ```json ... ``` or ``` ... ``` fences
  const fencedMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fencedMatch?.[1]) {
    const insideFence = fencedMatch[1].trim();
    try {
      return JSON.parse(insideFence);
    } catch {
      // Fall through to brace matching
    }
  }

  // Extract outermost balanced JSON object
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const candidate = trimmed.slice(firstBrace, lastBrace + 1);
    return JSON.parse(candidate);
  }

  throw new Error('Model response did not contain a valid JSON object.');
}
