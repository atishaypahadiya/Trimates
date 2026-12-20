import { EventEmitter } from 'node:events';
import stringWidth from 'string-width';
import { afterEach, describe, expect, it } from 'vitest';
import { TerminalInput } from '../term/terminal.js';
import { at, renderAt, SCREEN_TEST_MS, shows, tick, unmountAll } from '../test/render.js';
import { FOLDER, services } from '../test/services.js';
import { App } from './app.js';
import { type Entry, entryLines, stack } from './blocks.js';
import { highlighted, type Line } from './lines.js';
import { MULTI_CLICK_MS, TerminalContext } from './screen.js';
import { blockAt, extract, ordered, type Point, wordAt } from './selection.js';

afterEach(unmountAll);

const PROSE =
  'Selections copy what the model wrote rather than what the screen shows, so a paragraph that was wrapped to fit the window comes back as one line of text again.';
const CODE = ['function greet(name) {', '    if (!name) return;', "    console.log('hi ' + name);", '}'];
const REPLY = `${PROSE}\n\n\`\`\`js\n${CODE.join('\n')}\n\`\`\`\n\nOpen ~/projects/trimates/cli/src/ui.ts with --dry-run first.`;

const linesOf = (entries: Entry[], columns = 77): Line[] => stack(entries.map((e) => entryLines(e, columns)));
const all = (lines: Line[]) => ({ start: { line: 0, col: 0 }, end: { line: lines.length - 1, col: Infinity } });
const find = (lines: Line[], needle: string): Point => {
  const line = lines.findIndex((l) => l.map((s) => s.text).join('').includes(needle));
  const text = lines[line]!.map((s) => s.text).join('');
  return { line, col: stringWidth(text.slice(0, text.indexOf(needle))) };
};

describe('the text a selection copies', () => {
  it('joins prose that was only wrapped to fit, without the bullet or the hanging indent', () => {
    const lines = linesOf([{ kind: 'assistant', text: PROSE }]);
    expect(lines.length).toBeGreaterThan(1);
    expect(extract(lines, all(lines))).toBe(PROSE);
  });

  it('is the same dragged forward or backward', () => {
    const lines = linesOf([{ kind: 'assistant', text: PROSE }]);
    const a = find(lines, 'copy what');
    const b = { ...find(lines, 'comes back'), col: find(lines, 'comes back').col + 'comes back'.length - 1 };
    expect(extract(lines, ordered(a, b))).toBe(extract(lines, ordered(b, a)));
    expect(extract(lines, ordered(b, a))).toMatch(/^copy what .* comes back$/);
  });

  it('keeps a code block exactly, its indentation included, with none of its padding', () => {
    const lines = linesOf([{ kind: 'assistant', text: REPLY }]);
    const first = find(lines, 'function greet');
    const last = find(lines, '}');
    expect(extract(lines, { start: { line: first.line, col: 0 }, end: { line: last.line, col: Infinity } })).toBe(CODE.join('\n'));
  });

  it('joins a code line that was broken at the edge with nothing between its parts', () => {
    const long = `const url = '${'x'.repeat(120)}';`;
    const lines = linesOf([{ kind: 'assistant', text: `\`\`\`js\n${long}\n\`\`\`` }]);
    expect(lines.length).toBe(2);
    expect(extract(lines, all(lines))).toBe(long);
  });

  it("takes the person's own message without the prompt or the band's trailing padding", () => {
    const text = `wassup ${'word '.repeat(20).trim()}\nsecond line`;
    const lines = linesOf([{ kind: 'user', text }]);
    expect(lines.length).toBe(3);
    expect(extract(lines, all(lines))).toBe(text);
  });

  it('keeps paragraphs and the blank line between blocks', () => {
    const lines = linesOf([{ kind: 'user', text: 'question' }, { kind: 'assistant', text: 'First.\n\nSecond.' }]);
    expect(extract(lines, all(lines))).toBe('question\n\nFirst.\n\nSecond.');
  });

  it('counts wide characters as two columns', () => {
    const lines = linesOf([{ kind: 'assistant', text: '日本語 text 🎉 done ─ ✗' }]);
    const at = find(lines, 'text');
    expect(at.col).toBe(2 + 7);
    expect(extract(lines, { start: at, end: { line: at.line, col: at.col + 3 } })).toBe('text');
    expect(extract(lines, { start: { line: 0, col: 2 }, end: { line: 0, col: 3 } })).toBe('日');
    const party = find(lines, '🎉');
    expect(extract(lines, { start: party, end: { line: 0, col: Infinity } })).toBe('🎉 done ─ ✗');
  });

  it('copies what is drawn: a hidden control or direction character comes out as the escape shown', () => {
    const lines = linesOf([{ kind: 'assistant', text: 'run ls\u202e; rm -rf ~\u001b[2K now' }]);
    const copied = extract(lines, all(lines));
    expect(copied).toBe('run ls\\u{202e}; rm -rf ~\\x1b[2K now');
    expect(copied).not.toMatch(/[\u0000-\u001f\u202e]/);
  });
});

describe('a double-click', () => {
  it('takes a whole path or flag, and nothing on a space', () => {
    const lines = linesOf([{ kind: 'assistant', text: REPLY }]);
    const path = find(lines, 'trimates/cli');
    expect(extract(lines, wordAt(lines, { line: path.line, col: path.col + 3 })!)).toBe('~/projects/trimates/cli/src/ui.ts');
    const flag = find(lines, 'dry-run');
    expect(extract(lines, wordAt(lines, flag)!)).toBe('--dry-run');
    expect(wordAt(lines, { line: flag.line, col: flag.col - 3 })).toBeUndefined();
  });
});

describe('a triple-click', () => {
  it('takes the whole paragraph however it was wrapped, or the whole code block', () => {
    const lines = linesOf([{ kind: 'assistant', text: REPLY }]);
    expect(extract(lines, blockAt(lines, find(lines, 'comes back'))!)).toBe(PROSE);
    expect(extract(lines, blockAt(lines, find(lines, 'console.log'))!)).toBe(CODE.join('\n'));
  });
});

describe('the highlight', () => {
  it('swaps the colours of exactly the selected cells and keeps every width', () => {
    const line: Line = [{ text: '● ', chrome: true }, { text: '日本 ok', bold: true }];
    const out = highlighted(line, [2, 5]);
    expect(out.map((s) => s.text).join('')).toBe('● 日本 ok');
    expect(out).toEqual([
      { text: '● ', chrome: true },
      { text: '日本', bold: true, inverse: true, dim: false },
      { text: ' ok', bold: true },
    ]);
  });
});

// The app with a terminal Trimates reads mouse reports from, and a record of what it wrote back.
async function app(options: { clipboard?: (text: string) => Promise<void>; rows?: number; reply?: string } = {}) {
  const real = Object.assign(new EventEmitter(), { setRawMode() {}, resume() {}, pause() {}, ref() {}, unref() {} });
  const written: string[] = [];
  const terminal = new TerminalInput(real as unknown as NodeJS.ReadStream, (t) => written.push(t));
  const s = services({}, { script: { replies: [[options.reply ?? REPLY]] }, ...(options.clipboard ? { clipboard: options.clipboard } : {}) });
  const r = renderAt(
    <TerminalContext.Provider value={terminal}>
      <App version="0.0.1" folder={FOLDER} services={s} />
    </TerminalContext.Provider>,
    80,
    options.rows ?? 40,
  );
  await at(r, 'no agent', 'show me');
  await at(r, 'show me', '\r');
  await shows(r, 'dry-run');
  const send = async (kind: 'M' | 'm', button: number, { row, col }: { row: number; col: number }) => {
    real.emit('data', Buffer.from(`\x1b[<${button};${col + 1};${row + 1}${kind}`));
    await tick();
  };
  return {
    r,
    s,
    written,
    real,
    // Where text is on the screen now, as 0-based cells.
    at(needle: string, plus = 0) {
      const rows = r.lastFrame().split('\n');
      const row = rows.findIndex((l) => l.includes(needle));
      if (row === -1) throw new Error(`not on screen: ${needle}`);
      return { row, col: stringWidth(rows[row]!.slice(0, rows[row]!.indexOf(needle))) + plus };
    },
    press: (p: { row: number; col: number }) => send('M', 0, p),
    drag: (p: { row: number; col: number }) => send('M', 32, p),
    release: (p: { row: number; col: number }) => send('m', 0, p),
    wheel: (up: boolean, p = { row: 1, col: 1 }) => send('M', up ? 64 : 65, p),
  };
}

const osc52 = (text: string) => `\x1b]52;c;${Buffer.from(text).toString('base64')}\x07`;

describe('selecting with the mouse in the app', () => {
  it('never takes the hint in the empty box', async () => {
    const a = await app();
    a.r.stdin.write('!');
    await shows(a.r, 'run shell command in');
    const from = a.at('run shell');
    const to = a.at('command in', 'command in'.length - 1);
    await a.press(from);
    await a.drag(to);
    await a.release(to);
    expect(a.s.copied.join('')).not.toContain('run shell');
  }, SCREEN_TEST_MS);

  it('copies a drag on release to pbcopy and the terminal, says so, then puts the hint back', async () => {
    const a = await app();
    const from = a.at('Selections copy');
    const to = a.at('function greet', 'function greet'.length - 1);
    await a.press(from);
    await a.drag({ row: from.row + 1, col: 10 });
    await a.drag(to);
    await a.release(to);
    const copied = `${PROSE}\n\nfunction greet`;
    expect(a.s.copied).toEqual([copied]);
    expect(a.written).toContain(osc52(copied));
    await shows(a.r, /^ {2}Copied 3 lines/m);
    await shows(a.r, (f) => !f.includes('Copied 3 lines') && f.includes('/ for commands'));
  }, SCREEN_TEST_MS);

  it('copies the same text dragged backward', async () => {
    const a = await app();
    const from = a.at('Selections copy');
    const to = a.at('function greet', 'function greet'.length - 1);
    await a.press(to);
    await a.drag(from);
    await a.release(from);
    expect(a.s.copied).toEqual([`${PROSE}\n\nfunction greet`]);
  }, SCREEN_TEST_MS);

  it('says Copied for one line', async () => {
    const a = await app();
    const from = a.at('greet(');
    await a.press(from);
    await a.drag({ ...from, col: from.col + 4 });
    await a.release({ ...from, col: from.col + 4 });
    expect(a.s.copied).toEqual(['greet']);
    await shows(a.r, /^ {2}Copied {2}/m);
  }, SCREEN_TEST_MS);

  it('copies nothing on a single click, and nothing for a press on the input', async () => {
    const a = await app();
    const p = a.at('Selections copy', 3);
    await a.press(p);
    await a.release(p);
    const input = a.at('/ for commands');
    await a.press({ row: input.row - 2, col: 5 });
    await a.drag({ row: 2, col: 5 });
    await a.release({ row: 2, col: 5 });
    expect(a.s.copied).toEqual([]);
    expect(a.written.filter((w) => w.startsWith('\x1b]52'))).toEqual([]);
  }, SCREEN_TEST_MS);

  it('copies a word on a double-click and a code block on a triple-click', async () => {
    const a = await app();
    const p = a.at('trimates/cli', 2);
    await a.press(p);
    await a.release(p);
    await a.press(p);
    await a.release(p);
    expect(a.s.copied).toEqual(['~/projects/trimates/cli/src/ui.ts']);
    const c = a.at('console.log', 2);
    for (let i = 0; i < 3; i++) {
      await a.press(c);
      await a.release(c);
    }
    expect(a.s.copied.at(-1)).toBe(CODE.join('\n'));
  }, SCREEN_TEST_MS);

  it('drops the selection without copying when Escape is pressed mid-drag, or the window is resized', async () => {
    const a = await app();
    const from = a.at('Selections copy');
    await a.press(from);
    await a.drag({ ...from, col: from.col + 8 });
    a.r.stdin.write('\x1b');
    // Ink holds a lone Escape 20 ms in case a sequence follows; the release must not arrive inside that hold.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await a.release({ ...from, col: from.col + 8 });
    expect(a.s.copied, 'after Escape').toEqual([]);
    await a.press(from);
    await a.drag({ ...from, col: from.col + 8 });
    a.r.resize(100);
    // The selection is dropped once the new width is drawn and its effects have run; a person cannot release before that.
    await shows(a.r, (f) => f.split('\n').some((l) => l.trim() === '─'.repeat(97)));
    await a.release({ ...from, col: from.col + 8 });
    expect(a.s.copied, 'after a resize').toEqual([]);
  }, SCREEN_TEST_MS);

  it('keeps hold of text that scrolls away: the wheel and a drag at the top edge move the end, not the start', async () => {
    const long = Array.from({ length: 40 }, (_, i) => `- item ${i + 1}`).join('\n');
    const a = await app({ rows: 20, reply: `${long}\n\ndry-run` });
    const start = a.at('item 35', 'item 35'.length - 1);
    const topBefore = Number(/item (\d+)/.exec(a.r.lastFrame())![1]);
    await a.press(start);
    await a.drag({ row: 0, col: start.col });
    await a.drag({ row: 0, col: start.col });
    await a.wheel(true);
    await a.release({ row: 0, col: start.col });
    const copied = a.s.copied[0]!.split('\n');
    expect(copied.at(-1)).toBe('• item 35');
    // The end is at the column the pointer is in, on a line that was above the window when the drag
    // began: 2 + 2 lines scrolled at the edge, 3 more by the wheel.
    expect(copied[0]).toBe(String(topBefore - 7).at(-1));
    expect(copied[1]).toBe(`• item ${topBefore - 6}`);
  }, SCREEN_TEST_MS);

  it('still copies through the terminal when pbcopy fails, and says so once', async () => {
    const a = await app({ clipboard: () => Promise.reject(new Error('pbcopy: not found')) });
    for (let i = 0; i < 2; i++) {
      const p = a.at('trimates/cli', 2);
      await a.press(p);
      await a.release(p);
      await a.press(p);
      await a.release(p);
      // Past the multi-click window, so the next two clicks are a double-click of their own.
      await new Promise((resolve) => setTimeout(resolve, MULTI_CLICK_MS + 50));
    }
    expect(a.written.filter((w) => w === osc52('~/projects/trimates/cli/src/ui.ts'))).toHaveLength(2);
    const frame = await shows(a.r, 'pbcopy failed');
    expect(frame.match(/pbcopy failed/g)).toHaveLength(1);
    expect(frame).toContain('pbcopy failed (pbcopy: not found), so selections are copied through the');
  }, SCREEN_TEST_MS);
});
