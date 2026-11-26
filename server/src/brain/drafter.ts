import Anthropic from '@anthropic-ai/sdk';
import type { Commitment } from '@second-chair/contracts';
import type { BrainConfig } from './answerer.js';
import {
  DraftOutputSchema,
  extractJsonObject,
  formatIsoDatePlainEnglish,
  sanitizeLensLine,
  sanitizeMultilineCopy,
} from './schemas.js';

const DEFAULT_FAST_MODEL = 'claude-haiku-5-5';

const DRAFTER_SYSTEM_PROMPT = `You are Second Chair Drafter, an assistant that writes brief, clear follow up emails saved as Gmail drafts.

Write a concise plain English follow up email based ONLY on the approved meeting commitments provided.

Strict rules:
1. Keep the body to 3 to 5 sentences total in plain everyday English.
2. Clearly include every approved task along with its owner and due date when provided. When an owner is "me", write in first person ("I will ...").
3. NEVER invent recipients, email addresses, people, tasks, or dates that were not provided. Use a neutral opening such as "Hi everyone," or "Thanks for meeting today." Do not guess anyone's name in the greeting.
4. NEVER include email headers like "To:", "From:", or "Subject:" inside the body.
5. STRICT CHARACTER BAN across both "subject" and "body":
   - NO emojis.
   - NO pipes (|).
   - NO hyphens (-), en dashes (–), em dashes (—), or bullet dashes.
   - Write "follow up" (never "follow-up"), write dates in words like "November 27, 2026" (never numeric dashed dates), and write tasks as clean sentences instead of bullet lists.
6. Keep the subject short and clear (for example "Follow up from today" or "Follow up on Pricing Review").

Return ONLY a valid JSON object matching this shape with no commentary:
{"subject": "Follow up from today", "body": "Hi everyone,..."}`;

function formatCommitmentLineForPrompt(item: Commitment, index: number): string {
  const cleanText = sanitizeLensLine(item.text);
  const ownerLabel =
    item.owner.trim().toLowerCase() === 'me'
      ? 'me (the sender)'
      : sanitizeLensLine(item.owner);
  const duePlain = item.due ? formatIsoDatePlainEnglish(item.due) : null;
  const dueClause = duePlain ? `, due ${duePlain}` : ', no due date specified';
  return `${index + 1}. Task: ${cleanText} (owner: ${ownerLabel}${dueClause})`;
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

export async function draftFollowUpEmail(params: {
  approvedCommitments: Commitment[];
  meetingTitle?: string;
  config: BrainConfig;
}): Promise<{ subject: string; body: string }> {
  const apiKey = params.config.apiKey?.trim();
  if (!apiKey) {
    throw new Error('Anthropic API key is not configured on the server.');
  }

  const cleanTitle = params.meetingTitle
    ? sanitizeLensLine(params.meetingTitle)
    : undefined;

  const taskSummary =
    params.approvedCommitments.length > 0
      ? params.approvedCommitments
          .map((item, idx) => formatCommitmentLineForPrompt(item, idx))
          .join('\n')
      : 'No specific action items were approved. Write a brief 3 sentence thank you follow up without inventing any tasks.';

  const userPrompt = `${cleanTitle ? `Meeting title: ${cleanTitle}\n\n` : ''}Approved commitments to include:\n${taskSummary}`;

  const client = new Anthropic({ apiKey });
  const model = params.config.fastModel?.trim() || DEFAULT_FAST_MODEL;

  const response = await client.messages.create({
    model,
    max_tokens: 450,
    temperature: 0.2,
    system: DRAFTER_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userPrompt }],
  });

  const rawText = extractTextFromAnthropicMessage(response.content);
  const rawJson = extractJsonObject(rawText);
  const parsed = DraftOutputSchema.parse(rawJson);

  const subject = sanitizeLensLine(parsed.subject) || 'Follow up from today';
  const body = sanitizeMultilineCopy(parsed.body);

  return { subject, body };
}
