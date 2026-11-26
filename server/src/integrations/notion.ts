import { createHash } from 'node:crypto';
import type { Commitment, NoteChunk } from '@second-chair/contracts';

const NOTION_API_BASE = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';
const TARGET_CHUNK_CHARS = 700;
const SCHEMA_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_RICH_TEXT_CHARS = 1900;
const MAX_BLOCK_PAGES_PER_FETCH = 4;
const PAGE_FETCH_CONCURRENCY = 4;

export interface NotionConfig {
  token?: string;
  notesRootId?: string;
  tasksDbId?: string;
}

interface NotionRichText {
  plain_text?: string;
  text?: {
    content?: string;
  };
}

interface NotionPageProperty {
  type?: string;
  title?: NotionRichText[];
  rich_text?: NotionRichText[];
  select?: { name?: string } | null;
  status?: { name?: string } | null;
  date?: { start?: string } | null;
  number?: number | null;
  email?: string | null;
  url?: string | null;
}

interface NotionPageObject {
  object?: string;
  id: string;
  url?: string;
  archived?: boolean;
  in_trash?: boolean;
  properties?: Record<string, NotionPageProperty>;
}

interface NotionBlockObject {
  id: string;
  type: string;
  has_children?: boolean;
  paragraph?: { rich_text?: NotionRichText[] };
  heading_1?: { rich_text?: NotionRichText[] };
  heading_2?: { rich_text?: NotionRichText[] };
  heading_3?: { rich_text?: NotionRichText[] };
  bulleted_list_item?: { rich_text?: NotionRichText[] };
  numbered_list_item?: { rich_text?: NotionRichText[] };
  to_do?: { rich_text?: NotionRichText[]; checked?: boolean };
  toggle?: { rich_text?: NotionRichText[] };
  quote?: { rich_text?: NotionRichText[] };
  callout?: { rich_text?: NotionRichText[] };
  table_row?: { cells?: NotionRichText[][] };
  child_page?: { title?: string };
}

interface NotionBlockListResponse {
  results: NotionBlockObject[];
  has_more?: boolean;
  next_cursor?: string | null;
}

interface NotionSearchResponse {
  results: NotionPageObject[];
}

interface NotionDatabasePropertySchema {
  id?: string;
  name?: string;
  type: string;
  status?: {
    options?: Array<{ name: string }>;
  };
  select?: {
    options?: Array<{ name: string }>;
  };
}

interface NotionDatabaseResponse {
  id: string;
  properties: Record<string, NotionDatabasePropertySchema>;
}

interface CachedDatabaseSchema {
  fetchedAt: number;
  properties: Record<string, NotionDatabasePropertySchema>;
}

interface DiscoveredPage {
  id: string;
  title: string;
  url?: string;
  fallbackPropertyText?: string;
  prefetchedBlocks?: NotionBlockObject[];
}

const databaseSchemaCache = new Map<string, CachedDatabaseSchema>();

export function clearNotionSchemaCache(): void {
  databaseSchemaCache.clear();
}

function normalizeNotionId(id: string): string {
  return id.trim().replace(/-/g, '').toLowerCase();
}

function requireToken(config: NotionConfig): string {
  const token = config.token?.trim();
  if (!token) {
    throw new Error('Notion integration token is not configured.');
  }
  return token;
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return value.slice(0, maxLength);
}

function extractRichText(items?: NotionRichText[]): string {
  if (!Array.isArray(items) || items.length === 0) {
    return '';
  }
  return items
    .map((item) => item.plain_text ?? item.text?.content ?? '')
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPageTitle(page: NotionPageObject): string {
  if (page.properties) {
    for (const property of Object.values(page.properties)) {
      if (property?.type === 'title') {
        const title = extractRichText(property.title);
        if (title.length > 0) {
          return title;
        }
      }
    }
  }
  return 'Untitled';
}

function extractPageFallbackPropertyText(page: NotionPageObject): string {
  if (!page.properties) {
    return '';
  }

  const lines: string[] = [];
  for (const [name, prop] of Object.entries(page.properties)) {
    if (!prop || prop.type === 'title') {
      continue;
    }

    let value = '';
    if (prop.type === 'rich_text') {
      value = extractRichText(prop.rich_text);
    } else if (prop.type === 'select' && prop.select?.name) {
      value = prop.select.name;
    } else if (prop.type === 'status' && prop.status?.name) {
      value = prop.status.name;
    } else if (prop.type === 'date' && prop.date?.start) {
      value = prop.date.start;
    } else if (prop.type === 'number' && typeof prop.number === 'number') {
      value = String(prop.number);
    } else if (prop.type === 'email' && prop.email) {
      value = prop.email;
    } else if (prop.type === 'url' && prop.url) {
      value = prop.url;
    }

    if (value.trim().length > 0) {
      lines.push(`${name}: ${value.trim()}`);
    }
  }

  return lines.join('\n');
}

function extractBlockText(block: NotionBlockObject): string {
  switch (block.type) {
    case 'paragraph':
      return extractRichText(block.paragraph?.rich_text);
    case 'heading_1':
      return extractRichText(block.heading_1?.rich_text);
    case 'heading_2':
      return extractRichText(block.heading_2?.rich_text);
    case 'heading_3':
      return extractRichText(block.heading_3?.rich_text);
    case 'bulleted_list_item':
      return extractRichText(block.bulleted_list_item?.rich_text);
    case 'numbered_list_item':
      return extractRichText(block.numbered_list_item?.rich_text);
    case 'to_do': {
      const text = extractRichText(block.to_do?.rich_text);
      if (!text) {
        return '';
      }
      return block.to_do?.checked ? `[done] ${text}` : text;
    }
    case 'toggle':
      return extractRichText(block.toggle?.rich_text);
    case 'quote':
      return extractRichText(block.quote?.rich_text);
    case 'callout':
      return extractRichText(block.callout?.rich_text);
    case 'table_row': {
      const cells = block.table_row?.cells;
      if (!Array.isArray(cells) || cells.length === 0) {
        return '';
      }
      return cells
        .map((cell) => extractRichText(cell))
        .filter((cellText) => cellText.length > 0)
        .join(', ');
    }
    default:
      return '';
  }
}

async function notionRequest<T>(
  token: string,
  method: 'GET' | 'POST',
  endpoint: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${NOTION_API_BASE}${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  if (!response.ok) {
    let detail = response.statusText || 'Unknown error';
    try {
      const errorBody = (await response.json()) as { message?: string; code?: string };
      if (errorBody.message) {
        detail = errorBody.code ? `${errorBody.code}: ${errorBody.message}` : errorBody.message;
      }
    } catch {
      // Ignore unparseable error bodies and keep status text.
    }
    throw new Error(`Notion API request failed (${response.status}): ${detail}`);
  }

  return (await response.json()) as T;
}

async function fetchBlockChildren(token: string, blockId: string): Promise<NotionBlockObject[]> {
  const blocks: NotionBlockObject[] = [];
  let cursor: string | null | undefined = undefined;
  let pagesFetched = 0;

  while (pagesFetched < MAX_BLOCK_PAGES_PER_FETCH) {
    const query: string = cursor
      ? `?page_size=100&start_cursor=${encodeURIComponent(cursor)}`
      : '?page_size=100';
    const data: NotionBlockListResponse = await notionRequest<NotionBlockListResponse>(
      token,
      'GET',
      `/blocks/${encodeURIComponent(blockId)}/children${query}`,
    );

    if (Array.isArray(data.results)) {
      blocks.push(...data.results);
    }

    pagesFetched += 1;
    if (!data.has_more || !data.next_cursor) {
      break;
    }
    cursor = data.next_cursor;
  }

  return blocks;
}

async function extractLinesFromBlocks(
  token: string,
  blocks: NotionBlockObject[],
  depth: number,
): Promise<string[]> {
  const lines: string[] = [];

  for (const block of blocks) {
    const text = extractBlockText(block);
    if (text.length > 0) {
      lines.push(text);
    }

    if (
      depth < 1 &&
      block.has_children &&
      block.type !== 'child_page' &&
      block.type !== 'child_database'
    ) {
      try {
        const childBlocks = await fetchBlockChildren(token, block.id);
        const childLines = await extractLinesFromBlocks(token, childBlocks, depth + 1);
        lines.push(...childLines);
      } catch {
        // Skip unreadable nested child blocks rather than failing the whole page sync.
      }
    }
  }

  return lines;
}

function splitLongSegment(segment: string, maxChars: number): string[] {
  const trimmed = segment.trim();
  if (trimmed.length <= maxChars) {
    return trimmed.length > 0 ? [trimmed] : [];
  }

  const parts: string[] = [];
  let remaining = trimmed;

  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars);
    let splitAt = Math.max(
      window.lastIndexOf('. '),
      window.lastIndexOf('! '),
      window.lastIndexOf('? '),
    );

    if (splitAt > Math.floor(maxChars * 0.4)) {
      splitAt += 1;
    } else {
      splitAt = window.lastIndexOf(' ');
      if (splitAt <= 0) {
        splitAt = maxChars;
      }
    }

    const piece = remaining.slice(0, splitAt).trim();
    if (piece.length > 0) {
      parts.push(piece);
    }
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining.length > 0) {
    parts.push(remaining);
  }

  return parts;
}

export function splitTextIntoNoteChunks(
  page: { pageId: string; title: string; url?: string },
  lines: string[],
  maxChars = TARGET_CHUNK_CHARS,
): NoteChunk[] {
  const normalizedSegments = lines
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .flatMap((line) => splitLongSegment(line, maxChars));

  if (normalizedSegments.length === 0) {
    return [];
  }

  const chunks: NoteChunk[] = [];
  let buffer = '';

  const flush = (): void => {
    const content = buffer.trim();
    if (content.length === 0) {
      return;
    }
    chunks.push({
      id: `${page.pageId}::${chunks.length}`,
      pageId: page.pageId,
      title: page.title,
      ...(page.url ? { url: page.url } : {}),
      content,
    });
    buffer = '';
  };

  for (const segment of normalizedSegments) {
    if (buffer.length === 0) {
      buffer = segment;
    } else if (buffer.length + 1 + segment.length <= maxChars) {
      buffer = `${buffer}\n${segment}`;
    } else {
      flush();
      buffer = segment;
    }
  }

  flush();
  return chunks;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current]);
    }
  }

  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export async function fetchWorkspaceNotes(
  config: NotionConfig,
): Promise<{ chunks: NoteChunk[]; pageCount: number }> {
  const token = requireToken(config);
  const discoveredById = new Map<string, DiscoveredPage>();

  const registerPage = (page: NotionPageObject, prefetchedBlocks?: NotionBlockObject[]): void => {
    if (!page.id || page.archived || page.in_trash) {
      return;
    }
    const key = normalizeNotionId(page.id);
    const existing = discoveredById.get(key);
    const fallbackPropertyText = extractPageFallbackPropertyText(page);
    discoveredById.set(key, {
      id: page.id,
      title: extractPageTitle(page),
      url: page.url ?? existing?.url,
      fallbackPropertyText: fallbackPropertyText || existing?.fallbackPropertyText,
      prefetchedBlocks: prefetchedBlocks ?? existing?.prefetchedBlocks,
    });
  };

  const searchResult = await notionRequest<NotionSearchResponse>(token, 'POST', '/search', {
    filter: { property: 'object', value: 'page' },
    sort: { direction: 'descending', timestamp: 'last_edited_time' },
    page_size: 25,
  });

  for (const page of searchResult.results ?? []) {
    registerPage(page);
  }

  const notesRootId = config.notesRootId?.trim();
  if (notesRootId) {
    let rootBlocks: NotionBlockObject[] | undefined;

    try {
      rootBlocks = await fetchBlockChildren(token, notesRootId);
    } catch {
      rootBlocks = undefined;
    }

    try {
      const rootPage = await notionRequest<NotionPageObject>(
        token,
        'GET',
        `/pages/${encodeURIComponent(notesRootId)}`,
      );
      registerPage(rootPage, rootBlocks);
    } catch {
      // notesRootId may be a database ID instead of a page ID; attempt database query fallback.
      try {
        const dbPages = await notionRequest<NotionSearchResponse>(
          token,
          'POST',
          `/databases/${encodeURIComponent(notesRootId)}/query`,
          { page_size: 25 },
        );
        for (const page of dbPages.results ?? []) {
          registerPage(page);
        }
      } catch {
        // Ignore if notesRootId cannot be resolved as a database either.
      }
    }

    if (rootBlocks) {
      for (const block of rootBlocks) {
        if (block.type === 'child_page' && block.id) {
          const key = normalizeNotionId(block.id);
          if (!discoveredById.has(key)) {
            discoveredById.set(key, {
              id: block.id,
              title: block.child_page?.title?.trim() || 'Untitled',
              url: `https://www.notion.so/${key}`,
            });
          }
        }
      }
    }
  }

  const pages = Array.from(discoveredById.values());
  if (pages.length === 0) {
    return { chunks: [], pageCount: 0 };
  }

  const perPageChunks = await runWithConcurrency(pages, PAGE_FETCH_CONCURRENCY, async (page) => {
    const topBlocks = page.prefetchedBlocks ?? (await fetchBlockChildren(token, page.id));
    const lines = await extractLinesFromBlocks(token, topBlocks, 0);

    if (lines.length === 0 && page.fallbackPropertyText) {
      lines.push(...page.fallbackPropertyText.split('\n'));
    }

    return splitTextIntoNoteChunks(
      { pageId: page.id, title: page.title, url: page.url },
      lines,
      TARGET_CHUNK_CHARS,
    );
  });

  const chunks: NoteChunk[] = [];
  let pageCount = 0;

  for (const pageChunks of perPageChunks) {
    if (pageChunks.length > 0) {
      pageCount += 1;
      chunks.push(...pageChunks);
    }
  }

  return { chunks, pageCount };
}

async function getDatabaseSchema(
  token: string,
  tasksDbId: string,
): Promise<Record<string, NotionDatabasePropertySchema>> {
  const tokenFingerprint = createHash('sha256').update(token, 'utf8').digest('hex').slice(0, 12);
  const cacheKey = `${tokenFingerprint}:${normalizeNotionId(tasksDbId)}`;
  const cached = databaseSchemaCache.get(cacheKey);
  const now = Date.now();

  if (cached && now - cached.fetchedAt < SCHEMA_CACHE_TTL_MS) {
    return cached.properties;
  }

  const database = await notionRequest<NotionDatabaseResponse>(
    token,
    'GET',
    `/databases/${encodeURIComponent(tasksDbId)}`,
  );

  const properties = database.properties ?? {};
  databaseSchemaCache.set(cacheKey, {
    fetchedAt: now,
    properties,
  });
  return properties;
}

function findDatabaseProperty(
  schema: Record<string, NotionDatabasePropertySchema>,
  candidateNames: string[],
): [string, NotionDatabasePropertySchema] | null {
  const entries = Object.entries(schema);
  for (const candidate of candidateNames) {
    const match = entries.find(([name]) => name.trim().toLowerCase() === candidate);
    if (match) {
      return match;
    }
  }
  return null;
}

const ISO_DATE_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

function sanitizeSelectOption(value: string): string {
  return value.replace(/,/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

function buildDynamicPropertyValue(
  schemaProp: NotionDatabasePropertySchema,
  rawValue: string,
): Record<string, unknown> | undefined {
  const value = rawValue.trim();
  if (value.length === 0) {
    return undefined;
  }

  switch (schemaProp.type) {
    case 'rich_text':
      return {
        rich_text: [{ text: { content: truncateText(value, MAX_RICH_TEXT_CHARS) } }],
      };
    case 'date':
      if (!ISO_DATE_PATTERN.test(value)) {
        return undefined;
      }
      return {
        date: { start: value },
      };
    case 'select': {
      const optionName = sanitizeSelectOption(value);
      return optionName.length > 0 ? { select: { name: optionName } } : undefined;
    }
    case 'multi_select': {
      const optionName = sanitizeSelectOption(value);
      return optionName.length > 0 ? { multi_select: [{ name: optionName }] } : undefined;
    }
    case 'status': {
      const options = schemaProp.status?.options ?? [];
      const matched = options.find(
        (option) => option.name.trim().toLowerCase() === value.toLowerCase(),
      );
      return matched ? { status: { name: matched.name } } : undefined;
    }
    default:
      return undefined;
  }
}

export async function createNotionTask(
  config: NotionConfig,
  commitment: Commitment,
  sourceLabel = 'Second Chair',
): Promise<{ url: string; pageId: string }> {
  const token = requireToken(config);
  const tasksDbId = config.tasksDbId?.trim();
  if (!tasksDbId) {
    throw new Error('Notion tasks database ID is not configured.');
  }

  const schema = await getDatabaseSchema(token, tasksDbId);
  const properties: Record<string, unknown> = {};

  const titleEntry = Object.entries(schema).find(([, prop]) => prop.type === 'title');
  const titlePropertyName = titleEntry ? titleEntry[0] : 'Name';
  properties[titlePropertyName] = {
    title: [
      {
        text: {
          content: truncateText(commitment.text.trim() || 'Meeting follow up', MAX_RICH_TEXT_CHARS),
        },
      },
    ],
  };

  if (commitment.owner && commitment.owner.trim().length > 0) {
    const ownerEntry = findDatabaseProperty(schema, ['owner', 'assignee']);
    if (ownerEntry) {
      const [propName, propSchema] = ownerEntry;
      const value = buildDynamicPropertyValue(propSchema, commitment.owner);
      if (value) {
        properties[propName] = value;
      }
    }
  }

  if (commitment.due && commitment.due.trim().length > 0) {
    const dueEntry = findDatabaseProperty(schema, ['due', 'due date', 'deadline']);
    if (dueEntry) {
      const [propName, propSchema] = dueEntry;
      const value = buildDynamicPropertyValue(propSchema, commitment.due);
      if (value) {
        properties[propName] = value;
      }
    }
  }

  if (sourceLabel && sourceLabel.trim().length > 0) {
    const sourceEntry = findDatabaseProperty(schema, ['source', 'origin']);
    if (sourceEntry) {
      const [propName, propSchema] = sourceEntry;
      const value = buildDynamicPropertyValue(propSchema, sourceLabel);
      if (value) {
        properties[propName] = value;
      }
    }
  }

  const children: Array<Record<string, unknown>> = [];
  if (commitment.evidence && commitment.evidence.trim().length > 0) {
    children.push({
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [
          {
            type: 'text',
            text: {
              content: truncateText(
                `Meeting note: ${commitment.evidence.trim()}`,
                MAX_RICH_TEXT_CHARS,
              ),
            },
          },
        ],
      },
    });
  }

  const created = await notionRequest<{ id: string; url?: string }>(token, 'POST', '/pages', {
    parent: { database_id: tasksDbId },
    properties,
    ...(children.length > 0 ? { children } : {}),
  });

  if (!created.id) {
    throw new Error('Notion API created a page without returning a page ID.');
  }

  const fallbackUrl = `https://www.notion.so/${normalizeNotionId(created.id)}`;
  return {
    url: created.url ?? fallbackUrl,
    pageId: created.id,
  };
}
