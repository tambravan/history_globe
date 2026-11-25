// Gathers source documents for an article and has a headless Claude Code session
// write a sectioned study entry grounded in them. Every claim carries an inline
// quote marker, which we verify against the source text before showing it.
import type { Block, Citation, Source } from '../shared/types.ts';
import { articleText, existingTitles, fetchArticle, passageUrl, type Article } from './wiki.ts';
import { runClaude } from './claudeCode.ts';
import { CiteParser, normalize, quoteInSource } from './cite.ts';

export type SourceDoc = { article: Article; text: string; truncated: boolean };

const MAIN_MAX = 120_000;
const SUB_MAX = 40_000;
const MAX_SUBARTICLES = 4;

// Sub-articles most likely to deepen the culture / belief / motive angle, best first.
const TOPIC_PRIORITY = [
  /relig|myth|belief|cult|church|islam|christ|buddh|hindu|pagan|god/i,
  /cultur|society|social|daily life|women|family|tradition|custom|art|music|literature|cuisine/i,
  /philosoph|thought|ideolog|science|education/i,
  /law|government|politic|administration|constitution/i,
  /econom|trade|agricultur|slavery|currency/i,
  /military|army|war|conquest|expansion|campaign/i,
];

function rank(title: string, section: string) {
  const i = TOPIC_PRIORITY.findIndex((re) => re.test(`${title} ${section}`));
  return i === -1 ? TOPIC_PRIORITY.length : i;
}

export async function gatherSources(main: Article): Promise<SourceDoc[]> {
  const candidates = [...new Map(main.mainArticles.map((m) => [m.title, m])).values()]
    .filter((m) => m.title !== main.title && rank(m.title, m.section) < TOPIC_PRIORITY.length)
    .sort((a, b) => rank(a.title, a.section) - rank(b.title, b.section))
    .map((m) => m.title);

  // Conventional sub-article names, used when the article itself doesn't link them.
  const t = main.title;
  const conventional = await existingTitles([
    `Religion in ${t}`, `Religion in the ${t}`, `${t} religion`, `Culture of ${t}`, `Culture of the ${t}`,
  ]).catch(() => []);

  const picked = [...new Set([...conventional, ...candidates])].slice(0, MAX_SUBARTICLES);
  const subs = await Promise.all(picked.map((title) => fetchArticle(title).catch(() => null)));
  const docs: SourceDoc[] = [{ article: main, ...articleText(main, MAIN_MAX) }];
  for (const s of subs) if (s?.sections.length) docs.push({ article: s, ...articleText(s, SUB_MAX) });
  return docs;
}

export const sourcesOf = (docs: SourceDoc[]): Source[] =>
  docs.map((d, index) => ({ index, title: d.article.title, url: d.article.url, revid: d.article.revid, truncated: d.truncated }));

const SYSTEM = `You are a careful historian writing an in-depth study entry for a curious reader who wants to understand a people, polity, or movement: their culture, traditions, religion, philosophy and worldview, motives, and how they lived.

Ground rules:
- Use ONLY the documents provided inside <documents>. Every factual sentence must be supported by those documents. Do not add facts from memory, even well-known ones.
- If the documents say little or nothing about a section's topic, write a single sentence saying the provided sources do not cover it, and move on. Never pad.
- Where the documents mention scholarly disagreement, uncertainty, or limited evidence, say so plainly. Distinguish what ancient/primary sources claimed from what modern scholarship concludes when the documents make that distinction.
- Describe beliefs and motives in the group's own terms as the sources present them, without moralizing or presentism.
- Be specific in the prose itself: names, dates, places, numbers, practices, texts, institutions. The reader sees your sentences, not the quotes, so a sentence like "Shared spaces helped create identity" is not acceptable; say which spaces, where, when, and what the sources say they did.
- Explain the why as well as the what: the beliefs, values, incentives and circumstances the sources give for how people lived and what they did.

Format:
- Use exactly these section headings, each on its own line starting with "## ", in this order:
  ## Overview
  ## Origins and Movements
  ## Society and Daily Life
  ## Culture and Traditions
  ## Religion and Beliefs
  ## Philosophy and Worldview
  ## Governance and Law
  ## Economy and Trade
  ## Warfare and Motives
  ## Decline, Transformation, and Legacy
  ## What Historians Debate
- Under each heading write flowing prose paragraphs separated by blank lines. No bullet lists, no bold, no tables.
- Aim for depth: 3–5 substantial paragraphs for well-covered sections; a well-documented subject should run to roughly 3,000–4,500 words in total.

Citations (required):
- After every sentence that states a fact, after its final punctuation, add one or more markers of the form {{cite|N|QUOTE}}, where N is the document's index attribute and QUOTE is copied character-for-character from that document: one contiguous span of 6–30 words that directly supports the sentence.
- Never paraphrase, shorten with ellipses, join separate passages, or add or fix punctuation inside QUOTE. Do not put the characters "|" or "}}" inside QUOTE.
- Software checks every QUOTE against the document text; any quote that is not found verbatim is shown to the reader as unverified.
- Headings and the one-sentence "the sources do not cover this" notes need no marker.

Output only the entry itself, starting with "## Overview". No preamble or closing remarks.`;

export type SynthEvent =
  | { type: 'status'; message: string }
  | { type: 'delta'; i: number; text: string }
  | { type: 'cite'; i: number; citation: Citation };

/** Streams the entry as text deltas and verified citations; returns the finished blocks. */
export async function* synthesize(docs: SourceDoc[]): AsyncGenerator<SynthEvent, Block[]> {
  const subject = docs[0].article.title;
  const prompt = [
    '<documents>',
    ...docs.map((d, i) => `<document index="${i}" title="${d.article.title.replace(/"/g, "'")}">\n${d.text}\n</document>`),
    '</documents>',
    '',
    `Write the study entry for: ${subject}`,
  ].join('\n');
  const normalizedDocs = docs.map((d) => normalize(d.text));

  yield { type: 'status', message: `Claude is reading ${docs.length} Wikipedia article${docs.length > 1 ? 's' : ''} and writing a cited entry…` };

  // A citation closes the current block; following text starts a new one. Indices
  // emitted with each event are positions in `blocks`, which is returned as-is.
  const blocks: Block[] = [{ text: '', citations: [] }];
  const parser = new CiteParser();
  function* handle(events: ReturnType<CiteParser['feed']>): Generator<SynthEvent> {
    for (const ev of events) {
      let i = blocks.length - 1;
      if (ev.type === 'text') {
        if (blocks[i].citations.length) i = blocks.push({ text: '', citations: [] }) - 1;
        blocks[i].text += ev.text;
        yield { type: 'delta', i, text: ev.text };
      } else {
        const title = docs[ev.doc]?.article.title;
        const verified = title !== undefined && quoteInSource(normalizedDocs[ev.doc], ev.quote);
        const citation: Citation = { doc: ev.doc, quote: ev.quote, url: title ? passageUrl(title, ev.quote) : '', verified };
        blocks[i].citations.push(citation);
        yield { type: 'cite', i, citation };
      }
    }
  }

  for await (const chunk of runClaude({ system: SYSTEM, prompt })) yield* handle(parser.feed(chunk));
  yield* handle(parser.flush());
  return blocks;
}
