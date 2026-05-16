import type { App } from '@slack/bolt';
import { generateAnswer } from '../rag/generate';
import { embedText } from '../rag/embed';
import { searchSimilar } from '../rag/search';

async function runRagPipeline(question: string): Promise<string> {
  const embedding = await embedText(question);
  const results = await searchSimilar(embedding);
  return generateAnswer(question, results);
}

export function registerMentionHandler(app: App): void {
  app.event('app_mention', async ({ event, client, say }) => {
    const question = event.text.replace(/<@[A-Z0-9]+>/g, '').trim();

    if (!question) {
      await say({
        text: "Hi! Ask me anything about our engineering docs and I'll search the Notion knowledge base for you.",
        thread_ts: event.ts,
      });
      return;
    }

    await client.reactions.add({
      channel: event.channel,
      timestamp: event.ts,
      name: 'hourglass_flowing_sand',
    });

    try {
      const answer = await runRagPipeline(question);
      await say({ text: answer, thread_ts: event.ts });
    } catch (err) {
      console.error('[mention] RAG pipeline error:', err);
      await say({
        text: 'Sorry, something went wrong while searching the docs. Please try again or ask a team member directly.',
        thread_ts: event.ts,
      });
    } finally {
      await client.reactions
        .remove({ channel: event.channel, timestamp: event.ts, name: 'hourglass_flowing_sand' })
        .catch(() => undefined);
    }
  });
}

export function registerCommandHandler(app: App): void {
  app.command('/ask', async ({ command, ack, respond }) => {
    // Must ack within 3 seconds — do it before the pipeline runs
    await ack();

    const question = command.text.trim();

    if (!question) {
      await respond({
        response_type: 'ephemeral',
        text: 'Usage: `/ask <your question>` — I\'ll search the Notion knowledge base and reply here.',
      });
      return;
    }

    // Ephemeral indicator visible only to the user while we work
    await respond({
      response_type: 'ephemeral',
      text: ':hourglass_flowing_sand: Searching the docs…',
    });

    try {
      const answer = await runRagPipeline(question);

      // Post the answer in-channel so the whole team can benefit
      await respond({
        response_type: 'in_channel',
        replace_original: false,
        text: `*Question from <@${command.user_id}>:* ${question}\n\n${answer}`,
      });
    } catch (err) {
      console.error('[command] RAG pipeline error:', err);
      await respond({
        response_type: 'ephemeral',
        replace_original: false,
        text: 'Sorry, something went wrong while searching the docs. Please try again or ask a team member directly.',
      });
    }
  });
}
