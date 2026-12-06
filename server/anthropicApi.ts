// Writes an entry through the Claude API with the user's own key, for machines without the `claude` CLI.
import Anthropic from '@anthropic-ai/sdk';
import { Semaphore } from './semaphore.ts';

const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const EFFORT = (process.env.CLAUDE_EFFORT || 'high') as 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const requests = new Semaphore(2);

/** Checks a key with a free Models API call; throws the API's message when it is rejected. */
export async function checkApiKey(apiKey: string): Promise<void> {
  try {
    await new Anthropic({ apiKey, maxRetries: 0 }).models.retrieve(MODEL);
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Anthropic doesn’t recognize this key.');
    if (e instanceof Anthropic.PermissionDeniedError) throw new Error(`This key can’t use ${MODEL}.`);
    throw e;
  }
}

/** Streams text deltas from a single Claude API request, with the same contract as `runClaude`. */
export async function* runAnthropicApi(apiKey: string, opts: { system: string; prompt: string }): AsyncGenerator<string> {
  await requests.acquire();
  try {
    const stream = new Anthropic({ apiKey }).beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      output_config: { effort: EFFORT },
      // A safety-classifier decline is retried server-side on Anthropic's recommended model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: opts.system,
      messages: [{ role: 'user', content: opts.prompt }],
    });
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield event.delta.text;
    }
    const message = await stream.finalMessage();
    if (message.stop_reason === 'max_tokens') throw new Error('The entry was cut off (output limit reached).');
    if (message.stop_reason === 'refusal') throw new Error('Claude declined to write this entry.');
  } finally {
    requests.release();
  }
}
