CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS notion_chunks (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    page_id        TEXT        NOT NULL,
    page_title     TEXT,
    chunk_index    INT         NOT NULL,
    content        TEXT        NOT NULL,
    embedding      vector(1536),
    source_url     TEXT,
    last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    UNIQUE (page_id, chunk_index)
);

-- HNSW index for approximate nearest-neighbor cosine search.
-- m=16 (connections per layer) and ef_construction=64 are conservative
-- defaults; raise ef_construction to 128 if recall drops below acceptable
-- levels after the index grows past ~50k rows.
CREATE INDEX IF NOT EXISTS notion_chunks_embedding_idx
    ON notion_chunks
    USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

-- Speeds up incremental sync lookups by page_id
CREATE INDEX IF NOT EXISTS notion_chunks_page_id_idx
    ON notion_chunks (page_id);
