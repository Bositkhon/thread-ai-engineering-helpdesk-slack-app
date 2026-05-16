import { deleteStalePages, getLastSyncedAt, upsertPageChunks } from '../db/chunks';
import { embedBatch } from '../rag/embed';
import { fetchPageChunks, listAllPages } from '../notion/fetcher';

export async function runSync(): Promise<void> {
  const startedAt = Date.now();
  console.log('[sync] Starting Notion → pgvector sync…');

  // 1. Fetch all page metadata from every configured Notion database
  const pages = await listAllPages();
  console.log(`[sync] Found ${pages.length} pages in Notion`);

  // 2. Check which pages changed since last sync
  const lastSyncedAt = await getLastSyncedAt();

  const toSync = pages.filter((page) => {
    const lastSynced = lastSyncedAt.get(page.page_id);
    if (!lastSynced) return true; // new page
    return new Date(page.last_edited_time) > lastSynced;
  });

  console.log(`[sync] ${toSync.length} page(s) need re-indexing`);

  // 3. Embed and upsert each changed page
  let indexed = 0;
  for (const page of toSync) {
    try {
      const chunks = await fetchPageChunks(page);

      if (chunks.length === 0) {
        console.log(`[sync] Skipping "${page.title}" — no extractable content`);
        continue;
      }

      const embeddings = await embedBatch(chunks.map((c) => c.content));
      await upsertPageChunks(
        chunks.map((chunk, i) => ({ ...chunk, embedding: embeddings[i] })),
      );

      console.log(`[sync] Indexed "${page.title}" (${chunks.length} chunk(s))`);
      indexed++;
    } catch (err) {
      // Log and continue — a single bad page should not abort the whole sync
      console.error(`[sync] Failed to index "${page.title}":`, err);
    }
  }

  // 4. Remove chunks for pages that no longer exist in Notion
  const activeIds = pages.map((p) => p.page_id);
  const deleted = await deleteStalePages(activeIds);
  if (deleted > 0) {
    console.log(`[sync] Deleted ${deleted} chunk(s) for removed pages`);
  }

  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`[sync] Done — ${indexed} page(s) indexed in ${elapsed}s`);
}
