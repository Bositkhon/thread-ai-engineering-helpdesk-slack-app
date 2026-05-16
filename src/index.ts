import 'dotenv/config';
import { app } from './slack/app';
import { registerMentionHandler, registerCommandHandler } from './slack/handlers';
import { startSyncScheduler } from './sync/scheduler';

(async () => {
  registerMentionHandler(app);
  registerCommandHandler(app);
  startSyncScheduler();

  await app.start();
  console.log('Helpdesk bot is running (Socket Mode)');
})();
