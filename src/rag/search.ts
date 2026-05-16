import pgvector from 'pgvector/pg';
import { pool } from '../db/client';

export interface SearchResult {
  page_title: string;
  source_url: string;
  content: string;
  similarity: number;
}

const DEFAULT_TOP_K = parseInt(process.env.RAG_TOP_K ?? '5', 10);

// ef_search=100 gives good recall for HNSW with m=16. SET LOCAL keeps the
// setting scoped to this transaction so it doesn't bleed into pooled connections.
const HNSW_EF_SEARCH = 100;

export async function searchSimilar(
  embedding: number[],
  topK = DEFAULT_TOP_K,
): Promise<SearchResult[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL hnsw.ef_search = ${HNSW_EF_SEARCH}`);

    const { rows } = await client.query<SearchResult>(
      `SELECT page_title,
              source_url,
              content,
              1 - (embedding <=> $1::vector) AS similarity
       FROM   notion_chunks
       ORDER  BY embedding <=> $1::vector
       LIMIT  $2`,
      [pgvector.toSql(embedding), topK],
    );

    await client.query('COMMIT');
    return rows;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
