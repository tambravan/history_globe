// Runs a headless Claude Code session (`claude -p`) and streams its text output.
// Uses whatever login the local Claude Code CLI has, so no API key is needed.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Semaphore } from './semaphore.ts';

const TIMEOUT_MS = 10 * 60_000;
const sessions = new Semaphore(2);

// Apps opened from Finder or the Start menu don't get the shell's PATH, so also try the usual install locations.
const CANDIDATES = [
  'claude',
  join(homedir(), '.local', 'bin', 'claude'),
  join(homedir(), '.claude', 'local', 'claude'),
  '/opt/homebrew/bin/claude',
  '/usr/local/bin/claude',
];

let bin: string | null | undefined;
/** The first `claude` CLI that runs, or null. Found once per process. */
export function claudeBin(): string | null {
  if (bin !== undefined) return bin;
  const tries = process.env.CLAUDE_BIN ? [process.env.CLAUDE_BIN] : CANDIDATES;
  const runs = (b: string) => spawnSync(b, ['--version'], { encoding: 'utf8' }).status === 0;
  return (bin = tries.find(runs) ?? null);
}

export const claudeAvailable = () => claudeBin() !== null;

// An empty working directory, so no project CLAUDE.md or files reach the session.
let cwd: string | undefined;
const sessionDir = () => (cwd ??= mkdtempSync(join(tmpdir(), 'history-globe-claude-')));

/** Streams text deltas from a single-turn, tool-less Claude Code session. */
export async function* runClaude(opts: { system: string; prompt: string }): AsyncGenerator<string> {
  await sessions.acquire();
  let child: ReturnType<typeof spawn> | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    const args = [
      '-p',
      '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--tools', '',
      '--strict-mcp-config',
      '--setting-sources', '',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--system-prompt', opts.system,
    ];
    if (process.env.CLAUDE_MODEL) args.push('--model', process.env.CLAUDE_MODEL);
    if (process.env.CLAUDE_EFFORT) args.push('--effort', process.env.CLAUDE_EFFORT);

    // No shell: arguments and the prompt (on stdin) are never interpreted.
    const proc = spawn(claudeBin() ?? 'claude', args, { cwd: sessionDir(), stdio: ['pipe', 'pipe', 'pipe'] });
    child = proc;
    let stderr = '';
    proc.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    // A spawn failure or an early exit (EPIPE on stdin) must surface as an error, not crash the server.
    proc.on('error', (e) => { stderr += `\n${e.message}`; });
    proc.stdin.on('error', () => {});
    const exited = new Promise<number | null>((resolve) => {
      proc.on('close', resolve);
      proc.on('error', () => resolve(null));
    });
    timer = setTimeout(() => proc.kill('SIGTERM'), TIMEOUT_MS);
    proc.stdin.end(opts.prompt);

    let result: any = null;
    let buf = '';
    proc.stdout.setEncoding('utf8'); // decode across chunk boundaries (multi-byte characters)
    for await (const chunk of proc.stdout) {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg: any;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.type === 'stream_event' && msg.event?.type === 'content_block_delta' && msg.event.delta?.type === 'text_delta') {
          yield msg.event.delta.text as string;
        } else if (msg.type === 'result') {
          result = msg;
        }
      }
    }

    const code = await exited;
    if (result?.is_error || (code !== 0 && !result)) {
      const detail = result?.result || result?.subtype || stderr.trim().split('\n').slice(-3).join(' ') || `exit code ${code}`;
      throw new Error(`Claude Code session failed: ${detail}`);
    }
    if (result?.stop_reason === 'max_tokens') throw new Error('The entry was cut off (output limit reached).');
  } finally {
    clearTimeout(timer);
    if (child && child.exitCode === null) child.kill('SIGTERM');
    sessions.release();
  }
}
