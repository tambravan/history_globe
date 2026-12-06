import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { pickWriter } from '../server/writer.ts';
import { keyStore, type Secrets } from '../server/settings.ts';

describe('pickWriter', () => {
  it('prefers the Claude Code CLI, then an API key, then Wikipedia', () => {
    expect(pickWriter({ aiOff: false, cli: true, key: true })).toBe('cli');
    expect(pickWriter({ aiOff: false, cli: false, key: true })).toBe('api');
    expect(pickWriter({ aiOff: false, cli: false, key: false })).toBe('wikipedia');
  });
  it('shows Wikipedia text when AI is switched off', () => {
    expect(pickWriter({ aiOff: true, cli: true, key: true })).toBe('wikipedia');
  });
});

describe('keyStore', () => {
  const reversed: Secrets = {
    encrypt: async (t) => Buffer.from([...t].reverse().join('')).toString('base64'),
    decrypt: async (d) => [...Buffer.from(d, 'base64').toString()].reverse().join(''),
  };

  it('saves the key encrypted and reads it back in a new session', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hg-test-'));
    await keyStore(dir, reversed).set('sk-ant-secret');
    expect(readFileSync(join(dir, 'settings.json'), 'utf8')).not.toContain('sk-ant-secret');
    const again = keyStore(dir, reversed);
    await new Promise((r) => setTimeout(r));
    expect(again.get()).toBe('sk-ant-secret');
  });

  it('removes the key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hg-test-'));
    const keys = keyStore(dir);
    await keys.set('sk-ant-secret');
    await keys.set(null);
    expect(keys.get()).toBeUndefined();
    expect(keyStore(dir).get()).toBeUndefined();
  });
});

describe('entry cache (node:sqlite)', () => {
  it('round-trips an entry', () => {
    const db = new DatabaseSync(join(mkdtempSync(join(tmpdir(), 'hg-test-')), 'cache.db'));
    db.exec('CREATE TABLE entries (key TEXT PRIMARY KEY, revid INTEGER, meta TEXT NOT NULL, blocks TEXT NOT NULL, created INTEGER NOT NULL)');
    db.prepare('INSERT OR REPLACE INTO entries VALUES (?, ?, ?, ?, ?)').run('ai:Rome', 1, '{}', '[]', 5);
    expect(db.prepare('SELECT meta, blocks, created FROM entries WHERE key = ?').get('ai:Rome')).toEqual({ meta: '{}', blocks: '[]', created: 5 });
  });
});
