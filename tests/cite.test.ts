import { describe, expect, it } from 'vitest';
import { CiteParser, normalize, quoteInSource } from '../server/cite.ts';

const run = (chunks: string[]) => {
  const p = new CiteParser();
  return [...chunks.flatMap((c) => p.feed(c)), ...p.flush()];
};
const text = (evs: ReturnType<typeof run>) => evs.filter((e) => e.type === 'text').map((e: any) => e.text).join('');

describe('CiteParser', () => {
  it('extracts markers and keeps surrounding text', () => {
    const evs = run(['Rome was large. {{cite|0|dominated the Mediterranean}} Next.']);
    expect(text(evs)).toBe('Rome was large.  Next.');
    expect(evs.filter((e) => e.type === 'cite')).toEqual([{ type: 'cite', doc: 0, quote: 'dominated the Mediterranean' }]);
  });
  it('handles markers split across stream chunks', () => {
    const evs = run(['Rome was large. {', '{ci', 'te|2|the classical', ' period}', '} after']);
    expect(evs.find((e) => e.type === 'cite')).toEqual({ type: 'cite', doc: 2, quote: 'the classical period' });
    expect(text(evs)).toBe('Rome was large.  after');
  });
  it('does not swallow ordinary braces or trailing text', () => {
    expect(text(run(['a {b} c {', '']))).toBe('a {b} c {');
  });
  it('strips quotation marks around the quote and ignores malformed markers', () => {
    const evs = run(['x {{cite|1|"quoted words here"}} {{cite|z|bad}}']);
    expect(evs.filter((e) => e.type === 'cite')).toEqual([{ type: 'cite', doc: 1, quote: 'quoted words here' }]);
  });
});

describe('quoteInSource', () => {
  const src = normalize('The Roman Empire was a state that dominated the Mediterranean — and much of “Europe”.');
  it('accepts verbatim quotes despite case, whitespace, dash and curly-quote differences', () => {
    expect(quoteInSource(src, 'state that  dominated the MEDITERRANEAN - and much')).toBe(true);
    expect(quoteInSource(src, 'the Mediterranean — and much of "Europe".')).toBe(true);
    expect(quoteInSource(src, 'much of "Europe"')).toBe(false); // under five words: too weak to count
  });
  it('rejects paraphrases, ellipses and too-short quotes', () => {
    expect(quoteInSource(src, 'a state which controlled the Mediterranean')).toBe(false);
    expect(quoteInSource(src, 'The Roman Empire ... Mediterranean')).toBe(false);
    expect(quoteInSource(src, 'Roman Empire')).toBe(false);
  });
});
