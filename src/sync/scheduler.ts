import cron from 'node-cron';
import { runSync } from './sync';

export function startSyncScheduler(): void {
  const schedule = process.env.SYNC_CRON ?? '0 2 * * *';

  if (!cron.validate(schedule)) {
    throw new Error(`Invalid SYNC_CRON expression: "${schedule}"`);
  }

  cron.schedule(schedule, () => {
    runSync().catch((err) => console.error('[sync] Unhandled error:', err));
  });

  console.log(`[sync] Scheduler registered (${schedule})`);
}
