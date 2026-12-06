// Picks who writes entries: the local Claude Code CLI, else the Claude API with the user's key, else nobody
// (entries then show Wikipedia's own text).
import { claudeAvailable, runClaude } from './claudeCode.ts';
import { runAnthropicApi } from './anthropicApi.ts';

export type WriterKind = 'cli' | 'api' | 'wikipedia';

let apiKey: () => string | undefined = () => undefined;

/** Where the user's API key comes from; set once by the app. */
export function useApiKey(get: () => string | undefined) {
  apiKey = get;
}

export function pickWriter(opts: { aiOff: boolean; cli: boolean; key: boolean }): WriterKind {
  if (opts.aiOff) return 'wikipedia';
  if (opts.cli) return 'cli';
  return opts.key ? 'api' : 'wikipedia';
}

export const currentWriter = (): WriterKind =>
  pickWriter({ aiOff: process.env.HISTORY_GLOBE_AI === 'off', cli: claudeAvailable(), key: !!apiKey() });

/** Streams text deltas from whichever writer is active. */
export function runWriter(opts: { system: string; prompt: string }): AsyncGenerator<string> {
  const writer = currentWriter();
  if (writer === 'cli') return runClaude(opts);
  const key = apiKey();
  if (writer === 'api' && key) return runAnthropicApi(key, opts);
  throw new Error('No entry writer is set up.');
}
