import { randomUUID } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import type { Commitment } from '@second-chair/contracts';
import type { BrainConfig } from './answerer.js';
import {
  ScribeOutputSchema,
  extractJsonObject,
  formatForG2,
  sanitizeLensLine,
} from './schemas.js';

const DEFAULT_FAST_MODEL = 'claude-haiku-5-5';
const MAX_COMMITMENT_CHARS = 60;

const DEDUPE_STOP_WORDS = new Set([
  'a', 'about', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'into', 'it',
  'of', 'on', 'or', 'out', 'over', 'that', 'the', 'them', 'this', 'to', 'up',
  'with',
]);

const SCRIBE_SYSTEM_PROMPT = `You are Second Chair Scribe, a conservative commitment extractor for live business meetings.

Extract ONLY explicit, unambiguous commitments where a specific person clearly promises, agrees, or volunteers to complete a concrete action after the meeting.

DO extract:
- Clear first person promises: "I will send the pricing deck to Amara on Friday."
- Clear delegated tasks that the named person explicitly accepts: "Marcus, can you send the SOC 2 report tomorrow?" followed by "Yes, I will send it tomorrow morning."
- Clear volunteered follow ups by a named speaker: "Elena here, I will update the launch checklist by Wednesday."

DO NOT extract:
- Vague ideas, brainstorms, or someday wishes ("We should probably revisit onboarding next year").
- Unassigned suggestions ("Someone ought to look into that eventually").
- Hypotheticals or conditionals not agreed to ("If we expand to Germany we might hire a rep").
- Past actions already completed ("I already sent the proposal yesterday").
- Unaccepted questions ("Could we maybe add dark mode?" without an explicit agreement to do it).
- General meeting wrap up remarks ("Let's stay in touch" or "Let's chat again next quarter").
- Duplicates of commitments already listed in Existing Commitments.

Field rules:
- "text": verb first action item, maximum 60 characters, plain everyday English. NEVER use emojis, pipes (|), hyphens (-), en dashes (–), or em dashes (—). Use spaces instead of hyphens (for example "Follow up with legal", "Share SOC 2 letter").
- "owner": the person's name as spoken (for example "Marcus", "Elena"), or "me" when the speaker promises in first person ("I", "I'll", "I will") without naming themselves.
- "due": ISO date YYYY-MM-DD ONLY if a specific date or relative day/timeframe can be resolved from Today's date calendar below; otherwise null. Never guess a date.
- "evidence": the exact short verbatim sentence or clause from the transcript showing the commitment.

Return ONLY a valid JSON object matching this shape with no commentary:
{"commitments": [{"text": "Send pricing deck to Amara", "owner": "me", "due": "2026-11-27", "evidence": "I will send the pricing deck to Amara on Friday."}]}
If there are no explicit new commitments, return {"commitments": []}.`;

function buildDateReference(todayIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayIso);
  if (!match) return `Today is ${todayIso}.`;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const base = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const weekdayFmt = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    timeZone: 'UTC',
  });

  const todayWeekday = weekdayFmt.format(base);
  const upcoming: string[] = [];
  for (let offset = 1; offset <= 7; offset += 1) {
    const next = new Date(base.getTime() + offset * 86_400_000);
    const iso = next.toISOString().slice(0, 10);
    upcoming.push(`${weekdayFmt.format(next)} is ${iso}`);
  }

  return `Today is ${todayIso} (${todayWeekday}). Upcoming days: ${upcoming.join(', ')}.`;
}

function normalizeForComparison(text: string): string {
  return sanitizeLensLine(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMeaningfulTokens(text: string): Set<string> {
  const tokens = normalizeForComparison(text)
    .split(' ')
    .filter((token) => token.length >= 2 && !DEDUPE_STOP_WORDS.has(token));
  return new Set(tokens);
}

function normalizeOwner(owner: string): string {
  return sanitizeLensLine(owner).toLowerCase().trim();
}

export function isDuplicateCommitment(
  candidate: Pick<Commitment, 'text' | 'owner' | 'evidence'>,
  existing: Pick<Commitment, 'text' | 'owner' | 'evidence'>,
): boolean {
  const candNorm = normalizeForComparison(candidate.text);
  const existNorm = normalizeForComparison(existing.text);

  if (!candNorm || !existNorm) return false;
  if (candNorm === existNorm) return true;

  // Substring check when shorter phrase is substantial
  const shorter = candNorm.length <= existNorm.length ? candNorm : existNorm;
  const longer = candNorm.length <= existNorm.length ? existNorm : candNorm;
  if (shorter.length >= 12 && longer.includes(shorter)) {
    return true;
  }

  // Exact or near-exact evidence sentence duplicate
  const candEvidence = normalizeForComparison(candidate.evidence);
  const existEvidence = normalizeForComparison(existing.evidence);
  if (
    candEvidence.length >= 18 &&
    existEvidence.length >= 18 &&
    (candEvidence === existEvidence ||
      candEvidence.includes(existEvidence) ||
      existEvidence.includes(candEvidence))
  ) {
    return true;
  }

  // Token overlap comparison
  const candTokens = extractMeaningfulTokens(candidate.text);
  const existTokens = extractMeaningfulTokens(existing.text);
  if (candTokens.size === 0 || existTokens.size === 0) return false;

  let intersection = 0;
  for (const token of candTokens) {
    if (existTokens.has(token)) {
      intersection += 1;
    }
  }

  if (intersection < 2) return false;

  const union = candTokens.size + existTokens.size - intersection;
  const jaccard = intersection / union;
  const overlapCoeff = intersection / Math.min(candTokens.size, existTokens.size);

  const candOwner = normalizeOwner(candidate.owner);
  const existOwner = normalizeOwner(existing.owner);
  const compatibleOwner =
    candOwner === existOwner || candOwner === 'me' || existOwner === 'me';

  if (compatibleOwner && (jaccard >= 0.55 || overlapCoeff >= 0.75)) {
    return true;
  }

  return jaccard >= 0.75;
}

export function deduplicateCommitments(
  candidates: Commitment[],
  existingCommitments: Commitment[],
): Commitment[] {
  const accepted: Commitment[] = [];

  for (const candidate of candidates) {
    const duplicateOfExisting = existingCommitments.some((existing) =>
      isDuplicateCommitment(candidate, existing),
    );
    if (duplicateOfExisting) continue;

    const duplicateInBatch = accepted.some((prior) =>
      isDuplicateCommitment(candidate, prior),
    );
    if (duplicateInBatch) continue;

    accepted.push(candidate);
  }

  return accepted;
}

function formatCommitmentText(text: string): string {
  const formatted = formatForG2([text], 1, MAX_COMMITMENT_CHARS)[0];
  return formatted ?? '';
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

export async function extractCommitments(params: {
  newTranscript: string;
  existingCommitments: Commitment[];
  todayIso?: string;
  config: BrainConfig;
}): Promise<Commitment[]> {
  const transcript = params.newTranscript.trim();
  if (!transcript) {
    return [];
  }

  const apiKey = params.config.apiKey?.trim();
  if (!apiKey) {
    throw new Error('Anthropic API key is not configured on the server.');
  }

  const todayIso =
    params.todayIso?.trim() || new Date().toISOString().slice(0, 10);

  const existingSummary =
    params.existingCommitments.length > 0
      ? params.existingCommitments
          .map(
            (item, idx) =>
              `${idx + 1}. ${item.text} (owner: ${item.owner}${item.due ? `, due: ${item.due}` : ''})`,
          )
          .join('\n')
      : 'None yet.';

  const userPrompt = `${buildDateReference(todayIso)}

Existing Commitments (do not duplicate these):
${existingSummary}

New Transcript Segment:
${transcript}`;

  const client = new Anthropic({ apiKey });
  const model = params.config.fastModel?.trim() || DEFAULT_FAST_MODEL;

  const response = await client.messages.create({
    model,
    max_tokens: 600,
    temperature: 0,
    system: SCRIBE_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userPrompt }],
  });

  const rawText = extractTextFromAnthropicMessage(response.content);
  const rawJson = extractJsonObject(rawText);
  const parsed = ScribeOutputSchema.parse(rawJson);

  const candidates: Commitment[] = [];
  for (const item of parsed.commitments) {
    const cleanText = formatCommitmentText(item.text);
    if (!cleanText) continue;

    const cleanOwner = sanitizeLensLine(item.owner) || 'me';
    const cleanEvidence = item.evidence.replace(/\s+/g, ' ').trim();
    if (!cleanEvidence) continue;

    candidates.push({
      id: randomUUID(),
      text: cleanText,
      owner: cleanOwner,
      ...(item.due ? { due: item.due } : {}),
      evidence: cleanEvidence,
      status: 'pending',
    });
  }

  return deduplicateCommitments(candidates, params.existingCommitments);
}
