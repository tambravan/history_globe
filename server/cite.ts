// Inline citation markers: the model writes `{{cite|<doc index>|<verbatim quote>}}`
// after claims; we parse them out of the text stream and check each quote really
// appears in the cited source document.

export type CiteEvent = { type: 'text'; text: string } | { type: 'cite'; doc: number; quote: string };

const OPEN = '{{cite|';
const CLOSE = '}}';

/** Incremental parser: feed text chunks, get text and citation events back. */
export class CiteParser {
  private buf = '';

  feed(chunk: string): CiteEvent[] {
    this.buf += chunk;
    const out: CiteEvent[] = [];
    for (;;) {
      const start = this.buf.indexOf(OPEN);
      if (start === -1) {
        // Hold back a tail that could be the start of a marker.
        const keep = partialPrefixLength(this.buf, OPEN);
        const text = this.buf.slice(0, this.buf.length - keep);
        if (text) out.push({ type: 'text', text });
        this.buf = this.buf.slice(this.buf.length - keep);
        return out;
      }
      if (start > 0) out.push({ type: 'text', text: this.buf.slice(0, start) });
      const end = this.buf.indexOf(CLOSE, start + OPEN.length);
      if (end === -1) {
        this.buf = this.buf.slice(start);
        return out;
      }
      const body = this.buf.slice(start + OPEN.length, end);
      this.buf = this.buf.slice(end + CLOSE.length);
      const bar = body.indexOf('|');
      const doc = Number(body.slice(0, bar));
      const quote = body.slice(bar + 1).trim().replace(/^["“”']+|["“”']+$/g, '');
      if (bar > 0 && Number.isInteger(doc) && quote) out.push({ type: 'cite', doc, quote });
    }
  }

  flush(): CiteEvent[] {
    const text = this.buf;
    this.buf = '';
    return text ? [{ type: 'text', text }] : [];
  }
}

function partialPrefixLength(s: string, token: string): number {
  for (let k = Math.min(token.length - 1, s.length); k > 0; k--) {
    if (s.endsWith(token.slice(0, k))) return k;
  }
  return 0;
}

/** Lowercase, unify quotes/dashes, collapse whitespace — but never alter words. */
export function normalize(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * True if `quote` occurs verbatim (modulo the normalization above) in the source.
 * Pass the source already run through `normalize` (it's reused across many quotes).
 */
export function quoteInSource(normalizedSource: string, quote: string): boolean {
  const q = normalize(quote).replace(/[.,;:]+$/, '');
  if (q.split(' ').length < 5) return false; // too short to be meaningful evidence
  return normalizedSource.includes(q);
}
