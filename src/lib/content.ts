import { useEffect, useState } from 'react';
import type { Block, Citation, EntityMeta } from '../../shared/types.ts';
import type { Entity } from '../store.ts';

export type { Block, Citation };
export type Meta = EntityMeta;

export type ContentState = {
  meta: Meta | null;
  blocks: Block[];
  status: string | null;
  error: string | null;
  done: boolean;
};

const empty: ContentState = { meta: null, blocks: [], status: null, error: null, done: false };

export function entityQuery(e: Entity): string {
  const p = new URLSearchParams();
  if (e.wikipedia) p.set('title', e.wikipedia);
  if (e.qid) p.set('qid', e.qid);
  p.set('name', e.name);
  return p.toString();
}

/**
 * Streams an entity's content from the API (SSE). Keyed on the request string, so
 * re-opening the same entity doesn't restart it. `refreshNonce` > 0 asks for a rebuild once.
 */
export function useEntityContent(entity: Entity | undefined, refreshNonce: number): ContentState {
  const [state, setState] = useState<ContentState>(empty);
  const query = entity ? entityQuery(entity) : null;

  useEffect(() => {
    if (!query) return;
    setState({ ...empty, status: 'Loading…' });
    const es = new EventSource(`/api/entity?${query}${refreshNonce > 0 ? '&refresh=1' : ''}`);
    let closed = false;
    // Stream deltas arrive keyed by block index; render at most once per frame.
    const byIndex = new Map<number, Block>();
    let frame = 0;
    const flush = () => {
      frame = 0;
      if (!closed) setState((s) => ({ ...s, blocks: [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b) }));
    };
    const scheduleFlush = () => { frame ||= requestAnimationFrame(flush); };
    const data = (e: Event) => JSON.parse((e as MessageEvent).data);

    es.addEventListener('meta', (e) => setState((s) => ({ ...s, meta: data(e) })));
    es.addEventListener('status', (e) => setState((s) => ({ ...s, status: data(e).message })));
    es.addEventListener('full', (e) => {
      (data(e) as Block[]).forEach((b, i) => byIndex.set(i, b));
      flush();
    });
    es.addEventListener('delta', (e) => {
      const { i, text } = data(e);
      const b = byIndex.get(i) ?? { text: '', citations: [] };
      byIndex.set(i, { ...b, text: b.text + text });
      setState((s) => (s.status ? { ...s, status: null } : s));
      scheduleFlush();
    });
    es.addEventListener('cite', (e) => {
      const { i, citation } = data(e);
      const b = byIndex.get(i) ?? { text: '', citations: [] };
      byIndex.set(i, { ...b, citations: [...b.citations, citation] });
      scheduleFlush();
    });
    es.addEventListener('done', () => {
      es.close();
      flush();
      setState((s) => ({ ...s, status: null, done: true }));
    });
    // Fires both for the server's own `error` event (with data) and for connection loss.
    es.addEventListener('error', (e) => {
      const payload = (e as MessageEvent).data;
      es.close();
      setState((s) => ({
        ...s,
        status: null,
        done: true,
        error: payload ? JSON.parse(payload).message : s.done ? null : 'Lost connection to the local API server. Is `npm run dev` running?',
      }));
    });
    return () => {
      closed = true;
      cancelAnimationFrame(frame);
      es.close();
    };
  }, [query, refreshNonce]);

  return state;
}

// ---------------------------------------------------------------------------
// Turn streamed blocks into headings + paragraphs with numbered citations.

export type Inline = { text: string; cites: number[] };
export type Para = { kind: 'h' | 'p'; inlines: Inline[]; id?: string };

export function layout(blocks: Block[]): { paras: Para[]; cites: Citation[] } {
  const cites: Citation[] = [];
  const citeIndex = new Map<string, number>();
  const paras: Para[] = [];
  let cur: Para | null = null;

  const endPara = () => {
    if (cur && cur.inlines.some((i) => i.text.trim())) paras.push(cur);
    cur = null;
  };

  for (const b of blocks) {
    const tokens = b.text.split(/(\n+)/);
    let lastInline: Inline | null = null;
    for (let tok of tokens) {
      if (!tok) continue;
      if (/^\n+$/.test(tok)) { endPara(); continue; }
      if (!cur && /^#{2,3}\s/.test(tok.trimStart())) {
        const text = tok.replace(/^\s*#{2,3}\s+/, '').trim();
        paras.push({ kind: 'h', inlines: [{ text, cites: [] }], id: `sec-${text.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` });
        continue;
      }
      if (!cur) cur = { kind: 'p', inlines: [] };
      // A marker placed before the sentence's punctuation ("AD {{cite}}.") would leave "AD ." —
      // pull the punctuation back onto the previous text so the marker follows it.
      const prev = (cur as Para).inlines.at(-1);
      const punct = /^\s*([.,;:!?)]+)/.exec(tok);
      if (prev && punct) {
        prev.text = prev.text.trimEnd() + punct[1];
        tok = tok.slice(punct[0].length);
        if (!tok) continue;
      }
      lastInline = { text: tok, cites: [] };
      (cur as Para).inlines.push(lastInline);
    }
    if (b.citations.length) {
      const nums = b.citations.map((c) => {
        const key = `${c.doc}|${c.quote}`;
        let n = citeIndex.get(key);
        if (n === undefined) {
          n = cites.length;
          cites.push(c);
          citeIndex.set(key, n);
        }
        return n;
      });
      const target = lastInline ?? (cur as Para | null)?.inlines.at(-1);
      if (target) target.cites.push(...nums.filter((n) => !target.cites.includes(n)));
    }
  }
  endPara();
  return { paras, cites };
}
