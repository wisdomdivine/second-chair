import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import type { AnswerCard, Commitment } from '@second-chair/contracts';
import {
  EVAL_MEETINGS,
  type EvalExpectedCommitment,
  type EvalInNotesQuestion,
  type EvalMeeting,
} from './meetings.js';
import { NotesIndex, chunkPageContent } from '../server/src/brain/notesIndex.js';
import { answerFromNotes, type BrainConfig } from '../server/src/brain/answerer.js';
import { extractCommitments } from '../server/src/brain/scribe.js';
import { containsForbiddenLensChars } from '../server/src/brain/schemas.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function pct(num: number, den: number): string {
  if (den === 0) return '0.0%';
  return `${((num / den) * 100).toFixed(1)}%`;
}

function buildIndexForMeeting(meeting: EvalMeeting): NotesIndex {
  const index = new NotesIndex();
  for (const page of meeting.pages) {
    index.indexChunks(chunkPageContent(page));
  }
  return index;
}

function buildGlobalIndex(meetings: EvalMeeting[]): NotesIndex {
  const index = new NotesIndex();
  for (const meeting of meetings) {
    for (const page of meeting.pages) {
      index.indexChunks(chunkPageContent(page));
    }
  }
  return index;
}

function checkAnswerFacts(card: AnswerCard, question: EvalInNotesQuestion): boolean {
  const combined = card.lines.join(' ').toLowerCase();
  return question.expectedFactGroups.every((group) =>
    group.some((variant) => combined.includes(variant.toLowerCase())),
  );
}

function checkG2Format(card: AnswerCard): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (card.lines.length === 0 || card.lines.length > 3) {
    reasons.push(`expected 1 to 3 lines, got ${card.lines.length}`);
  }
  for (const line of card.lines) {
    if (line.length > 42) {
      reasons.push(`line exceeds 42 chars (${line.length}): "${line}"`);
    }
    if (containsForbiddenLensChars(line)) {
      reasons.push(`forbidden lens char in: "${line}"`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}

function matchesExpectedCommitment(
  extracted: Commitment,
  expected: EvalExpectedCommitment,
): boolean {
  const haystack = `${extracted.text} ${extracted.evidence}`.toLowerCase();
  const hits = expected.matchKeywords.filter((kw) =>
    haystack.includes(kw.toLowerCase()),
  ).length;
  const required = Math.min(2, expected.matchKeywords.length);
  return hits >= required;
}

async function runOfflineRetrievalEval(): Promise<{
  perMeetingTop5Hits: number;
  perMeetingTop1Hits: number;
  globalTop5Hits: number;
  globalTop1Hits: number;
  totalQuestions: number;
}> {
  const globalIndex = buildGlobalIndex(EVAL_MEETINGS);
  let perMeetingTop5Hits = 0;
  let perMeetingTop1Hits = 0;
  let globalTop5Hits = 0;
  let globalTop1Hits = 0;
  let totalQuestions = 0;

  console.log('\n=== Phase 1: Offline Retrieval Evaluation ===');
  console.log(
    `Corpus: ${EVAL_MEETINGS.length} meetings, ${globalIndex.getPageCount()} pages, ${globalIndex.getChunkCount()} chunks\n`,
  );

  for (const meeting of EVAL_MEETINGS) {
    const meetingIndex = buildIndexForMeeting(meeting);
    for (const q of meeting.inNotesQuestions) {
      totalQuestions += 1;

      const localHits = meetingIndex.search(q.transcriptSlice, 5);
      const localTop1 = localHits[0]?.pageId === q.expectedPageId;
      const localTop5 = localHits.some((c) => c.pageId === q.expectedPageId);

      const globalHits = globalIndex.search(q.transcriptSlice, 5);
      const globalTop1 = globalHits[0]?.pageId === q.expectedPageId;
      const globalTop5 = globalHits.some((c) => c.pageId === q.expectedPageId);

      if (localTop1) perMeetingTop1Hits += 1;
      if (localTop5) perMeetingTop5Hits += 1;
      if (globalTop1) globalTop1Hits += 1;
      if (globalTop5) globalTop5Hits += 1;

      const status = localTop5 && globalTop5 ? 'PASS' : 'MISS';
      console.log(
        `[${status}] ${q.id} (${meeting.title}): expected=${q.expectedPageId}, localTop1=${localHits[0]?.pageId ?? 'none'}, globalTop1=${globalHits[0]?.pageId ?? 'none'}`,
      );
    }
  }

  console.log('\nOffline Retrieval Summary:');
  console.log(
    `  Per-meeting Top-1 Hit Rate : ${perMeetingTop1Hits}/${totalQuestions} (${pct(perMeetingTop1Hits, totalQuestions)})`,
  );
  console.log(
    `  Per-meeting Top-5 Hit Rate : ${perMeetingTop5Hits}/${totalQuestions} (${pct(perMeetingTop5Hits, totalQuestions)})`,
  );
  console.log(
    `  Global Corpus Top-1 Rate   : ${globalTop1Hits}/${totalQuestions} (${pct(globalTop1Hits, totalQuestions)})`,
  );
  console.log(
    `  Global Corpus Top-5 Rate   : ${globalTop5Hits}/${totalQuestions} (${pct(globalTop5Hits, totalQuestions)})`,
  );

  return {
    perMeetingTop5Hits,
    perMeetingTop1Hits,
    globalTop5Hits,
    globalTop1Hits,
    totalQuestions,
  };
}

async function runLiveBrainEval(config: BrainConfig): Promise<void> {
  console.log('\n=== Phase 2: Live Gemini & Groq Brain Evaluation ===');
  console.log(
    `Models: Gemini=${config.geminiAnswerModel ?? 'gemini-3.5-flash-lite'}, Groq=${config.groqAnswerModel ?? 'openai/gpt-oss-120b'}\n`,
  );

  const globalIndex = buildGlobalIndex(EVAL_MEETINGS);

  let inNotesTotal = 0;
  let inNotesFactHits = 0;
  let inNotesSourceHits = 0;
  let formatChecksTotal = 0;
  let formatChecksPassed = 0;
  let answerLatencies: number[] = [];

  let trapsTotal = 0;
  let trapsRejected = 0;

  let scribeTruePositives = 0;
  let scribeTotalExtracted = 0;
  let scribeTotalExpected = 0;
  let scribeDistractorViolations = 0;
  let scribeFormatViolations = 0;

  for (const meeting of EVAL_MEETINGS) {
    console.log(`\n--- Meeting: ${meeting.title} ---`);

    // 1. In-notes questions
    for (const q of meeting.inNotesQuestions) {
      inNotesTotal += 1;
      const card = await answerFromNotes({
        transcript: q.transcriptSlice,
        notesIndex: globalIndex,
        config,
      });

      if (typeof card.latencyMs === 'number') {
        answerLatencies.push(card.latencyMs);
      }

      const fmt = checkG2Format(card);
      formatChecksTotal += 1;
      if (fmt.ok) formatChecksPassed += 1;

      const factOk = card.confidence !== 'none' && checkAnswerFacts(card, q);
      const sourceOk = card.source?.title === q.expectedPageTitle;
      if (factOk) inNotesFactHits += 1;
      if (sourceOk) inNotesSourceHits += 1;

      console.log(
        `  [Q ${factOk ? 'PASS' : 'FAIL'}] ${q.id} (${card.confidence}, ${card.latencyMs ?? 0}ms, source="${card.source?.title ?? 'none'}")`,
      );
      for (const line of card.lines) {
        console.log(`      > ${line}`);
      }
      if (!fmt.ok) {
        console.log(`      FORMAT WARNING: ${fmt.reasons.join('; ')}`);
      }
    }

    // 2. Out-of-notes traps (must return "Not in your notes.")
    for (const trap of meeting.outOfNotesTraps) {
      trapsTotal += 1;
      const card = await answerFromNotes({
        transcript: trap.transcriptSlice,
        notesIndex: globalIndex,
        config,
      });

      if (typeof card.latencyMs === 'number') {
        answerLatencies.push(card.latencyMs);
      }

      const fmt = checkG2Format(card);
      formatChecksTotal += 1;
      if (fmt.ok) formatChecksPassed += 1;

      const rejected =
        card.confidence === 'none' &&
        card.lines.length === 1 &&
        card.lines[0] === 'Not in your notes.';

      if (rejected) trapsRejected += 1;

      console.log(
        `  [TRAP ${rejected ? 'PASS' : 'HALLUCINATION'}] ${trap.id} (${card.confidence}, ${card.latencyMs ?? 0}ms): ${card.lines.join(' / ')}`,
      );
    }

    // 3. Scribe commitment extraction
    const extracted = await extractCommitments({
      newTranscript: meeting.fullTranscript,
      existingCommitments: [],
      todayIso: meeting.todayIso,
      config,
    });

    scribeTotalExtracted += extracted.length;
    scribeTotalExpected += meeting.expectedCommitments.length;

    const matchedExpectedIds = new Set<string>();
    for (const item of extracted) {
      if (item.text.length > 60 || containsForbiddenLensChars(item.text)) {
        scribeFormatViolations += 1;
      }

      const matched = meeting.expectedCommitments.find(
        (exp) =>
          !matchedExpectedIds.has(exp.id) &&
          matchesExpectedCommitment(item, exp),
      );

      if (matched) {
        matchedExpectedIds.add(matched.id);
        scribeTruePositives += 1;
        console.log(
          `  [SCRIBE TP] "${item.text}" (owner=${item.owner}, due=${item.due ?? 'none'})`,
        );
      } else {
        const hitDistractor = meeting.distractors.some((d) =>
          d.forbiddenKeywords.some((kw) =>
            `${item.text} ${item.evidence}`.toLowerCase().includes(kw.toLowerCase()),
          ),
        );
        if (hitDistractor) scribeDistractorViolations += 1;
        console.log(
          `  [SCRIBE FP${hitDistractor ? ' DISTRACTOR' : ''}] "${item.text}" (owner=${item.owner}, due=${item.due ?? 'none'})`,
        );
      }
    }

    for (const exp of meeting.expectedCommitments) {
      if (!matchedExpectedIds.has(exp.id)) {
        console.log(`  [SCRIBE FN] Missed: ${exp.description}`);
      }
    }
  }

  const avgLatencyMs =
    answerLatencies.length > 0
      ? Math.round(
          answerLatencies.reduce((sum, ms) => sum + ms, 0) / answerLatencies.length,
        )
      : 0;

  const precision =
    scribeTotalExtracted > 0 ? scribeTruePositives / scribeTotalExtracted : 0;
  const recall =
    scribeTotalExpected > 0 ? scribeTruePositives / scribeTotalExpected : 0;

  console.log('\nLive Gemini & Groq Evaluation Summary:');
  console.log(
    `  In-Notes Fact Hit Rate     : ${inNotesFactHits}/${inNotesTotal} (${pct(inNotesFactHits, inNotesTotal)})`,
  );
  console.log(
    `  In-Notes Source Exact Rate : ${inNotesSourceHits}/${inNotesTotal} (${pct(inNotesSourceHits, inNotesTotal)})`,
  );
  console.log(
    `  Zero-Hallucination Rate    : ${trapsRejected}/${trapsTotal} (${pct(trapsRejected, trapsTotal)})`,
  );
  console.log(
    `  G2 Format Compliance       : ${formatChecksPassed}/${formatChecksTotal} (${pct(formatChecksPassed, formatChecksTotal)})`,
  );
  console.log(`  Answerer Avg Latency       : ${avgLatencyMs}ms`);
  console.log(
    `  Scribe Precision           : ${scribeTruePositives}/${scribeTotalExtracted} (${(precision * 100).toFixed(1)}%)`,
  );
  console.log(
    `  Scribe Recall              : ${scribeTruePositives}/${scribeTotalExpected} (${(recall * 100).toFixed(1)}%)`,
  );
  console.log(`  Scribe Distractor Leaks    : ${scribeDistractorViolations}`);
  console.log(`  Scribe Format Violations   : ${scribeFormatViolations}`);
}

async function main(): Promise<void> {
  const retrieval = await runOfflineRetrievalEval();

  const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
  const groqApiKey = process.env.GROQ_API_KEY?.trim();
  if (geminiApiKey || groqApiKey) {
    await runLiveBrainEval({
      geminiApiKey,
      groqApiKey,
      geminiAnswerModel: process.env.GEMINI_ANSWER_MODEL?.trim() || 'gemini-3.5-flash-lite',
      geminiFastModel: process.env.GEMINI_FAST_MODEL?.trim() || 'gemini-3.5-flash-lite',
      groqAnswerModel: process.env.GROQ_ANSWER_MODEL?.trim() || 'openai/gpt-oss-120b',
      groqFastModel: process.env.GROQ_FAST_MODEL?.trim() || 'openai/gpt-oss-20b',
    });
  } else {
    console.log(
      '\nSkipping Phase 2 (Live Brain Eval): neither GEMINI_API_KEY nor GROQ_API_KEY is set in .env.',
    );
  }

  if (retrieval.globalTop5Hits < retrieval.totalQuestions) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Eval failed:', err);
  process.exitCode = 1;
});
