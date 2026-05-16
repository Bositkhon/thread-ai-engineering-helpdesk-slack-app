import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { Client } from 'pg';

async function migrate(): Promise<void> {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  const sql = fs.readFileSync(
    path.join(__dirname, 'migrations', '001_init.sql'),
    'utf8',
  );

  await client.query(sql);
  console.log('Migration complete');
  await client.end();
}

migrate().catch((err) => {
  console.error('Migration failed', err);
  process.exit(1);
});
