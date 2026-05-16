import pgvector from 'pgvector/pg';
import type { NotionChunk } from '../notion/fetcher';
import { pool } from './client';

export interface ChunkWithEmbedding extends NotionChunk {
  embedding: number[];
}

/** Returns the most recent last_synced_at timestamp per page_id. */
export async function getLastSyncedAt(): Promise<Map<string, Date>> {
  const { rows } = await pool.query<{ page_id: string; last_synced_at: Date }>(
    `SELECT page_id, MAX(last_synced_at) AS last_synced_at
     FROM   notion_chunks
     GROUP  BY page_id`,
  );
  return new Map(rows.map((r) => [r.page_id, r.last_synced_at]));
}

/**
 * Replaces all chunks for a single page atomically.
 * Delete-then-insert ensures no orphaned chunks remain when a page shrinks.
 */
export async function upsertPageChunks(chunks: ChunkWithEmbedding[]): Promise<void> {
  if (chunks.length === 0) return;

  const { page_id } = chunks[0];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM notion_chunks WHERE page_id = $1', [page_id]);

    for (const chunk of chunks) {
      await client.query(
        `INSERT INTO notion_chunks
           (page_id, page_title, chunk_index, content, embedding, source_url, last_synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())`,
        [
          chunk.page_id,
          chunk.page_title,
          chunk.chunk_index,
          chunk.content,
          pgvector.toSql(chunk.embedding),
          chunk.source_url,
        ],
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Removes chunks whose page_id is no longer present in Notion.
 * Guards against wiping the whole table if the page list comes back empty
 * (e.g. misconfigured NOTION_DATABASE_IDS).
 */
export async function deleteStalePages(activePageIds: string[]): Promise<number> {
  if (activePageIds.length === 0) return 0;

  const { rowCount } = await pool.query(
    `DELETE FROM notion_chunks WHERE page_id != ALL($1::text[])`,
    [activePageIds],
  );
  return rowCount ?? 0;
}
