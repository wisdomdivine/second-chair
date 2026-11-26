import { measureTextWrap } from '@evenrealities/pretext';
import type { AnswerCard, Commitment, FinalizeResult, GlassesScreen } from '@second-chair/contracts';

const INNER_WIDTH = 568; // 576 - 2 * 4px padding
const MAX_LINE_CHARS = 42;

export interface FormattedLensScreen {
  screen: GlassesScreen;
  headline: string;
  lines: string[];
  footer: string;
  rawText: string;
}

export function cleanPlainText(input: string): string {
  return input
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/[|]/g, ' ')
    .replace(/[—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function wrapForLens(text: string, maxLines = 3): string[] {
  const cleaned = cleanPlainText(text);
  if (!cleaned) return [];

  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    let fits = candidate.length <= MAX_LINE_CHARS;
    if (fits) {
      try {
        fits = measureTextWrap(candidate, INNER_WIDTH).lineCount <= 1;
      } catch {
        fits = candidate.length <= MAX_LINE_CHARS;
      }
    }

    if (fits) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) return lines;
      }
      current = word.slice(0, MAX_LINE_CHARS);
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  return lines.slice(0, maxLines);
}

export function formatElapsedClock(elapsedSec: number): string {
  const mins = Math.floor(elapsedSec / 60);
  const secs = Math.floor(elapsedSec % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatScreenForG2(params: {
  screen: GlassesScreen;
  elapsedSec: number;
  capturedCount: number;
  answer: AnswerCard | null;
  asking: boolean;
  pairingCode: string | null;
  reviewCommitment: Commitment | null;
  reviewIndex: number;
  reviewTotal: number;
  finalizeResult: FinalizeResult | null;
}): FormattedLensScreen {
  const {
    screen,
    elapsedSec,
    capturedCount,
    answer,
    asking,
    pairingCode,
    reviewCommitment,
    reviewIndex,
    reviewTotal,
    finalizeResult,
  } = params;

  if (screen === 'PAIR') {
    const code = pairingCode ? pairingCode.split('').join(' ') : 'WAIT';
    const lines = [code, 'Open phone pairing page'];
    const footer = 'Tap to continue';
    return {
      screen,
      headline: 'Connect Gmail',
      lines,
      footer,
      rawText: `Connect Gmail\n\n${code}\nOpen phone pairing page\n\n${footer}`,
    };
  }

  if (screen === 'LISTENING') {
    const clock = formatElapsedClock(elapsedSec);
    const promiseWord = capturedCount === 1 ? 'promise' : 'promises';
    const headline = asking ? 'Checking notes' : `Listening  ${clock}`;
    const lines = asking
      ? ['Searching your Notion notes']
      : [`${capturedCount} ${promiseWord} caught`];
    const footer = 'Tap to ask   Swipe to finish';
    return {
      screen,
      headline,
      lines,
      footer,
      rawText: `${headline}\n\n${lines.join('\n')}\n\n${footer}`,
    };
  }

  if (screen === 'ANSWER') {
    const answerLines =
      answer && answer.lines.length > 0
        ? answer.lines.slice(0, 3).map((line) => cleanPlainText(line).slice(0, MAX_LINE_CHARS))
        : ['Not in your notes.'];
    const sourceText = answer?.source?.title
      ? `Source: ${cleanPlainText(answer.source.title).slice(0, 34)}`
      : 'Tap to return';
    return {
      screen,
      headline: 'Answer',
      lines: answerLines,
      footer: sourceText,
      rawText: `${answerLines.join('\n')}\n\n${sourceText}`,
    };
  }

  if (screen === 'REVIEW') {
    if (!reviewCommitment) {
      return {
        screen,
        headline: 'Review',
        lines: ['No promises caught in this meeting.'],
        footer: 'Tap to finish',
        rawText: 'Review\n\nNo promises caught in this meeting.\n\nTap to finish',
      };
    }

    const counter = `Promise ${reviewIndex + 1} of ${reviewTotal}`;
    const wrapped = wrapForLens(reviewCommitment.text, 2);
    const metaParts = [cleanPlainText(reviewCommitment.owner)];
    if (reviewCommitment.due) {
      metaParts.push(cleanPlainText(reviewCommitment.due));
    }
    const metaLine = metaParts.filter(Boolean).join('   ');
    const lines = metaLine ? [...wrapped, metaLine] : wrapped;
    const footer = 'Tap to save   Swipe to skip';
    return {
      screen,
      headline: counter,
      lines: lines.slice(0, 3),
      footer,
      rawText: `${counter}\n\n${lines.slice(0, 3).join('\n')}\n\n${footer}`,
    };
  }

  if (screen === 'DONE') {
    const taskCount = finalizeResult?.notionTasks.length ?? 0;
    const taskWord = taskCount === 1 ? 'task' : 'tasks';
    const draftLine = finalizeResult?.gmailDraftUrl
      ? '1 draft saved in Gmail.'
      : finalizeResult?.gmailDraftPreview
        ? 'Draft ready on your phone.'
        : 'No email draft needed.';
    const lines = [`${taskCount} ${taskWord} saved to Notion.`, draftLine, 'Nothing sent.'];
    const footer = 'Tap for next meeting';
    return {
      screen,
      headline: 'Meeting complete',
      lines,
      footer,
      rawText: `${lines.join('\n')}\n\n${footer}`,
    };
  }

  // IDLE
  return {
    screen: 'IDLE',
    headline: 'Second Chair',
    lines: ['Tap to start'],
    footer: 'Ready for your meeting',
    rawText: 'Second Chair\n\nTap to start',
  };
}
