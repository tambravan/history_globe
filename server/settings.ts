// The user's Claude API key, kept in the app's data folder. The desktop app encrypts it with the OS keychain.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Encrypts to and decrypts from base64. */
export type Secrets = { encrypt(text: string): Promise<string>; decrypt(data: string): Promise<string> };

export function keyStore(dataDir: string, secrets?: Secrets) {
  const file = join(dataDir, 'settings.json');
  const read = (): { apiKey?: string } => {
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; }
  };
  let key: string | undefined;
  const stored = read().apiKey;
  if (stored) {
    if (!secrets) key = stored;
    else secrets.decrypt(stored).then((k) => { key ??= k; }, (e) => console.warn('Could not read the saved API key:', e.message));
  }

  return {
    /** An `ANTHROPIC_API_KEY` in the environment wins over the saved one. */
    get: () => process.env.ANTHROPIC_API_KEY || key,
    fromEnv: () => !!process.env.ANTHROPIC_API_KEY,
    async set(next: string | null) {
      const apiKey = next && (secrets ? await secrets.encrypt(next) : next);
      const { apiKey: _, ...rest } = read();
      writeFileSync(file, JSON.stringify({ ...rest, ...(apiKey && { apiKey }) }, null, 2), { mode: 0o600 });
      key = next ?? undefined;
    },
  };
}
