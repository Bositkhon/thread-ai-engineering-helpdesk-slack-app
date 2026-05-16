import { Pool } from 'pg';
import pgvector from 'pgvector/pg';

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Register the vector type with pg so embeddings round-trip correctly
pool.on('connect', async (client) => {
  await pgvector.registerType(client);
});
