import { isFullBlock, isFullPage } from '@notionhq/client';
import type {
  BlockObjectResponse,
  PageObjectResponse,
  RichTextItemResponse,
} from '@notionhq/client/build/src/api-endpoints';
import { notion } from './client';

const CHUNK_SIZE = parseInt(process.env.RAG_CHUNK_SIZE ?? '2000', 10);
const CHUNK_OVERLAP = parseInt(process.env.RAG_CHUNK_OVERLAP ?? '200', 10);

export interface PageMeta {
  page_id: string;
  title: string;
  source_url: string;
  last_edited_time: string; // ISO 8601
}

export interface NotionChunk {
  page_id: string;
  page_title: string;
  chunk_index: number;
  content: string;
  source_url: string;
  last_edited_time: string;
}

// --- Text extraction helpers ---

function richTextToString(richText: RichTextItemResponse[]): string {
  return richText.map((t) => t.plain_text).join('');
}

function extractPageTitle(page: PageObjectResponse): string {
  const titleProp = Object.values(page.properties).find(
    (prop) => prop.type === 'title',
  );
  if (titleProp?.type === 'title') {
    return titleProp.title.map((t) => t.plain_text).join('') || 'Untitled';
  }
  return 'Untitled';
}

function blockToText(block: BlockObjectResponse): string {
  switch (block.type) {
    case 'paragraph':
      return richTextToString(block.paragraph.rich_text);
    case 'heading_1':
      return `# ${richTextToString(block.heading_1.rich_text)}`;
    case 'heading_2':
      return `## ${richTextToString(block.heading_2.rich_text)}`;
    case 'heading_3':
      return `### ${richTextToString(block.heading_3.rich_text)}`;
    case 'bulleted_list_item':
      return `- ${richTextToString(block.bulleted_list_item.rich_text)}`;
    case 'numbered_list_item':
      return `1. ${richTextToString(block.numbered_list_item.rich_text)}`;
    case 'to_do': {
      const mark = block.to_do.checked ? '[x]' : '[ ]';
      return `${mark} ${richTextToString(block.to_do.rich_text)}`;
    }
    case 'quote':
      return `> ${richTextToString(block.quote.rich_text)}`;
    case 'callout':
      return richTextToString(block.callout.rich_text);
    case 'toggle':
      return richTextToString(block.toggle.rich_text);
    case 'code':
      return `\`\`\`${block.code.language}\n${richTextToString(block.code.rich_text)}\n\`\`\``;
    case 'divider':
      return '---';
    default:
      return '';
  }
}

// Block types that can have nested children worth recursing into
const RECURSIVE_BLOCK_TYPES = new Set([
  'toggle',
  'bulleted_list_item',
  'numbered_list_item',
  'quote',
  'callout',
]);

// --- Notion API fetchers ---

async function fetchBlocksText(blockId: string): Promise<string> {
  const lines: string[] = [];
  let cursor: string | undefined;

  do {
    const response = await notion.blocks.children.list({
      block_id: blockId,
      start_cursor: cursor,
      page_size: 100,
    });

    for (const raw of response.results) {
      if (!isFullBlock(raw)) continue;

      const text = blockToText(raw);
      if (text) lines.push(text);

      if (raw.has_children && RECURSIVE_BLOCK_TYPES.has(raw.type)) {
        const childText = await fetchBlocksText(raw.id);
        if (childText) lines.push(childText);
      }
    }

    cursor = response.has_more ? (response.next_cursor ?? undefined) : undefined;
  } while (cursor);

  return lines.join('\n');
}

// --- Chunking ---

function chunkText(text: string): string[] {
  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    const end = Math.min(start + CHUNK_SIZE, text.length);

    if (end === text.length) {
      const last = text.slice(start).trim();
      if (last) chunks.push(last);
      break;
    }

    // Prefer to split on a paragraph boundary (\n\n), then a line break
    let splitAt = text.lastIndexOf('\n\n', end);
    if (splitAt <= start + CHUNK_SIZE / 2) {
      splitAt = text.lastIndexOf('\n', end);
    }
    if (splitAt <= start + CHUNK_SIZE / 2) {
      splitAt = end;
    }

    const chunk = text.slice(start, splitAt).trim();
    if (chunk) chunks.push(chunk);

    start = Math.max(splitAt - CHUNK_OVERLAP, start + 1);
  }

  return chunks;
}

// --- Public API ---

export async function listAllPages(): Promise<PageMeta[]> {
  const databaseIds = (process.env.NOTION_DATABASE_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);

  const pages: PageMeta[] = [];

  for (const databaseId of databaseIds) {
    let cursor: string | undefined;

    do {
      const response = await notion.databases.query({
        database_id: databaseId,
        start_cursor: cursor,
        page_size: 100,
      });

      for (const raw of response.results) {
        if (!isFullPage(raw)) continue;
        pages.push({
          page_id: raw.id,
          title: extractPageTitle(raw),
          source_url: raw.url,
          last_edited_time: raw.last_edited_time,
        });
      }

      cursor = response.has_more ? (response.next_cursor ?? undefined) : undefined;
    } while (cursor);
  }

  return pages;
}

export async function fetchPageChunks(meta: PageMeta): Promise<NotionChunk[]> {
  const content = await fetchBlocksText(meta.page_id);
  return chunkText(content).map((chunk, index) => ({
    page_id: meta.page_id,
    page_title: meta.title,
    chunk_index: index,
    content: chunk,
    source_url: meta.source_url,
    last_edited_time: meta.last_edited_time,
  }));
}
