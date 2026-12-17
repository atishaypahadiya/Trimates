import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileSessionStore, parseSession } from './sessions.js';

const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
});
const home = () => {
  const h = mkdtempSync(join(tmpdir(), 'trimates-sessions-'));
  homes.push(h);
  return h;
};

const SESSION = {
  folder: '/Users/someone/projects/shop',
  savedAt: '2026-12-17T10:00:00.000Z',
  entries: [{ kind: 'user' as const, text: 'hi' }, { kind: 'assistant' as const, text: 'hello' }],
  messages: [{ role: 'user' as const, content: 'hi' }, { role: 'assistant' as const, content: 'hello' }],
};

describe('saved conversations', () => {
  it('keeps one per folder, readable only by the user, named without the folder path', () => {
    const h = home();
    const store = new FileSessionStore(h);
    store.save(SESSION);
    expect(store.load(SESSION.folder)).toEqual(SESSION);
    expect(store.load('/Users/someone/projects/other')).toBeUndefined();
    const [file] = readdirSync(join(h, 'sessions'));
    expect(file).toMatch(/^[0-9a-f]{32}\.json$/);
    expect(statSync(join(h, 'sessions', file!)).mode & 0o777).toBe(0o600);
    expect(statSync(join(h, 'sessions')).mode & 0o777).toBe(0o700);
  });

  it('reads a damaged or foreign file as no conversation', () => {
    const h = home();
    const store = new FileSessionStore(h);
    store.save(SESSION);
    const [file] = readdirSync(join(h, 'sessions'));
    writeFileSync(join(h, 'sessions', file!), '{"folder": "/Users/someone/projects/shop", "entries": [');
    expect(store.load(SESSION.folder)).toBeUndefined();
    expect(parseSession({ ...SESSION, folder: '/elsewhere' }, SESSION.folder)).toBeUndefined();
    expect(parseSession({ ...SESSION, messages: [] }, SESSION.folder)).toBeUndefined();
  });

  it('drops entries and messages that are not in the shape', () => {
    const raw = JSON.parse(JSON.stringify({ ...SESSION, entries: [...SESSION.entries, { kind: 'script', text: 'x' }, null], messages: [...SESSION.messages, { role: 'system', content: 'x' }, { role: 'user', content: 3 }] }));
    expect(parseSession(raw, SESSION.folder)).toEqual(SESSION);
  });
});
