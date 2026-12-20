import { afterEach, describe, expect, it } from 'vitest';
import { at, renderAt, SCREEN_TEST_MS, screen, shows, unmountAll } from '../test/render.js';
import { services } from '../test/services.js';
import { App } from './app.js';
import { entryLines } from './blocks.js';

afterEach(unmountAll);

const FOLDER = '/Users/someone/projects/trimates';
const REPLY = 'Ready when you are. Point me at a repo or pick an inspector to get started. Continuation lines align at col 4, never col 2, and never start with an extra leading space.';

// The wireframe, below the wordmark, as you drew it at 80 columns; each line ends at its last character.
const WIREFRAME = [
  '  Ollama · qwen3:4b · ~/projects/trimates',
  '',
  '  > wassup',
  '',
  '  Thought for 2s',
  '  ● Ready when you are. Point me at a repo or pick an inspector to get started.',
  '    Continuation lines align at col 4, never col 2, and never start with an',
  '    extra leading space.',
];
const COMPOSER = [
  '  ' + '─'.repeat(77),
  '  >',
  '  ' + '─'.repeat(77),
  '  ▸ ask on writes (shift+tab) · / for commands              qwen3:4b · no agent',
];

async function wassup(columns: number, rows = 24) {
  const s = services({ trustedFolders: [FOLDER], brain: { kind: 'local', server: 'ollama', url: 'http://127.0.0.1:11434', model: 'qwen3:4b' } }, { script: { replies: [[{ thinking: 'a greeting' }, REPLY]] } });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, columns, rows);
  await at(r, 'no agent', 'wassup');
  await at(r, /^ {2}> wassup *$/m, '\r');
  // The reply comes in one part, so its last word on screen means all of it is.
  const frame = await shows(r, (f) => /Thought for \d+s/.test(f) && /space\. *$/m.test(f) && /^ {2}> *$/m.test(f));
  return frame.split('\n').map((l) => l.replace(/Thought for \d+s/, 'Thought for 2s'));
}

describe('the chat screen at 80 columns', () => {
  it('matches the wireframe line for line', async () => {
    const out = await wassup(80);
    expect(out).toHaveLength(24);
    const art = out.findIndex((l) => l.includes('Ollama · qwen3:4b'));
    expect(out.slice(art, art + WIREFRAME.length).map((l) => l.trimEnd())).toEqual(WIREFRAME);
    expect(out.slice(-4).map((l) => l.replace(/ +$/, ''))).toEqual(COMPOSER);
    expect(out.slice(art + WIREFRAME.length, -4).every((l) => l.trim() === '')).toBe(true);
  }, SCREEN_TEST_MS);

  it('starts with the wordmark, its dots and the version flush with column 78', async () => {
    const out = await wassup(80);
    expect(out[0]!.slice(0, 2)).toBe('  ');
    expect(out[0]).toMatch(/● ● ● +v0\.0\.1$/);
    expect(out[0]!.indexOf('v0.0.1')).toBe(73);
  }, SCREEN_TEST_MS);

  it('keeps every line off the left two columns and the last one, at any width from 60', async () => {
    for (const columns of [60, 80, 100, 120]) {
      const out = await wassup(columns, 30);
      for (const line of out) {
        expect(line.slice(0, 2).trim(), `${columns}: ${line}`).toBe('');
        expect([...line].length, `${columns}: ${line}`).toBeLessThanOrEqual(columns - 1);
      }
      unmountAll();
    }
  }, SCREEN_TEST_MS);

  it('wraps a reply under its first letter, never with a leading space, at any width', async () => {
    for (const columns of [60, 80, 120]) {
      const out = await wassup(columns, 30);
      const start = out.findIndex((l) => l.startsWith('  ● '));
      const rest = out.slice(start + 1, out.findIndex((l, i) => i > start && l.trim() === ''));
      expect(rest.length).toBeGreaterThan(0);
      for (const line of rest) expect(line, `${columns}`).toMatch(/^ {4}\S/);
      unmountAll();
    }
  }, SCREEN_TEST_MS);
});

describe('your message', () => {
  it('sits on a faint band the full content width, with the amber prompt on it', async () => {
    const { entryLines } = await import('./blocks.js');
    const { lineText } = await import('./lines.js');
    const { AMBER, USER_BAND } = await import('./theme.js');
    const lines = entryLines({ kind: 'user', text: `wassup\n${'word '.repeat(30)}` }, 77);
    for (const line of lines) {
      expect(lineText(line)).toHaveLength(77);
      expect(line.every((s) => s.bg === USER_BAND.bg)).toBe(true);
    }
    expect(lines[0]![0]).toMatchObject({ text: '> ', color: AMBER });
    expect(lines.slice(1).every((l) => /^ {2}\S/.test(lineText(l)))).toBe(true);
  });
});

describe('the band on a 256-colour terminal', () => {
  it('falls back to a faint grey, not a lighter colour', async () => {
    const { USER_BAND } = await import('./theme.js');
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(USER_BAND.bg.slice(i, i + 2), 16));
    expect(r === g && g === b).toBe(true);
    expect(Math.round(((r! - 8) / 247) * 24) + 232).toBe(236);
  });
});

describe('the header in wide windows', () => {
  for (const columns of [105, 120]) {
    it(`keeps the three dots and the version on the wordmark's top row at ${columns} columns`, async () => {
      const lines = await opened(columns, 30);
      const top = lines[0]!;
      expect(top).toMatch(/^ {2}\S.*● ● ● +v0\.0\.1$/);
      expect(top.length).toBe(columns - 1);
      expect(lines[1]).toMatch(/^ {2}d8888888888P/);
      expect(lines.slice(0, 9).join('\n')).toMatchSnapshot();
    }, SCREEN_TEST_MS);
  }

  it('uses the small wordmark when the window is too short for the large one, so its top row still shows', async () => {
    // Fourteen rows leave nine above the input: the large wordmark's eight and the line under it.
    expect((await opened(105, 14))[1]).toMatch(/^ {2}d8888888888P/);
    for (const rows of [13, 11]) {
      const lines = await opened(105, rows);
      expect(lines[0]).toMatch(/^ {2}d8888888 .*● ● ● +v0\.0\.1$/);
      expect(lines[0]!.length).toBe(104);
    }
  }, SCREEN_TEST_MS);
});

describe('an interrupted reply', () => {
  it('says so dim, with a blank line above and below, even when the conversation reaches the input', async () => {
    expect(entryLines({ kind: 'interrupted' }, 77)).toEqual([[{ text: 'Interrupted · what should Trimates do instead?', dim: true }]]);
    const s = services({ trustedFolders: [FOLDER] }, { script: { delayMs: 400, replies: [['one ', 'two ', 'three']] } });
    // Parts far enough apart that a slow machine still presses Esc between the first and the second.
    // Twelve rows leave eight for the conversation: the header, your message, the first part and the interruption fill them.
    const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, 80, 12);
    await at(r, 'no agent', 'first');
    await at(r, /^ {2}> first *$/m, '\r');
    await at(r, /^ {2}● one/m, '\x1b');
    const { lines } = screen(await shows(r, 'Interrupted'));
    const note = lines.indexOf('  Interrupted · what should Trimates do instead?');
    expect(note).toBeGreaterThan(1);
    expect(lines.slice(note - 1, note + 3)).toEqual(['', '  Interrupted · what should Trimates do instead?', '', '  ' + '─'.repeat(77)]);
  }, SCREEN_TEST_MS);
});

async function opened(columns: number, rows: number) {
  const s = services({ trustedFolders: [FOLDER], brain: { kind: 'local', server: 'ollama', url: 'http://127.0.0.1:11434', model: 'qwen3:4b' } });
  const r = renderAt(<App version="0.0.1" folder={FOLDER} services={s} />, columns, rows);
  return (await shows(r, 'no agent')).split('\n');
}
