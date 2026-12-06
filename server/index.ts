// Dev entry point: the API alone on :8787, behind Vite's proxy. The desktop app embeds `createApp` instead.
import 'dotenv/config';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { currentWriter } from './writer.ts';

const PORT = Number(process.env.PORT ?? 8787);
const app = createApp({ dataDir: import.meta.dirname });

const WRITERS = { cli: 'written by headless Claude Code', api: 'written through the Claude API', wikipedia: 'shown as Wikipedia text' };
serve({ fetch: app.fetch, port: PORT }, () => {
  console.log(`History Globe API on http://localhost:${PORT} (entries ${WRITERS[currentWriter()]})`);
});
