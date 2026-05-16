import { AzureOpenAI } from 'openai';
import type { SearchResult } from './search';

let _client: AzureOpenAI | undefined;
function client(): AzureOpenAI {
  if (!_client) {
    _client = new AzureOpenAI({
      apiKey: process.env.AZURE_OPENAI_API_KEY,
      endpoint: process.env.AZURE_OPENAI_ENDPOINT,
      apiVersion: process.env.AZURE_OPENAI_API_VERSION ?? '2024-02-01',
    });
  }
  return _client;
}

const DEPLOYMENT = process.env.AZURE_OPENAI_CHAT_DEPLOYMENT ?? 'gpt-4o';

const SYSTEM_PROMPT = `\
You are an engineering helpdesk assistant. Answer the question using only the \
documentation context provided below. If the context does not contain enough \
information to answer fully, say so clearly and suggest the user ask a team member.

Formatting rules (Slack mrkdwn):
- Use *bold* for emphasis, not **bold**
- Use \`code\` for inline code and \`\`\`language\\ncode\`\`\` for blocks
- Cite sources as <url|Page Title> inline where relevant
- End your answer with a *Sources* section listing each page used`;

function buildContext(results: SearchResult[]): string {
  return results
    .map(
      (r, i) =>
        `[${i + 1}] Page: ${r.page_title} (${r.source_url})\n${r.content}`,
    )
    .join('\n\n---\n\n');
}

export async function generateAnswer(
  question: string,
  context: SearchResult[],
): Promise<string> {
  if (context.length === 0) {
    return (
      "I couldn't find any relevant documentation for your question. " +
      'Try rephrasing, or ask a team member directly.'
    );
  }

  const response = await client().chat.completions.create({
    model: DEPLOYMENT,
    temperature: 0.2,
    max_tokens: 1024,
    messages: [
      {
        role: 'system',
        content: `${SYSTEM_PROMPT}\n\nContext:\n${buildContext(context)}`,
      },
      { role: 'user', content: question },
    ],
  });

  return response.choices[0].message.content ?? 'No response generated.';
}
