import { describe, expect, it } from 'vitest';
import type { Commitment } from '@second-chair/contracts';
import { EVAL_MEETINGS } from '../../../eval/meetings.js';
import {
  AnswerOutputSchema,
  DraftOutputSchema,
  ScribeOutputSchema,
  containsForbiddenLensChars,
  extractJsonObject,
  formatForG2,
  sanitizeLensLine,
  sanitizeMultilineCopy,
} from './schemas.js';
import { NotesIndex, chunkPageContent } from './notesIndex.js';
import { answerFromNotes } from './answerer.js';
import { deduplicateCommitments, extractCommitments } from './scribe.js';
import { draftFollowUpEmail } from './drafter.js';

describe('schemas, sanitization, and G2 formatting', () => {
  it('removes emojis, pipes, and all hyphen or dash variants while collapsing whitespace', () => {
    const dirty =
      '  🚀 Follow-up | Enterprise–tier — 99.95% SLA ✅ 👨‍👩‍👧‍👦 🇺🇸   on  2026-11-30  ';
    const clean = sanitizeLensLine(dirty);

    expect(clean).toBe(
      'Follow up Enterprise tier 99.95% SLA on November 30, 2026',
    );
    expect(containsForbiddenLensChars(clean)).toBe(false);
  });

  it('sanitizes multiline email copy preserving paragraph breaks and zero forbidden characters', () => {
    const rawBody =
      'Hi everyone,\n\nThanks for the follow-up — here are the items | due 2026-11-27 🚀.\n\n\nI will send the deck Friday.';
    const cleanBody = sanitizeMultilineCopy(rawBody);

    expect(cleanBody).toBe(
      'Hi everyone,\n\nThanks for the follow up here are the items due November 27, 2026.\n\nI will send the deck Friday.',
    );
    expect(containsForbiddenLensChars(cleanBody)).toBe(false);
  });

  it('wraps long text strictly onto at most 3 lines of <= 42 chars at word boundaries', () => {
    const input = [
      'Enterprise tier starts at $48,000 per year for 100 seats, with SAML single sign-on | 99.95% SLA 🚀 and 14-day guided onboarding.',
    ];
    const lines = formatForG2(input);

    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(3);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(42);
      expect(containsForbiddenLensChars(line)).toBe(false);
    }
    expect(lines[0]).toBe('Enterprise tier starts at $48,000 per year');
  });

  it('preserves clean semantic line breaks when input already fits G2 limits', () => {
    const lines = formatForG2([
      'Enterprise starts at $48,000 per year.',
      'Includes 100 seats and SAML SSO.',
      '14 day guided onboarding included.',
    ]);

    expect(lines).toEqual([
      'Enterprise starts at $48,000 per year.',
      'Includes 100 seats and SAML SSO.',
      '14 day guided onboarding included.',
    ]);
  });

  it('safely breaks unbroken tokens longer than maxChars without exceeding limit', () => {
    const longToken = 'a'.repeat(95);
    const lines = formatForG2([longToken], 3, 42);

    expect(lines.length).toBeLessThanOrEqual(3);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(42);
    }
  });

  it('truncates extreme overflow cleanly with ellipsis within 42 chars', () => {
    const huge =
      'This is a very long paragraph with many detailed facts about enterprise contracts, multi year discounts, onboarding timelines, audit certifications, backups, and security reviews that definitely cannot fit inside one hundred and twenty six characters on smart glasses.';
    const lines = formatForG2([huge], 3, 42);

    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(42);
      expect(containsForbiddenLensChars(line)).toBe(false);
    }
    expect(lines[2]!.endsWith('...')).toBe(true);
  });

  it('validates AnswerOutputSchema, ScribeOutputSchema, and DraftOutputSchema', () => {
    const validAnswer = AnswerOutputSchema.parse({
      lines: ['Enterprise starts at $48,000 per year.'],
      sourceTitle: 'Enterprise Pricing Schedule Q4',
      confidence: 'high',
    });
    expect(validAnswer.confidence).toBe('high');
    expect(validAnswer.sourceTitle).toBe('Enterprise Pricing Schedule Q4');

    const noneAnswer = AnswerOutputSchema.parse({
      lines: ['Not in your notes.'],
      sourceTitle: '',
      confidence: 'none',
    });
    expect(noneAnswer.sourceTitle).toBeUndefined();

    expect(() =>
      AnswerOutputSchema.parse({
        lines: ['Hello'],
        confidence: 'medium',
      }),
    ).toThrow();

    expect(() =>
      AnswerOutputSchema.parse({
        lines: [],
        confidence: 'high',
      }),
    ).toThrow();

    const validScribe = ScribeOutputSchema.parse({
      commitments: [
        {
          text: 'Send pricing deck to Amara',
          owner: 'me',
          due: '2026-11-27',
          evidence: 'I will send the pricing deck to Amara on Friday.',
        },
        {
          text: 'Confirm Net 45 wording with finance',
          owner: 'Devon',
          due: 'next Monday', // invalid non-ISO date safely normalized to undefined
          evidence: 'I will confirm Net 45 wording with finance.',
        },
      ],
    });
    expect(validScribe.commitments).toHaveLength(2);
    expect(validScribe.commitments[0]?.due).toBe('2026-11-27');
    expect(validScribe.commitments[1]?.due).toBeUndefined();

    const validDraft = DraftOutputSchema.parse({
      subject: 'Follow up from today',
      body: 'Hi everyone, thanks for meeting today.',
    });
    expect(validDraft.subject).toBe('Follow up from today');

    expect(() =>
      DraftOutputSchema.parse({ subject: '', body: 'Hello' }),
    ).toThrow();
  });

  it('extracts JSON objects from fenced markdown and prose wrapped responses', () => {
    const fenced =
      'Sure, here is the JSON:\n```json\n{"lines":["Not in your notes."],"sourceTitle":null,"confidence":"none"}\n```';
    const parsed = AnswerOutputSchema.parse(extractJsonObject(fenced));
    expect(parsed.confidence).toBe('none');
  });
});

describe('chunkPageContent', () => {
  it('splits multi section content cleanly with deterministic IDs within maxChars', () => {
    const page = EVAL_MEETINGS[0]!.pages[0]!;
    const first = chunkPageContent(page, 350);
    const second = chunkPageContent(page, 350);

    expect(first.length).toBeGreaterThanOrEqual(2);
    expect(first.map((c) => c.id)).toEqual(second.map((c) => c.id));
    for (const chunk of first) {
      expect(chunk.pageId).toBe(page.pageId);
      expect(chunk.title).toBe(page.title);
      expect(chunk.url).toBe(page.url);
      expect(chunk.content.length).toBeLessThanOrEqual(350);
    }
  });

  it('splits a single long paragraph into sentence chunks without dropping content', () => {
    const longParagraph = Array.from(
      { length: 12 },
      (_, idx) => `Sentence number ${idx + 1} explains an important policy detail clearly.`,
    ).join(' ');

    const chunks = chunkPageContent(
      {
        pageId: 'long-para',
        title: 'Long Policy',
        content: longParagraph,
      },
      200,
    );

    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(200);
    }
    expect(chunks.map((c) => c.content).join(' ')).toContain('Sentence number 12');
  });

  it('returns empty array for empty or whitespace content', () => {
    expect(
      chunkPageContent({
        pageId: 'empty',
        title: 'Blank Page',
        content: '   \n\n  ',
      }),
    ).toEqual([]);
  });
});

describe('NotesIndex retrieval across eval corpus', () => {
  it('tracks chunk and page counts accurately, handles re indexing, and clears cleanly', () => {
    const index = new NotesIndex();
    const meeting = EVAL_MEETINGS[0]!;
    const chunks = meeting.pages.flatMap((page) => chunkPageContent(page, 400));

    index.indexChunks(chunks);
    expect(index.getPageCount()).toBe(meeting.pages.length);
    expect(index.getChunkCount()).toBe(chunks.length);

    // Re indexing identical chunks should not throw or inflate counts
    index.indexChunks(chunks);
    expect(index.getPageCount()).toBe(meeting.pages.length);
    expect(index.getChunkCount()).toBe(chunks.length);

    index.clear();
    expect(index.getPageCount()).toBe(0);
    expect(index.getChunkCount()).toBe(0);
    expect(index.search('Enterprise pricing')).toEqual([]);
  });

  it('retrieves the exact target page for every planted question across all 5 meetings in a combined index', () => {
    const globalIndex = new NotesIndex();
    for (const meeting of EVAL_MEETINGS) {
      for (const page of meeting.pages) {
        globalIndex.indexChunks(chunkPageContent(page, 700));
      }
    }

    expect(globalIndex.getPageCount()).toBe(15);

    for (const meeting of EVAL_MEETINGS) {
      for (const question of meeting.inNotesQuestions) {
        const hits = globalIndex.search(question.transcriptSlice, 5);
        expect(hits.length).toBeGreaterThan(0);
        const pageIds = hits.map((h) => h.pageId);
        expect(
          pageIds,
          `Expected ${question.expectedPageId} in top 5 for ${question.id}, got ${pageIds.join(', ')}`,
        ).toContain(question.expectedPageId);
      }
    }
  });

  it('handles 60 second conversational transcripts with early small talk and tail question', () => {
    const index = new NotesIndex();
    for (const meeting of EVAL_MEETINGS) {
      for (const page of meeting.pages) {
        index.indexChunks(chunkPageContent(page, 700));
      }
    }

    const longTranscript =
      'Hey everyone, sorry I am running a minute behind, my coffee machine broke this morning and then the train stopped twice near downtown. Anyway it is really great to see all of you on video again, hope everyone had a relaxing weekend with family. Earlier we chatted briefly about lunch options and the office thermostat being way too cold on Tuesday afternoons. Alright let us switch gears before our customer joins. Quick check for our security Q and A: which AWS region do we support for European data residency and how many days are encrypted backups retained?';

    const hits = index.search(longTranscript, 5);
    expect(hits[0]?.pageId).toBe('data-residency');
  });

  it('falls back to fuzzy and prefix matching for typos and partial terms', () => {
    const index = new NotesIndex();
    for (const page of EVAL_MEETINGS[4]!.pages) {
      index.indexChunks(chunkPageContent(page, 700));
    }

    // Typo "Meridien" and prefix "escalat"
    const hits = index.search('Meridien escalat', 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.pageId === 'meridian-tickets')).toBe(true);
  });
});

describe('Brain guard rails and commitment deduplication', () => {
  it('returns clear empty notes card when NotesIndex has zero chunks', async () => {
    const emptyIndex = new NotesIndex();
    const card = await answerFromNotes({
      transcript: 'What is our enterprise pricing?',
      notesIndex: emptyIndex,
      config: {},
    });

    expect(card.confidence).toBe('none');
    expect(card.lines).toEqual([
      'No notes loaded yet.',
      'Connect Notion to search your notes.',
    ]);
    expect(card.id).toBeTruthy();
    expect(typeof card.latencyMs).toBe('number');
  });

  it('throws clear error when both Gemini and Groq API keys are missing across brain functions', async () => {
    const index = new NotesIndex();
    index.indexChunks(chunkPageContent(EVAL_MEETINGS[0]!.pages[0]!));

    await expect(
      answerFromNotes({
        transcript: 'What is our Enterprise tier pricing?',
        notesIndex: index,
        config: {},
      }),
    ).rejects.toThrow('Add a Gemini or Groq API key on the server to enable live AI.');

    await expect(
      extractCommitments({
        newTranscript: 'I will send the deck to Amara Friday.',
        existingCommitments: [],
        config: {},
      }),
    ).rejects.toThrow('Add a Gemini or Groq API key on the server to enable live AI.');

    await expect(
      draftFollowUpEmail({
        approvedCommitments: [],
        config: {},
      }),
    ).rejects.toThrow('Add a Gemini or Groq API key on the server to enable live AI.');
  });

  it('returns empty array for empty transcript in extractCommitments without needing API key', async () => {
    const items = await extractCommitments({
      newTranscript: '   ',
      existingCommitments: [],
      config: {},
    });
    expect(items).toEqual([]);
  });

  it('deduplicates paraphrased and overlapping commitments while keeping distinct tasks', () => {
    const existing: Commitment[] = [
      {
        id: 'c-1',
        text: 'Send Enterprise pricing deck to Amara',
        owner: 'me',
        due: '2026-11-27',
        evidence: 'I will send the updated Enterprise pricing deck to Amara by Friday.',
        status: 'pending',
      },
    ];

    const candidates: Commitment[] = [
      {
        id: 'c-2',
        text: 'Send pricing deck to Amara Friday',
        owner: 'me',
        due: '2026-11-27',
        evidence: 'I will send the pricing deck to Amara by Friday.',
        status: 'pending',
      },
      {
        id: 'c-3',
        text: 'Confirm Net 45 language with finance',
        owner: 'Devon',
        due: '2026-11-30',
        evidence: 'I will confirm the Net 45 language with finance on Monday.',
        status: 'pending',
      },
      {
        id: 'c-4',
        text: 'Confirm Net 45 wording with finance',
        owner: 'Devon',
        due: '2026-11-30',
        evidence: 'Sure, I will confirm the Net 45 language with finance on Monday.',
        status: 'pending',
      },
    ];

    const deduped = deduplicateCommitments(candidates, existing);
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.id).toBe('c-3');
  });
});
