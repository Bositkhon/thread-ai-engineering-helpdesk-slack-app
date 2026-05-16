import 'dotenv/config';
import { pool } from '../db/client';
import { runSync } from './sync';

runSync()
  .then(() => pool.end())
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    pool.end().finally(() => process.exit(1));
  });
