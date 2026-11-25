import 'dotenv/config';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { streamSSE } from 'hono/streaming';
import type { ArticleMeta, Block, EntityMeta } from '../shared/types.ts';
import { claudeAvailable } from './claudeCode.ts';
import { articleUrl, fetchArticle, fetchFacts, resolve, scholarlyLinks, searchLinks, type Resolved } from './wiki.ts';
import { gatherSources, sourcesOf, synthesize } from './synthesize.ts';
import { follow, jobFor } from './jobs.ts';

const PORT = Number(process.env.PORT ?? 8787);
// Entries are written by a headless Claude Code session when the `claude` CLI is installed.
const AI_ENABLED = claudeAvailable();
/** Bump when the shape or formatting of Wikidata facts changes; cached facts are then refetched. */
const FACTS_VERSION = 2;

const db = new Database(join(import.meta.dirname, 'cache.db'));
db.exec(`CREATE TABLE IF NOT EXISTS entries (
  key TEXT PRIMARY KEY, revid INTEGER, meta TEXT NOT NULL, blocks TEXT NOT NULL, created INTEGER NOT NULL
)`);
const getEntry = db.prepare<[string], { meta: string; blocks: string; created: number }>('SELECT meta, blocks, created FROM entries WHERE key = ?');
const putEntry = db.prepare('INSERT OR REPLACE INTO entries (key, revid, meta, blocks, created) VALUES (?, ?, ?, ?, ?)');
const updateMeta = db.prepare('UPDATE entries SET meta = ? WHERE key = ?');

const factsOrEmpty = (qid: string) =>
  fetchFacts(qid).catch((e) => {
    console.warn('Wikidata facts failed:', e.message);
    return [];
  });

/** Builds an entry for one article, emitting progress; caches the result. */
async function buildEntry(r: Resolved, key: string, emit: (event: string, data: unknown) => void) {
  emit('status', { message: `Fetching “${r.title}” from Wikipedia…` });
  const [article, facts] = await Promise.all([fetchArticle(r.title), factsOrEmpty(r.qid)]);
  const base = {
    title: article.title, qid: r.qid, url: article.url, revid: article.revid, facts, factsVersion: FACTS_VERSION,
    furtherReading: article.furtherReading, related: article.mainArticles,
  };

  let meta: ArticleMeta;
  let blocks: Block[];
  if (!AI_ENABLED) {
    // Without Claude Code, show the article itself, each section linked to its source.
    meta = { ...base, mode: 'wikipedia', scholarly: scholarlyLinks(article.externalLinks), sources: [{ index: 0, title: article.title, url: article.url, revid: article.revid, truncated: false }] };
    blocks = article.sections.map((s) => ({
      text: `## ${s.heading}\n\n${s.paragraphs.join('\n\n')}\n\n`,
      citations: [{ doc: 0, quote: `Wikipedia — ${article.title}, section “${s.heading}”`, url: articleUrl(article.title, s.anchor), verified: true }],
    }));
    emit('meta', meta);
    emit('full', blocks);
  } else {
    emit('status', { message: 'Gathering related articles on culture, religion and society…' });
    const docs = await gatherSources(article);
    meta = { ...base, mode: 'ai', scholarly: scholarlyLinks(docs.flatMap((d) => d.article.externalLinks)), sources: sourcesOf(docs) };
    emit('meta', meta);
    const gen = synthesize(docs);
    let step = await gen.next();
    for (; !step.done; step = await gen.next()) emit(step.value.type, step.value);
    blocks = step.value;
  }
  putEntry.run(key, article.revid, JSON.stringify(meta), JSON.stringify(blocks), Date.now());
  emit('done', {});
}

const app = new Hono();

app.get('/api/health', (c) => c.json({ ok: true, ai: AI_ENABLED }));

/**
 * GET /api/entity?title=Roman%20Empire&qid=Q2277&name=Roman%20Empire[&refresh=1]
 * Streams SSE events: status, meta, delta, cite, full, done, error.
 */
app.get('/api/entity', (c) => {
  const qid = c.req.query('qid') || undefined;
  const title = c.req.query('title') || undefined;
  const name = c.req.query('name') || title || '';
  const refresh = c.req.query('refresh') === '1';

  return streamSSE(c, async (sse) => {
    let closed = false;
    sse.onAbort(() => { closed = true; });
    const send = (event: string, data: unknown) => sse.writeSSE({ event, data: JSON.stringify(data) });

    try {
      const r = await resolve({ qid, title, name });
      if (!r) {
        await send('error', { message: `No Wikipedia article found for “${name}”.` });
        return;
      }
      // Per-request details are layered over the per-article meta that gets cached.
      const request = { name, matchNote: r.matchNote, search: searchLinks(name) };
      const withRequest = (meta: ArticleMeta, cachedAt?: number): EntityMeta => ({ ...meta, ...request, cachedAt });
      const key = `${AI_ENABLED ? 'ai' : 'wiki'}:${r.title}`;

      // On refresh, keep serving nothing from cache but leave the old entry until a new one replaces it.
      const cached = refresh ? undefined : getEntry.get(key);
      if (cached) {
        const meta = JSON.parse(cached.meta) as ArticleMeta;
        // Facts are cheap to rebuild: refresh them when their format changed, keeping the written entry.
        if (meta.factsVersion !== FACTS_VERSION && meta.qid) {
          meta.facts = await factsOrEmpty(meta.qid);
          meta.factsVersion = FACTS_VERSION;
          updateMeta.run(JSON.stringify(meta), key);
        }
        await send('meta', withRequest(meta, cached.created));
        await send('full', JSON.parse(cached.blocks));
        await send('done', {});
        return;
      }

      const job = jobFor(key, (emit) => buildEntry(r, key, emit));
      for await (const ev of follow(job)) {
        if (closed) return; // the job keeps running and will be cached
        await send(ev.event, ev.event === 'meta' ? withRequest(ev.data as ArticleMeta) : ev.data);
      }
    } catch (err) {
      console.error(err);
      if (!closed) await send('error', { message: err instanceof Error ? err.message : String(err) });
    }
  });
});

serve({ fetch: app.fetch, port: PORT }, () => {
  console.log(`History Globe API on http://localhost:${PORT} (entries ${AI_ENABLED ? 'written by headless Claude Code' : 'shown as Wikipedia text: `claude` CLI not found'})`);
});
