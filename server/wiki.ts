// Wikipedia + Wikidata fetching and HTML → plain-text sectioning.
import { parse, HTMLElement } from 'node-html-parser';
import type { Fact } from '../shared/types.ts';
import { ordinal } from '../shared/format.ts';
import { Semaphore } from './semaphore.ts';

// Wikimedia asks for contact info (email or URL) in the User-Agent; without it,
// requests are limited to ~10/minute. Set WIKIMEDIA_CONTACT in .env.
const CONTACT = process.env.WIKIMEDIA_CONTACT?.trim();
const UA = `HistoryGlobe/0.1 (personal local history study tool${CONTACT ? `; ${CONTACT}` : ''})`;

// Wikimedia etiquette: at most 3 concurrent requests.
const requests = new Semaphore(3);
const WP = 'https://en.wikipedia.org/w/api.php';
const WD = 'https://www.wikidata.org/w/api.php';

async function getJson(url: string, params: Record<string, string>) {
  const u = new URL(url);
  for (const [k, v] of Object.entries({ ...params, format: 'json', formatversion: '2', origin: '*' })) {
    u.searchParams.set(k, v);
  }
  // Wikimedia rate-limits bursts; back off and retry on 429/503.
  for (let attempt = 0; ; attempt++) {
    const res = await requests.run(() => fetch(u, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA } }));
    if (res.ok) return res.json() as Promise<any>;
    if ((res.status === 429 || res.status === 503) && attempt < 3) {
      const wait = Number(res.headers.get('retry-after')) * 1000 || 800 * 2 ** attempt;
      await new Promise((r) => setTimeout(r, Math.min(wait, 8000)));
      continue;
    }
    if (res.status === 429 && !CONTACT) {
      throw new Error('Wikipedia is rate-limiting requests. Add WIKIMEDIA_CONTACT (an email or URL) to .env to raise the limit from ~10 to 200 requests/minute, then restart.');
    }
    throw new Error(`${u.host} ${res.status}`);
  }
}

export const articleUrl = (title: string, anchor?: string) =>
  `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}${anchor ? `#${anchor}` : ''}`;

/** Deep link that scrolls to (and highlights) a passage in a Wikipedia article. */
export function passageUrl(title: string, quote: string) {
  const words = quote.replace(/\s+/g, ' ').trim().split(' ');
  const start = words.slice(0, 6).join(' ');
  const end = words.length > 12 ? words.slice(-4).join(' ') : '';
  const frag = end ? `${encodeURIComponent(start)},${encodeURIComponent(end)}` : encodeURIComponent(start);
  return `${articleUrl(title)}#:~:text=${frag}`;
}

// ---------------------------------------------------------------------------
// Title resolution

const inexactNote = (name: string, title: string) =>
  `The map data doesn’t link “${name}” to an article. Showing the closest match found, “${title}”, which may not be exactly the same group.`;

/** The first of `titles` that is a real article (following redirects, skipping disambiguation pages). */
async function existingArticle(titles: string[]): Promise<Resolved | null> {
  const d = await getJson(WP, { action: 'query', titles: titles.join('|'), redirects: '1', prop: 'pageprops', ppprop: 'wikibase_item|disambiguation' });
  const pages = (d.query?.pages ?? []) as any[];
  // Map each requested title through normalization/redirects to its final page.
  const final = (t: string) => {
    let x = t;
    for (const n of d.query?.normalized ?? []) if (n.from === x) x = n.to;
    for (const r of d.query?.redirects ?? []) if (r.from === x) x = r.to;
    return pages.find((p) => p.title === x);
  };
  for (const t of titles) {
    const p = final(t);
    if (p && !p.missing && !p.invalid && p.pageprops?.disambiguation === undefined) {
      return { title: p.title, qid: p.pageprops?.wikibase_item ?? '' };
    }
  }
  return null;
}

export type Resolved = { title: string; qid: string; matchNote?: string };

/**
 * Find the Wikipedia article for a map feature. Cliopatria's article titles are more
 * reliable than its Wikidata ids (some ids point at the wrong item), so the title wins
 * and the id is taken from the article itself.
 */
export async function resolve(opts: { qid?: string; title?: string; name?: string }): Promise<Resolved | null> {
  if (opts.title) {
    const d = await getJson(WP, { action: 'query', titles: opts.title, redirects: '1', prop: 'pageprops', ppprop: 'wikibase_item' });
    const p = d.query?.pages?.[0];
    if (p && !p.missing && !p.invalid) return { title: p.title, qid: p.pageprops?.wikibase_item ?? '' };
  }
  if (opts.qid) {
    const d = await getJson(WD, { action: 'wbgetentities', ids: opts.qid, props: 'sitelinks', sitefilter: 'enwiki' });
    const t = d.entities?.[opts.qid]?.sitelinks?.enwiki?.title;
    if (t) return { title: t, qid: opts.qid };
  }
  if (opts.name) {
    // Names from historical-basemaps have no article link. Prefer exact matches, then a
    // Wikidata label/alias match, and fall back to full-text search, flagging anything inexact.
    const name = opts.name;
    const exact = await existingArticle([name, `${name} people`, `${name} culture`]);
    if (exact) return exact;

    const wd = await getJson(WD, { action: 'wbsearchentities', search: name, language: 'en', type: 'item', limit: '7' });
    const ids: string[] = (wd.search ?? []).map((x: any) => x.id);
    if (ids.length) {
      const links = await getJson(WD, { action: 'wbgetentities', ids: ids.join('|'), props: 'sitelinks', sitefilter: 'enwiki' });
      for (const id of ids) {
        const title = links.entities?.[id]?.sitelinks?.enwiki?.title;
        if (title && (await existingArticle([title]))) {
          return { title, qid: id, matchNote: inexactNote(name, title) };
        }
      }
    }

    const d = await getJson(WP, {
      action: 'query', generator: 'search', gsrsearch: name, gsrlimit: '5',
      prop: 'pageprops', ppprop: 'wikibase_item|disambiguation',
    });
    const pages = ((d.query?.pages ?? []) as any[]).sort((a, b) => a.index - b.index);
    const p = pages.find((x) => x.pageprops?.disambiguation === undefined);
    if (p) return { title: p.title, qid: p.pageprops?.wikibase_item ?? '', matchNote: inexactNote(name, p.title) };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Article parsing

export type Section = { heading: string; anchor: string; paragraphs: string[] };
export type Article = {
  title: string;
  revid: number;
  url: string;
  sections: Section[];
  /** "Main article: X" hatnote links keyed by the section they appear in. */
  mainArticles: Array<{ section: string; title: string }>;
  furtherReading: Array<{ text: string; url?: string }>;
  externalLinks: string[];
};

const STOP_SECTIONS = /^(see also|references|notes|footnotes|citations|sources|bibliography|further reading|external links|works cited|explanatory notes)$/i;
const READING_SECTIONS = /^(further reading|bibliography|sources|works cited)$/i;
const SKIP_SELECTORS = [
  'table', 'figure', 'style', 'script', '.navbox', '.reflist', '.mw-references-wrap', 'sup.reference',
  '.mw-editsection', '.thumb', '.infobox', '.sidebar', '.metadata', '.ambox', '.shortdescription',
  '.noprint', 'math', '.mwe-math-element', 'link',
];

const clean = (s: string) =>
  s.replace(/\[\d+\]|\[[a-z]\]|\[citation needed\]|\[note \d+\]/gi, '').replace(/\s+/g, ' ').trim();

/** A (possibly nested) HTML list as bullet lines, nested items indented beneath their parent. */
export function listLines(list: HTMLElement, depth = 0): string[] {
  const lines: string[] = [];
  for (const item of list.childNodes) {
    if (!(item instanceof HTMLElement) || !/^(LI|DD|DT)$/.test(item.tagName)) continue;
    const nested = item.childNodes.filter((n): n is HTMLElement => n instanceof HTMLElement && /^(UL|OL|DL)$/.test(n.tagName));
    nested.forEach((n) => n.remove());
    const text = clean(item.text);
    if (text) lines.push(`${'  '.repeat(depth)}• ${text}`);
    for (const n of nested) lines.push(...listLines(n, depth + 1));
  }
  return lines;
}

export async function fetchArticle(title: string): Promise<Article> {
  const d = await getJson(WP, {
    action: 'parse', page: title, prop: 'text|revid|externallinks', redirects: '1',
    disableeditsection: '1', disabletoc: '1',
  });
  if (d.error) throw new Error(`Wikipedia: ${d.error.info}`);
  const resolvedTitle: string = d.parse.title;
  const root = parse(d.parse.text);
  const body = (root.querySelector('.mw-parser-output') ?? root) as HTMLElement;

  // Collect hatnotes before stripping, they're the gateway to sub-articles.
  const sections: Section[] = [{ heading: 'Introduction', anchor: '', paragraphs: [] }];
  const mainArticles: Article['mainArticles'] = [];
  const furtherReading: Article['furtherReading'] = [];
  let current = sections[0];
  let stopped = false;
  let inReading = false;

  for (const node of body.childNodes) {
    if (!(node instanceof HTMLElement)) continue;
    const heading = node.classList.contains('mw-heading') ? node.querySelector('h2,h3,h4') : /^H[234]$/.test(node.tagName) ? node : null;
    if (heading) {
      const text = clean(heading.text);
      if (STOP_SECTIONS.test(text)) {
        stopped = true;
        inReading = READING_SECTIONS.test(text);
        continue;
      }
      if (stopped && heading.tagName === 'H2') inReading = false;
      if (stopped) continue;
      current = { heading: text, anchor: heading.getAttribute('id') ?? text.replace(/ /g, '_'), paragraphs: [] };
      sections.push(current);
      continue;
    }
    if (inReading) {
      for (const li of node.querySelectorAll('li')) {
        const a = li.querySelector('a.external');
        const text = clean(li.text);
        if (text.length > 15) furtherReading.push({ text, url: a?.getAttribute('href') ?? undefined });
      }
      continue;
    }
    if (stopped) continue;
    if (node.classList.contains('hatnote')) {
      if (/^main articles?:/i.test(node.text.trim())) {
        for (const a of node.querySelectorAll('a')) {
          const t = a.getAttribute('title');
          if (t && !t.includes(':')) mainArticles.push({ section: current.heading, title: t });
        }
      }
      continue;
    }
    if (SKIP_SELECTORS.some((s) => s.startsWith('.') ? node.classList.contains(s.slice(1)) : node.tagName === s.toUpperCase())) continue;
    for (const sel of SKIP_SELECTORS) node.querySelectorAll(sel).forEach((n) => n.remove());
    if (node.tagName === 'P') {
      const t = clean(node.text);
      if (t) current.paragraphs.push(t);
    } else if (node.tagName === 'UL' || node.tagName === 'OL' || node.tagName === 'DL') {
      const lines = listLines(node);
      if (lines.length) current.paragraphs.push(lines.join('\n'));
    } else if (node.tagName === 'BLOCKQUOTE') {
      const t = clean(node.text);
      if (t) current.paragraphs.push(`“${t}”`);
    }
  }

  return {
    title: resolvedTitle,
    revid: d.parse.revid,
    url: articleUrl(resolvedTitle),
    sections: sections.filter((s) => s.paragraphs.length),
    mainArticles,
    furtherReading: furtherReading.slice(0, 25),
    externalLinks: d.parse.externallinks ?? [],
  };
}

export function articleText(a: Article, maxChars: number): { text: string; truncated: boolean } {
  let text = '';
  for (const s of a.sections) {
    const chunk = `\n## ${s.heading}\n\n${s.paragraphs.join('\n\n')}\n`;
    if (text.length + chunk.length > maxChars) return { text: text.trim(), truncated: true };
    text += chunk;
  }
  return { text: text.trim(), truncated: false };
}

/** Which of the given titles exist (following redirects)? */
export async function existingTitles(titles: string[]): Promise<string[]> {
  if (!titles.length) return [];
  const d = await getJson(WP, { action: 'query', titles: titles.slice(0, 50).join('|'), redirects: '1' });
  return (d.query?.pages ?? []).filter((p: any) => !p.missing && !p.invalid).map((p: any) => p.title as string);
}

// ---------------------------------------------------------------------------
// Wikidata facts

const FACT_PROPS: Record<string, string> = {
  P31: 'Instance of',
  P36: 'Capital',
  P122: 'Government',
  P140: 'Religion',
  P37: 'Official language',
  P2936: 'Languages used',
  P172: 'Ethnic groups',
  P38: 'Currency',
  P571: 'Founded',
  P576: 'Dissolved',
  P1365: 'Preceded by',
  P155: 'Preceded by',
  P1366: 'Succeeded by',
  P156: 'Succeeded by',
};

/** Format a Wikidata time value at its stated precision (6 = millennium, 7 = century, 8 = decade, 9+ = year). */
export function formatTime(t: { time: string; precision: number }) {
  const m = /^([+-])0*(\d+)-(\d\d)-(\d\d)/.exec(t.time);
  if (!m) return t.time;
  const year = Number(m[2]);
  const bce = m[1] === '-';
  const era = bce ? ' BCE' : year < 1000 ? ' CE' : '';
  if (t.precision <= 6) return `${ordinal(Math.max(1, Math.ceil(year / 1000)))} millennium${bce ? ' BCE' : ' CE'}`;
  if (t.precision === 7) return `${ordinal(Math.max(1, Math.ceil(year / 100)))} century${bce ? ' BCE' : ' CE'}`;
  if (t.precision === 8) return `${year}s${era}`;
  return `${year}${era}`;
}

export async function fetchFacts(qid: string): Promise<Fact[]> {
  if (!qid) return [];
  const d = await getJson(WD, { action: 'wbgetentities', ids: qid, props: 'claims' });
  const claims = d.entities?.[qid]?.claims ?? {};
  const facts = new Map<string, Fact>();
  const refQids = new Set<string>();
  const pending: Array<{ label: string; qid: string }> = [];

  for (const [prop, label] of Object.entries(FACT_PROPS)) {
    // Respect Wikidata ranks: never show deprecated claims, and if any claim is
    // marked preferred, show only the preferred ones.
    const all = ((claims[prop] ?? []) as any[]).filter((c) => c.rank !== 'deprecated');
    const ranked = all.some((c) => c.rank === 'preferred') ? all.filter((c) => c.rank === 'preferred') : all;
    for (const c of ranked.slice(0, 12)) {
      const v = c.mainsnak?.datavalue?.value;
      if (!v) continue;
      const f = facts.get(label) ?? { prop, label, values: [] };
      facts.set(label, f);
      if (v.id) {
        refQids.add(v.id);
        pending.push({ label, qid: v.id });
      } else if (v.time) {
        const text = formatTime(v);
        if (!f.values.some((x) => x.label === text)) f.values.push({ label: text });
      }
    }
  }

  const ids = [...refQids];
  const labels = new Map<string, { label: string; wikipedia?: string }>();
  for (let i = 0; i < ids.length; i += 50) {
    const r = await getJson(WD, {
      action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props: 'labels|sitelinks',
      languages: 'en', sitefilter: 'enwiki',
    });
    for (const [id, e] of Object.entries<any>(r.entities ?? {})) {
      labels.set(id, { label: e.labels?.en?.value ?? id, wikipedia: e.sitelinks?.enwiki?.title });
    }
  }
  for (const p of pending) {
    const l = labels.get(p.qid);
    const f = facts.get(p.label)!;
    if (!f.values.some((v) => v.qid === p.qid)) f.values.push({ qid: p.qid, label: l?.label ?? p.qid, wikipedia: l?.wikipedia });
  }
  return [...facts.values()].filter((f) => f.values.length);
}

// ---------------------------------------------------------------------------
// Further reading

const SCHOLARLY = /(doi\.org|jstor\.org|archive\.org\/details|books\.google|britannica\.com|cambridge\.org|oup\.com|oxfordreference|brill\.com|persee\.fr|worldhistory\.org|plato\.stanford\.edu|iranicaonline\.org|metmuseum\.org|britishmuseum\.org|\.edu\/|perseus\.tufts|academic\.oup|tandfonline|springer\.com|muse\.jhu\.edu|degruyter)/i;

export function scholarlyLinks(links: string[]): string[] {
  const seen = new Set<string>();
  return links
    .map((l) => (l.startsWith('//') ? `https:${l}` : l))
    .filter((l) => SCHOLARLY.test(l) && !seen.has(l) && seen.add(l))
    .slice(0, 30);
}

export function searchLinks(name: string) {
  const q = encodeURIComponent(name);
  return [
    { label: 'Encyclopaedia Britannica', url: `https://www.britannica.com/search?query=${q}` },
    { label: 'World History Encyclopedia', url: `https://www.worldhistory.org/search/?q=${q}` },
    { label: 'Stanford Encyclopedia of Philosophy', url: `https://plato.stanford.edu/search/searcher.py?query=${q}` },
    { label: 'JSTOR (scholarly articles)', url: `https://www.jstor.org/action/doBasicSearch?Query=${q}` },
  ];
}
