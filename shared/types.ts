// Types shared by the API server and the frontend.

/** A quoted passage supporting part of an entry. `verified`: found verbatim in the cited source. */
export type Citation = { doc: number; quote: string; url: string; verified: boolean };

/** A run of entry text and the citations that close it. */
export type Block = { text: string; citations: Citation[] };

/** A Wikipedia article the entry was written from. */
export type Source = { index: number; title: string; url: string; revid: number; truncated: boolean };

export type FactValue = { label: string; qid?: string; wikipedia?: string };
export type Fact = { prop: string; label: string; values: FactValue[] };

/** Everything about an entry that depends only on the article (safe to cache by title). */
export type ArticleMeta = {
  title: string;
  qid: string;
  url: string;
  revid: number;
  mode: 'ai' | 'wikipedia';
  facts: Fact[];
  factsVersion: number;
  sources: Source[];
  furtherReading: Array<{ text: string; url?: string }>;
  scholarly: string[];
  related: Array<{ section: string; title: string }>;
};

/** What the client receives: article meta plus details of this particular request. */
export type EntityMeta = ArticleMeta & {
  name: string;
  matchNote?: string;
  search: Array<{ label: string; url: string }>;
  cachedAt?: number;
};

/** One row of the search index the data pipeline writes to `public/data/polity-index.json`. */
export type IndexEntry = {
  name: string; wikipedia: string; wikidata: string; from: number; to: number;
  bbox: [number, number, number, number]; peakYear: number; peakArea: number; source: 'cliopatria' | 'historical-basemaps';
};

/** Who writes entries: the Claude Code CLI, the Claude API, or nobody (Wikipedia's own text). */
export type WriterKind = 'cli' | 'api' | 'wikipedia';

/** GET/POST /api/settings response. */
export type Settings = { writer: WriterKind; hasKey: boolean; keyFromEnv: boolean };

/** [year, people] points, sorted by year. */
export type PopSeries = Array<[number, number]>;

/**
 * A state's modelled population (HYDE 3.3 summed inside its borders), from `public/data/population.json`.
 * Each span is one mapped shape: [from, to, series covering at least that range].
 */
export type PopulationEntry = {
  name: string; wikipedia: string; wikidata: string; from: number; to: number;
  bbox: [number, number, number, number]; spans: Array<[number, number, PopSeries]>;
};

/** A city from `public/data/cities.json`: recorded sizes, and the states it lay in ([from, to, state]). */
export type City = { name: string; lon: number; lat: number; pops: PopSeries; rulers: Array<[number, number, string]> };
