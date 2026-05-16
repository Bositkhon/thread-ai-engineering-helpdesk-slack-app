import { AzureOpenAI } from 'openai';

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

const DEPLOYMENT =
  process.env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT ?? 'text-embedding-ada-002';

const BATCH_SIZE = 16;

export async function embedText(text: string): Promise<number[]> {
  const response = await client().embeddings.create({
    model: DEPLOYMENT,
    input: text,
  });
  return response.data[0].embedding;
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  const results: number[][] = [];

  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE);
    const response = await client().embeddings.create({
      model: DEPLOYMENT,
      input: batch,
    });
    results.push(...response.data.map((d) => d.embedding));
  }

  return results;
}
