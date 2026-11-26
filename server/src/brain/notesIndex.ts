import MiniSearch, { type SearchResult } from 'minisearch';
import type { NoteChunk } from '@second-chair/contracts';

const STOP_WORDS = new Set([
  // Standard English stop words
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and',
  'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below',
  'between', 'both', 'but', 'by', 'can', 'could', 'did', 'do', 'does', 'doing',
  'don', 'down', 'during', 'each', 'few', 'for', 'from', 'further', 'had', 'has',
  'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself',
  'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just',
  'll', 'm', 'me', 'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'now',
  'of', 'off', 'on', 'once', 'only', 'or', 'other', 'our', 'ours', 'ourselves',
  'out', 'over', 'own', 're', 's', 'same', 'she', 'should', 'so', 'some', 'such',
  't', 'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then',
  'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too', 'under',
  'until', 'up', 've', 'very', 'was', 'we', 'were', 'what', 'when', 'where',
  'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'won', 'would', 'you',
  'your', 'yours', 'yourself', 'yourselves',
  // Conversational meeting filler & chatter words
  'actually', 'ah', 'alright', 'also', 'already', 'anyway', 'anyways', 'ask',
  'asked', 'asking', 'awesome', 'basically', 'bit', 'catching', 'chatting',
  'check', 'checking', 'cool', 'curious', 'definitely', 'didn', 'doesn', 'don',
  'earlier', 'either', 'er', 'even', 'everyone', 'exactly', 'feel', 'folks',
  'frankly', 'get', 'getting', 'give', 'go', 'going', 'gonna', 'good', 'got',
  'gotta', 'great', 'guess', 'guys', 'hello', 'hey', 'hi', 'hmm', 'hold',
  'honestly', 'isn', 'kind', 'know', 'let', 'lets', 'like', 'literally',
  'little', 'look', 'looking', 'looks', 'lot', 'lots', 'make', 'making', 'many',
  'maybe', 'mean', 'meeting', 'mind', 'minute', 'move', 'moving', 'much',
  'neither', 'nice', 'ok', 'okay', 'perfect', 'please', 'pretty', 'probably',
  'question', 'quick', 'real', 'really', 'remember', 'remind', 'right', 'said',
  'say', 'saying', 'second', 'see', 'seem', 'seems', 'sorry', 'sort', 'sounds',
  'still', 'stuff', 'super', 'sure', 'take', 'taking', 'talk', 'talked',
  'talking', 'tell', 'telling', 'thank', 'thanks', 'thing', 'things', 'think',
  'thought', 'today', 'told', 'totally', 'uh', 'um', 'wait', 'wanna', 'want',
  'wanted', 'wasn', 'way', 'well', 'weren', 'wonder', 'wondering', 'wouldn',
  'yeah', 'yep', 'yes', 'yet',
]);

const HEADING_REGEX = /^#{1,6}\s+.+/;

function tokenizeText(text: string): string[] {
  return text.split(/[^a-zA-Z0-9]+/).filter(Boolean);
}

function processSearchTerm(term: string): string | null {
  const normalized = term.toLowerCase();
  if (normalized.length < 2) return null;
  if (STOP_WORDS.has(normalized)) return null;
  return normalized;
}

function splitLongBlock(block: string, maxChars: number): string[] {
  if (block.length <= maxChars) return [block];

  const sentences = block
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';

  const flush = () => {
    if (current.trim().length > 0) {
      chunks.push(current.trim());
      current = '';
    }
  };

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      flush();
      const words = sentence.split(/\s+/).filter(Boolean);
      let line = '';
      for (const word of words) {
        if (word.length > maxChars) {
          if (line) {
            chunks.push(line);
            line = '';
          }
          for (let i = 0; i < word.length; i += maxChars) {
            const slice = word.slice(i, i + maxChars);
            if (slice.length === maxChars) {
              chunks.push(slice);
            } else {
              line = slice;
            }
          }
          continue;
        }

        if (!line) {
          line = word;
        } else if (line.length + 1 + word.length <= maxChars) {
          line = `${line} ${word}`;
        } else {
          chunks.push(line);
          line = word;
        }
      }
      if (line) {
        chunks.push(line);
      }
      continue;
    }

    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxChars) {
      current = `${current} ${sentence}`;
    } else {
      flush();
      current = sentence;
    }
  }

  flush();
  return chunks;
}

/**
 * Splits a page's markdown or plain-text content cleanly by headings and
 * paragraphs into chunks of approximately `maxChars` characters with
 * deterministic IDs.
 */
export function chunkPageContent(
  page: { pageId: string; title: string; url?: string; content: string },
  maxChars = 700,
): NoteChunk[] {
  const normalized = page.content.replace(/\r\n?/g, '\n').trim();
  if (!normalized || maxChars <= 0) return [];

  // Break content into heading blocks and paragraph blocks
  const rawLines = normalized.split('\n');
  const blocks: { text: string; isHeading: boolean }[] = [];
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    const joined = paragraphLines.join('\n').trim();
    if (joined.length > 0) {
      blocks.push({ text: joined, isHeading: false });
    }
    paragraphLines = [];
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      flushParagraph();
    } else if (HEADING_REGEX.test(trimmed)) {
      flushParagraph();
      blocks.push({ text: trimmed, isHeading: true });
    } else {
      paragraphLines.push(trimmed);
    }
  }
  flushParagraph();

  const rawChunks: string[] = [];
  let current = '';
  let activeHeading = '';

  const flushChunk = () => {
    const trimmed = current.trim();
    if (trimmed.length > 0) {
      rawChunks.push(trimmed);
    }
    current = '';
  };

  for (const block of blocks) {
    if (block.isHeading) {
      // Start a fresh chunk at a new heading if the current chunk already holds content
      if (current.length > 0) {
        flushChunk();
      }
      activeHeading = block.text;
      if (block.text.length <= maxChars) {
        current = block.text;
      } else {
        rawChunks.push(...splitLongBlock(block.text, maxChars));
      }
      continue;
    }

    if (block.text.length > maxChars) {
      const headingPrefix =
        activeHeading && activeHeading.length + 2 < maxChars * 0.4
          ? `${activeHeading}\n\n`
          : '';
      const subBudget = Math.max(80, maxChars - headingPrefix.length);
      const pieces = splitLongBlock(block.text, subBudget);

      for (let i = 0; i < pieces.length; i += 1) {
        const piece = pieces[i]!;
        if (i === 0 && current && current.length + 2 + piece.length <= maxChars) {
          current = `${current}\n\n${piece}`;
          flushChunk();
        } else {
          if (current) flushChunk();
          if (
            headingPrefix &&
            !piece.startsWith(activeHeading) &&
            headingPrefix.length + piece.length <= maxChars
          ) {
            rawChunks.push(`${headingPrefix}${piece}`);
          } else {
            rawChunks.push(piece);
          }
        }
      }
      continue;
    }

    if (!current) {
      if (
        activeHeading &&
        !block.text.startsWith(activeHeading) &&
        activeHeading.length + 2 + block.text.length <= maxChars
      ) {
        current = `${activeHeading}\n\n${block.text}`;
      } else {
        current = block.text;
      }
    } else if (current.length + 2 + block.text.length <= maxChars) {
      current = `${current}\n\n${block.text}`;
    } else {
      flushChunk();
      if (
        activeHeading &&
        !block.text.startsWith(activeHeading) &&
        activeHeading.length + 2 + block.text.length <= maxChars
      ) {
        current = `${activeHeading}\n\n${block.text}`;
      } else {
        current = block.text;
      }
    }
  }

  flushChunk();

  return rawChunks.map((content, index) => ({
    id: `${page.pageId}::${index}`,
    pageId: page.pageId,
    title: page.title,
    ...(page.url ? { url: page.url } : {}),
    content,
  }));
}

function dedupePreserveOrder(tokens: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of tokens) {
    if (!seen.has(token)) {
      seen.add(token);
      result.push(token);
    }
  }
  return result;
}

export class NotesIndex {
  private miniSearch: MiniSearch<NoteChunk>;
  private chunksById: Map<string, NoteChunk>;

  constructor() {
    this.miniSearch = this.createMiniSearch();
    this.chunksById = new Map<string, NoteChunk>();
  }

  private createMiniSearch(): MiniSearch<NoteChunk> {
    return new MiniSearch<NoteChunk>({
      idField: 'id',
      fields: ['title', 'content'],
      storeFields: ['pageId', 'title', 'url', 'content'],
      tokenize: tokenizeText,
      processTerm: processSearchTerm,
      searchOptions: {
        boost: { title: 2.5, content: 1 },
      },
    });
  }

  indexChunks(chunks: NoteChunk[]): void {
    for (const chunk of chunks) {
      if (this.chunksById.has(chunk.id)) {
        this.miniSearch.discard(chunk.id);
      }
      const copy: NoteChunk = {
        id: chunk.id,
        pageId: chunk.pageId,
        title: chunk.title,
        ...(chunk.url ? { url: chunk.url } : {}),
        content: chunk.content,
      };
      this.miniSearch.add(copy);
      this.chunksById.set(copy.id, copy);
    }
  }

  search(query: string, limit = 5): NoteChunk[] {
    if (limit <= 0 || this.chunksById.size === 0) return [];

    const rawTokens = tokenizeText(query);
    let meaningful = rawTokens
      .map((token) => processSearchTerm(token))
      .filter((token): token is string => token !== null);

    if (meaningful.length === 0) {
      meaningful = rawTokens
        .map((t) => t.toLowerCase())
        .filter((t) => t.length >= 2);
    }

    if (meaningful.length === 0) return [];

    // Cap very long transcripts to recent context while giving extra weight to the tail
    const fullTokens = dedupePreserveOrder(meaningful.slice(-90));
    const tailTokens = dedupePreserveOrder(meaningful.slice(-24));

    const tailQuery = tailTokens.join(' ');
    const fullQuery = fullTokens.join(' ');
    const hasDistinctFull = fullQuery !== tailQuery;

    const scores = new Map<string, number>();

    const accumulate = (results: SearchResult[], weight: number) => {
      for (const hit of results) {
        const id = String(hit.id);
        const coverageBoost = 1 + 0.15 * Math.min(hit.terms.length, 6);
        const weighted = hit.score * coverageBoost * weight;
        scores.set(id, (scores.get(id) ?? 0) + weighted);
      }
    };

    // Pass 1: Strict exact keyword retrieval
    const strictOptions = {
      boost: { title: 2.5, content: 1 },
      combineWith: 'OR' as const,
      prefix: false,
      fuzzy: false,
    };

    accumulate(this.miniSearch.search(tailQuery, strictOptions), 1.6);
    if (hasDistinctFull) {
      accumulate(this.miniSearch.search(fullQuery, strictOptions), 0.75);
    }

    // Pass 2: Prefix + fuzzy fallback when strict hits are fewer than limit
    if (scores.size < limit) {
      const relaxedOptions = {
        boost: { title: 2.5, content: 1 },
        combineWith: 'OR' as const,
        prefix: (term: string) => term.length >= 3,
        fuzzy: (term: string) => (term.length >= 4 ? 0.2 : false),
      };

      accumulate(this.miniSearch.search(tailQuery, relaxedOptions), 0.9);
      if (hasDistinctFull) {
        accumulate(this.miniSearch.search(fullQuery, relaxedOptions), 0.45);
      }
    }

    const rankedIds = [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id]) => id);

    const results: NoteChunk[] = [];
    for (const id of rankedIds) {
      const chunk = this.chunksById.get(id);
      if (chunk) {
        results.push(chunk);
      }
    }
    return results;
  }

  getChunkCount(): number {
    return this.chunksById.size;
  }

  getPageCount(): number {
    const pages = new Set<string>();
    for (const chunk of this.chunksById.values()) {
      pages.add(chunk.pageId);
    }
    return pages.size;
  }

  clear(): void {
    this.miniSearch = this.createMiniSearch();
    this.chunksById.clear();
  }
}
