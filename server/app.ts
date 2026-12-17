import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { streamSSE } from 'hono/streaming';
import type { ArticleMeta, Block, EntityMeta, Settings } from '../shared/types.ts';
import { errorMessage } from '../shared/format.ts';
import { articleUrl, fetchArticle, fetchFacts, resolve, scholarlyLinks, searchLinks, type Resolved } from './wiki.ts';
import { gatherSources, sourcesOf, synthesize } from './synthesize.ts';
import { follow, jobFor } from './jobs.ts';
import { currentWriter, useApiKey } from './writer.ts';
import { checkApiKey } from './anthropicApi.ts';
import { keyStore, type Secrets } from './settings.ts';

/** Bump when the shape or formatting of Wikidata facts changes; cached facts are then refetched. */
const FACTS_VERSION = 2;

const factsOrEmpty = (qid: string) =>
  fetchFacts(qid).catch((e) => {
    console.warn('Wikidata facts failed:', e.message);
    return [];
  });

export type AppOptions = {
  /** Writable folder for the entry cache and settings. */
  dataDir: string;
  /** Built web app (`dist/`) and tiles to serve; omitted in dev, where Vite serves them. */
  staticDirs?: string[];
  secrets?: Secrets;
};

export function createApp({ dataDir, staticDirs = [], secrets }: AppOptions) {
  const keys = keyStore(dataDir, secrets);
  useApiKey(keys.get);

  const db = new DatabaseSync(join(dataDir, 'cache.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS entries (
    key TEXT PRIMARY KEY, revid INTEGER, meta TEXT NOT NULL, blocks TEXT NOT NULL, created INTEGER NOT NULL
  )`);
  const getEntry = db.prepare('SELECT meta, blocks, created FROM entries WHERE key = ?');
  const putEntry = db.prepare('INSERT OR REPLACE INTO entries (key, revid, meta, blocks, created) VALUES (?, ?, ?, ?, ?)');
  const updateMeta = db.prepare('UPDATE entries SET meta = ? WHERE key = ?');

  /** Builds an entry for one article, emitting progress; caches the result. */
  async function buildEntry(r: Resolved, key: string, ai: boolean, emit: (event: string, data: unknown) => void) {
    emit('status', { message: `Fetching “${r.title}” from Wikipedia…` });
    const [article, facts] = await Promise.all([fetchArticle(r.title), factsOrEmpty(r.qid)]);
    const base = {
      title: article.title, qid: r.qid, url: article.url, revid: article.revid, facts, factsVersion: FACTS_VERSION,
      furtherReading: article.furtherReading, related: article.mainArticles,
    };

    let meta: ArticleMeta;
    let blocks: Block[];
    if (!ai) {
      // Without a writer, show the article itself, each section linked to its source.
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

  // The API listens on localhost; refuse requests addressed to any other host name (DNS rebinding).
  app.use('/api/*', async (c, next) => {
    const host = (c.req.header('host') ?? '').replace(/:\d+$/, '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return c.text('Forbidden', 403);
    await next();
  });

  const settings = (): Settings => ({ writer: currentWriter(), hasKey: !!keys.get(), keyFromEnv: keys.fromEnv() });
  app.get('/api/health', (c) => c.json({ ok: true, ai: currentWriter() !== 'wikipedia' }));
  app.get('/api/settings', (c) => c.json(settings()));

  /** POST /api/settings { apiKey: string | null }: saves (after checking) or removes the Claude API key. */
  app.post('/api/settings', async (c) => {
    // JSON only, so other web pages can't post here without a CORS preflight this server never answers.
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: 'Expected JSON.' }, 415);
    const { apiKey } = await c.req.json<{ apiKey?: string | null }>();
    const key = typeof apiKey === 'string' ? apiKey.trim() : null;
    if (key) {
      try {
        await checkApiKey(key);
      } catch (e) {
        return c.json({ error: `That key didn’t work: ${errorMessage(e)}` }, 400);
      }
    }
    await keys.set(key);
    return c.json(settings());
  });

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
        const ai = currentWriter() !== 'wikipedia';
        const key = `${ai ? 'ai' : 'wiki'}:${r.title}`;

        // On refresh, keep serving nothing from cache but leave the old entry until a new one replaces it.
        const cached = refresh ? undefined : getEntry.get(key) as { meta: string; blocks: string; created: number } | undefined;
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

        const job = jobFor(key, (emit) => buildEntry(r, key, ai, emit));
        for await (const ev of follow(job)) {
          if (closed) return; // the job keeps running and will be cached
          await send(ev.event, ev.event === 'meta' ? withRequest(ev.data as ArticleMeta) : ev.data);
        }
      } catch (err) {
        console.error(err);
        if (!closed) await send('error', { message: errorMessage(err) });
      }
    });
  });

  for (const root of staticDirs) app.use('/*', serveStatic({ root }));

  return app;
}
