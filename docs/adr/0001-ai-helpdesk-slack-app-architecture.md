# ADR-0001: AI Helpdesk Slack App Architecture

**Date:** 2026-05-16  
**Status:** Accepted  
**Deciders:** Engineering Team

---

## Context

The engineering team needs an internal helpdesk bot that lives in our Slack workspace. Engineers should be able to @mention the bot with a question, and the bot should respond with accurate, contextual answers sourced from our Notion knowledge base. The system must be low-latency, maintainable, and keep its knowledge fresh automatically.

Key constraints:
- Knowledge lives in Notion (databases and pages)
- Slack is the primary interface
- Answers must be grounded in actual documentation (not hallucinated)
- The knowledge index must stay current without manual intervention

---

## Decision

Build a Node.js Slack app using Bolt for JavaScript. Use RAG (Retrieval-Augmented Generation) with Azure OpenAI embeddings stored in PostgreSQL via pgvector. Sync Notion content every 24 hours via a scheduled job.

---

## Architecture

### High-Level Flow

```
User @mentions bot in Slack
        │
        ▼
  Slack Bolt App (Node.js)
        │
        ▼
  Query Embeddings (Azure OpenAI)
        │
        ▼
  pgvector Similarity Search (PostgreSQL)
        │
        ▼
  Top-K Relevant Chunks → LLM Prompt
        │
        ▼
  Azure OpenAI Chat Completion
        │
        ▼
  Reply posted to Slack thread
```

### Sync Flow (every 24 hours)

```
Scheduled Job (node-cron)
        │
        ▼
  Notion SDK → fetch all target databases & pages
        │
        ▼
  Chunk text content
        │
        ▼
  Azure OpenAI Embeddings API → embed each chunk
        │
        ▼
  Upsert into PostgreSQL (pgvector)
```

---

## Technology Choices

### Slack Integration — `@slack/bolt`

**Why:** Bolt is Slack's official Node.js framework. It handles OAuth, event subscriptions, socket mode, and middleware out of the box, eliminating significant boilerplate compared to raw `@slack/web-api`.

**Key features used:**
- `app.event('app_mention')` — trigger on @mentions
- Socket Mode — no public HTTP endpoint required during development
- Middleware chain for logging and error handling

**Dependencies:**
```
@slack/bolt
@slack/web-api
```

---

### Notion Content Source — `@notionhq/client`

**Why:** Official Notion SDK with full TypeScript types. Handles pagination and rate limiting cleanly.

**Usage pattern:**
- `notion.databases.query()` — list all pages in a database
- `notion.pages.retrieve()` — fetch page metadata
- `notion.blocks.children.list()` — extract page body content recursively
- Target specific database IDs stored in environment config

**Dependencies:**
```
@notionhq/client
```

---

### Vector Embeddings — Azure OpenAI Embeddings

**Why:** We already operate within the Azure ecosystem. Azure OpenAI provides the `text-embedding-3-small` (or `text-embedding-3-large`) model with enterprise SLA and data residency guarantees. Using the same vendor for embeddings and completions simplifies credential management.

**Model:** `text-embedding-3-small` (1536 dimensions) — good cost/quality balance for internal docs.

**Dependencies:**
```
openai   (Azure OpenAI is compatible with the official OpenAI SDK via baseURL + apiVersion)
```

**Configuration:**
```env
AZURE_OPENAI_API_KEY=...
AZURE_OPENAI_ENDPOINT=https://<resource>.openai.azure.com/
AZURE_OPENAI_API_VERSION=2024-02-01
AZURE_OPENAI_EMBEDDING_DEPLOYMENT=text-embedding-3-small
AZURE_OPENAI_CHAT_DEPLOYMENT=gpt-4o
```

---

### Vector Store — PostgreSQL + pgvector

**Why:** pgvector turns a standard PostgreSQL instance into an efficient vector database. This avoids introducing a dedicated vector DB (Pinecone, Weaviate, etc.) as a new infrastructure dependency. We get:
- ACID transactions (safe upserts during sync)
- Standard SQL for filtering by source, page ID, last-updated
- `ivfflat` or `hnsw` index for sub-linear approximate nearest-neighbor search
- Docker Compose for local parity with production

**Schema:**

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE notion_chunks (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    page_id       TEXT NOT NULL,
    page_title    TEXT,
    chunk_index   INT  NOT NULL,
    content       TEXT NOT NULL,
    embedding     vector(1536),
    source_url    TEXT,
    last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (page_id, chunk_index)
);

-- HNSW index for fast approximate nearest-neighbor search
CREATE INDEX ON notion_chunks USING hnsw (embedding vector_cosine_ops);
```

**Similarity query:**
```sql
SELECT content, page_title, source_url,
       1 - (embedding <=> $1::vector) AS similarity
FROM   notion_chunks
ORDER  BY embedding <=> $1::vector
LIMIT  $2;
```

**Dependencies:**
```
pg
pgvector   (official pgvector Node.js client — registers the vector type)
```

---

### Sync Scheduler — `node-cron`

**Why:** Lightweight, no external infrastructure. Runs inside the same Node.js process. If we later need distributed scheduling (e.g., multiple replicas), we can migrate to a job queue (BullMQ + Redis), but that complexity is not needed now.

**Schedule:** `0 2 * * *` — 2 AM UTC daily, off-peak to avoid rate limit contention.

**Sync strategy:**
1. Fetch all pages from configured Notion databases.
2. For each page, compare `last_edited_time` from Notion against `last_synced_at` in the DB.
3. Only re-embed and upsert pages that changed (incremental sync).
4. Delete DB rows for pages no longer present in Notion.

**Dependencies:**
```
node-cron
```

---

## Docker Compose Environment

```yaml
# docker-compose.yml
services:
  db:
    image: pgvector/pgvector:pg16
    environment:
      POSTGRES_USER: helpdesk
      POSTGRES_PASSWORD: helpdesk
      POSTGRES_DB: helpdesk
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data

volumes:
  pgdata:
```

The `pgvector/pgvector:pg16` image ships with the pgvector extension pre-installed. No custom Dockerfile needed.

---

## Project Structure

```
thread-ai-engineering-helpdesk-slack-app/
├── docs/
│   └── adr/
│       └── 0001-ai-helpdesk-slack-app-architecture.md
├── src/
│   ├── index.ts               # Bolt app bootstrap + cron registration
│   ├── slack/
│   │   └── handlers.ts        # app_mention event handler
│   ├── rag/
│   │   ├── embed.ts           # Azure OpenAI embedding helper
│   │   ├── search.ts          # pgvector similarity search
│   │   └── generate.ts        # chat completion with retrieved context
│   ├── notion/
│   │   ├── client.ts          # Notion SDK singleton
│   │   └── fetcher.ts         # database/page content extraction + chunking
│   ├── sync/
│   │   └── scheduler.ts       # node-cron job: Notion → pgvector upsert
│   └── db/
│       ├── client.ts          # pg Pool singleton + pgvector registration
│       └── migrations/        # SQL migration files
│           └── 001_init.sql
├── docker-compose.yml
├── .env.example
├── tsconfig.json
└── package.json
```

---

## Key Dependencies Summary

| Package | Purpose |
|---|---|
| `@slack/bolt` | Slack app framework (events, OAuth, middleware) |
| `@slack/web-api` | Slack API client (posting messages) |
| `@notionhq/client` | Notion SDK (databases, pages, blocks) |
| `openai` | Azure OpenAI SDK (embeddings + chat completions) |
| `pg` | PostgreSQL client |
| `pgvector` | Registers pgvector type with `pg` |
| `node-cron` | In-process sync scheduler |
| `typescript` | Type safety across the codebase |
| `tsx` | TypeScript execution for development |

---

## Chunking Strategy

Notion page content is split into chunks before embedding:

- **Chunk size:** ~500 tokens (≈2000 characters)
- **Overlap:** 50 tokens to preserve context at boundaries
- **Granularity:** Split on paragraph/block boundaries first; only split mid-block if a block exceeds the max chunk size
- Each chunk stores `page_id`, `chunk_index`, `content`, `page_title`, and `source_url` so retrieved chunks can cite their source in the Slack reply

---

## RAG Prompt Structure

```
System: You are an engineering helpdesk assistant. Answer questions using only
        the provided context from our Notion documentation. If the context does
        not contain enough information, say so clearly. Always cite the page title
        and link where the answer came from.

Context:
[chunk 1 — page title + content]
[chunk 2 — page title + content]
...

User: <original Slack question>
```

Top-K is set to **5 chunks** by default, tunable via environment variable.

---

## Consequences

**Positive:**
- Single runtime (Node.js) — one language, one deployment unit
- PostgreSQL already familiar to the team; pgvector adds no new ops burden
- Incremental sync keeps embedding costs low
- Docker Compose gives full local parity with production DB

**Negative / Trade-offs:**
- pgvector approximate search (HNSW) requires tuning `ef_search` and `m` parameters for recall vs. latency; defaults are acceptable for <100k chunks
- In-process cron means the sync job stops if the app restarts; acceptable for v1, revisit with BullMQ if reliability becomes a concern
- Azure OpenAI has regional availability constraints; embedding and chat deployments must be provisioned manually before first run

---

## Alternatives Considered

| Option | Reason Rejected |
|---|---|
| Dedicated vector DB (Pinecone, Weaviate) | Extra infrastructure, added cost, no SQL query flexibility |
| LangChain / LlamaIndex | Heavy abstraction, harder to debug; thin custom RAG keeps control |
| AWS Bedrock instead of Azure OpenAI | Team already has Azure credits and access; no benefit to switching |
| Separate sync microservice | Over-engineering for v1; in-process cron is sufficient |
| BullMQ for scheduling | Requires Redis; unnecessary complexity until we need distributed workers |
