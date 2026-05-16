# Thread AI Engineering Helpdesk

A Slack bot that answers engineering questions by searching your Notion knowledge base using RAG (Retrieval-Augmented Generation). Mention the bot in any channel and it replies in-thread with answers sourced directly from your documentation.

## How it works

**Via @mention** — reply stays in the same thread:
```
@helpdesk how do we configure feature flags?
  → embed question → similarity search → generate answer → reply in thread
```

**Via `/ask` command** — answer is posted in-channel so the whole team sees it:
```
/ask how do we configure feature flags?
  → ack immediately → embed question → similarity search → generate answer → post in channel
```

Notion content is synced into the vector database every 24 hours. Only pages that changed since the last sync are re-embedded, keeping API costs low.

## Prerequisites

- Node.js 20+
- Docker (for PostgreSQL + pgvector)
- A Slack app with Socket Mode enabled
- A Notion integration with access to the databases you want to index
- An Azure OpenAI resource with two deployments:
  - `text-embedding-3-small` for embeddings
  - `gpt-4o` for chat completions

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Open `.env` and fill in every value. See [Environment variables](#environment-variables) below for details on each one.

### 3. Start the database

```bash
docker compose up -d
```

This starts a PostgreSQL 16 instance with the pgvector extension pre-installed on port **5433** (5432 is left free for any local Postgres you may already have running).

### 4. Run the database migration

```bash
npm run migrate
```

Creates the `notion_chunks` table, the HNSW index, and the pgvector extension.

### 5. Run the initial sync

Before the bot can answer anything it needs content in the vector store. Run the sync manually once:

```bash
npm run sync
```

This fetches all pages from your configured Notion databases, chunks and embeds them, and stores the vectors in PostgreSQL. Subsequent syncs are incremental — only changed pages are re-embedded.

### 6. Start the bot

```bash
# Development (auto-restarts on file changes)
npm run dev

# Production
npm run build
npm start
```

The bot connects to Slack via Socket Mode so no public HTTP endpoint or tunnelling is required.

## Slack app configuration

In your [Slack app settings](https://api.slack.com/apps):

**OAuth & Permissions — Bot Token Scopes:**
| Scope | Purpose |
|---|---|
| `app_mentions:read` | Receive @mention events |
| `chat:write` | Post replies |
| `reactions:write` | Add/remove the ⏳ thinking indicator |

**Event Subscriptions — Subscribe to bot events:**
- `app_mention`

**Slash Commands — Create a new command:**
| Field | Value |
|---|---|
| Command | `/ask` |
| Short description | `Ask the engineering helpdesk` |
| Usage hint | `[your question]` |

The Request URL field is ignored when Socket Mode is enabled.

**Socket Mode:** Enable and generate an App-Level Token (`xapp-…`) with the `connections:write` scope.

## Notion integration configuration

1. Go to [Notion Integrations](https://www.notion.so/profile/integrations) and create a new integration.
2. Copy the **Internal Integration Secret** into `NOTION_API_KEY`.
3. For each database you want to index, open it in Notion, click **···** → **Connections**, and connect your integration.
4. Copy the database IDs into `NOTION_DATABASE_IDS` as a comma-separated list.

A Notion database ID is the 32-character hex string in the URL:
```
https://www.notion.so/your-workspace/<DATABASE_ID>?v=...
```

## Environment variables

| Variable | Description |
|---|---|
| `SLACK_BOT_TOKEN` | Bot User OAuth Token (`xoxb-…`) |
| `SLACK_APP_TOKEN` | App-Level Token for Socket Mode (`xapp-…`) |
| `SLACK_SIGNING_SECRET` | Used to verify request signatures |
| `NOTION_API_KEY` | Notion Internal Integration Secret (`secret_…`) |
| `NOTION_DATABASE_IDS` | Comma-separated Notion database IDs to index |
| `AZURE_OPENAI_API_KEY` | Azure OpenAI API key |
| `AZURE_OPENAI_ENDPOINT` | Azure OpenAI endpoint URL |
| `AZURE_OPENAI_API_VERSION` | API version, e.g. `2024-02-01` |
| `AZURE_OPENAI_EMBEDDING_DEPLOYMENT` | Deployment name for the embedding model |
| `AZURE_OPENAI_CHAT_DEPLOYMENT` | Deployment name for the chat model |
| `DATABASE_URL` | PostgreSQL connection string |
| `RAG_TOP_K` | Number of chunks retrieved per query (default: `5`) |
| `RAG_CHUNK_SIZE` | Max characters per chunk (default: `2000`) |
| `RAG_CHUNK_OVERLAP` | Overlap between adjacent chunks (default: `200`) |
| `SYNC_CRON` | Cron expression for scheduled sync (default: `0 2 * * *`) |

## Available scripts

| Script | Description |
|---|---|
| `npm run dev` | Start the bot in watch mode |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the compiled build |
| `npm run migrate` | Apply the database migration |
| `npm run sync` | Trigger a one-shot Notion → pgvector sync |

## Project structure

```
src/
├── index.ts               # Entry point — boots Bolt app and cron scheduler
├── slack/
│   ├── app.ts             # Bolt App instance (Socket Mode)
│   └── handlers.ts        # app_mention handler — orchestrates the RAG pipeline
├── rag/
│   ├── embed.ts           # Azure OpenAI embeddings (single + batch)
│   ├── search.ts          # pgvector cosine similarity search
│   └── generate.ts        # RAG prompt assembly and chat completion
├── notion/
│   ├── client.ts          # Notion SDK singleton
│   └── fetcher.ts         # Database/page/block extraction and chunking
├── sync/
│   ├── sync.ts            # Sync pipeline (Notion → embed → upsert)
│   ├── scheduler.ts       # node-cron job registration
│   └── run.ts             # One-shot manual sync trigger
└── db/
    ├── client.ts          # pg Pool with pgvector type registration
    ├── migrate.ts         # Migration runner
    └── migrations/
        └── 001_init.sql   # Schema: notion_chunks table + HNSW index
```

## Architecture decisions

See [`docs/adr/0001-ai-helpdesk-slack-app-architecture.md`](docs/adr/0001-ai-helpdesk-slack-app-architecture.md) for the full rationale behind technology choices.
