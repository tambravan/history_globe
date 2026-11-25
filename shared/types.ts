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
