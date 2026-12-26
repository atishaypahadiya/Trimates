import { textOf } from '../brain/brain.js';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { at, renderAt, SCREEN_TEST_MS, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from '../ui/app.js';
import type { Entry } from '../ui/blocks.js';
import { FileSessionStore, parseSession } from './sessions.js';

const homes: string[] = [];
afterEach(() => {
  unmountAll();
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

  it("keeps a run's report, and drops one that cannot be drawn or holds a control character", () => {
    const h = home();
    const store = new FileSessionStore(h);
    const plan = { id: 'fqsfd23p', scope: '~/shop', parts: [{ inspector: 'kerckhoffs' as const }], phases: ['route', 'result'] as const };
    const finding = { inspector: 'kerckhoffs' as const, rule: 'nosniff', severity: 'medium' as const, file: 'GET /', message: 'No header', proof: { state: 'proved' as const } };
    const report: Entry[] = [{ kind: 'run-plan', plan }, { kind: 'run-result', plan, parts: [{ inspector: 'kerckhoffs', findings: [finding] }] }];
    store.save({ ...SESSION, entries: [...SESSION.entries, ...report] });
    expect(store.load(SESSION.folder)!.entries).toEqual([...SESSION.entries, ...report]);
    const bad = [{ kind: 'run-plan' }, { kind: 'run-result', parts: [{ inspector: 'nobody', findings: 3 }] }, { kind: 'run-result', plan, parts: [{ inspector: 'kerckhoffs', findings: [{ ...finding, message: 'a\u001b[2Jb' }] }] }];
    expect(parseSession({ ...SESSION, entries: [...SESSION.entries, ...bad] }, SESSION.folder)!.entries).toEqual(SESSION.entries);
  });

  it('keeps a fix\'s diff, and drops one not in the shape or with a control character in it', () => {
    const h = home();
    const store = new FileSessionStore(h);
    const diff = { kind: 'diff' as const, path: 'server.js', hunks: [{ oldStart: 1, newStart: 1, lines: [{ type: ' ' as const, text: 'a' }, { type: '+' as const, text: 'b' }] }] };
    store.save({ ...SESSION, entries: [...SESSION.entries, diff] });
    expect(store.load(SESSION.folder)!.entries).toEqual([...SESSION.entries, diff]);
    const bad = [{ ...diff, hunks: 'x' }, { ...diff, path: 3 }, { ...diff, hunks: [{ oldStart: 1, newStart: 1, lines: [{ type: '*', text: 'b' }] }] }, { ...diff, hunks: [{ oldStart: 1, newStart: 1, lines: [{ type: '+', text: '\u001b[2J' }] }] }];
    expect(parseSession({ ...SESSION, entries: [...SESSION.entries, ...bad] }, SESSION.folder)!.entries).toEqual(SESSION.entries);
  });

  it('drops entries and messages that are not in the shape', () => {
    const raw = JSON.parse(JSON.stringify({ ...SESSION, entries: [...SESSION.entries, { kind: 'script', text: 'x' }, null], messages: [...SESSION.messages, { role: 'system', content: 'x' }, { role: 'user', content: 3 }] }));
    expect(parseSession(raw, SESSION.folder)).toEqual(SESSION);
  });
});

describe('saved conversations hold no keys', () => {
  // Made up when the test runs, so this file holds nothing a secret scanner takes for a key.
  const KEYS = {
    openai: `sk-proj-${'Tr1m4tesFakeOpenAI'.repeat(3)}`,
    anthropic: `sk-ant-api03-${'Tr1m4tesFakeAnthropic'.repeat(3)}`,
    xai: `xai-${'Tr1m4tesFakeXai'.repeat(4)}`,
    gemini: `AIza${'Tr1m4tesFakeGemini'.padEnd(35, '0')}`,
  };
  // A key in the environment is scrubbed even when it has no known shape.
  const ENV_KEY = 'plain-looking-value-from-the-environment';
  const ENV = [
    `OPENAI_API_KEY=${KEYS.openai}`,
    `ANTHROPIC_API_KEY="${KEYS.anthropic}"`,
    `XAI_API_KEY=${KEYS.xai}`,
    `GEMINI_API_KEY='${KEYS.gemini}'`,
    `LEGACY_TOKEN=${ENV_KEY}`,
    'DATABASE_URL=postgres://localhost/shop',
  ].join('\n');

  const everyFile = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? everyFile(join(dir, d.name)) : [readFileSync(join(dir, d.name), 'utf8')]));

  it('when a .env block is pasted into the chat and the model says a key back', async () => {
    const h = home();
    const s = services({}, { script: { replies: [[`Your Anthropic key ${KEYS.anthropic} is set; `, 'DATABASE_URL is fine.']] } });
    const store = new FileSessionStore(h, { GEMINI_API_KEY: ENV_KEY });
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={{ ...s, sessions: store }} />, 80, 30);
    await at(r, 'Ask Trimates anything', 'why does this fail? ');
    await at(r, '> why does this fail?', `\x1b[200~${ENV}\x1b[201~`);
    await at(r, '[pasted 6 lines]', '\r');
    // Saved once the turn has ended.
    await vi.waitFor(() => expect(store.load(FOLDER)).toBeDefined());

    expect((s.brains[0]!.sent[0]!.messages.at(-1)! as { content: string }).content).toContain(KEYS.openai);
    const files = everyFile(h);
    expect(files).toHaveLength(1);
    for (const secret of [...Object.values(KEYS), ENV_KEY]) for (const file of files) expect(file).not.toContain(secret);
    const saved = store.load(FOLDER)!;
    expect(saved.messages.map(textOf)).toEqual([
      'why does this fail? OPENAI_API_KEY=[key]\nANTHROPIC_API_KEY="[key]"\nXAI_API_KEY=[key]\nGEMINI_API_KEY=\'[key]\'\nLEGACY_TOKEN=[key]\nDATABASE_URL=postgres://localhost/shop',
      'Your Anthropic key [key] is set; DATABASE_URL is fine.',
    ]);
    expect(saved.entries.find((e) => e.kind === 'user')).toEqual({ kind: 'user', text: textOf(saved.messages[0]!) });
  }, SCREEN_TEST_MS);
});
