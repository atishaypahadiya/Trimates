import { describe, expect, it } from 'vitest';
import { FIX_PHASES, type PartResult, PHASES, type ProvedFinding, type RunPlan } from '../run/types.js';
import { collapsible, ctrlOGroup, type Entry, entryLines, runningRunLines } from './blocks.js';
import { type Line, lineText } from './lines.js';
import { contentWidth, INSPECTORS, PROSE_WIDTH } from './theme.js';

const text = (lines: Line[]) => lines.map((l) => lineText(l).trimEnd());
// The text wrapped lines stand for: each continuation without its indent, joined as its break says.
const unwrapped = (lines: Line[], indent: number) =>
  lines.map((l, i) => (i === 0 ? lineText(l) : (lines[i - 1]!.at(-1)?.soft === 'space' ? ' ' : '') + lineText(l).slice(indent))).join('');
// Every word in order, wherever the lines broke: a wrapped reason sits under the message's column.
const flat = (lines: Line[]) => text(lines).map((l) => l.trim()).join(' ');
const COLUMNS = [60, 80, 120];
// The lines of each part: a part starts at the left edge, everything under it is indented.
const byPart = (lines: Line[]) => lines.reduce<Line[][]>((parts, l) => (/^\S/.test(lineText(l)) ? [...parts, [l]] : (parts.at(-1)!.push(l), parts)), []);

const plan = (over: Partial<RunPlan> = {}): Entry => ({
  kind: 'run-plan',
  plan: {
    id: 'k3fqa2mz',
    scope: 'src/checkout and src/cart',
    parts: [
      { inspector: 'kerckhoffs', branch: 'trimates/kerckhoffs/k3fqa2mz' },
      { inspector: 'itten', branch: 'trimates/itten/k3fqa2mz' },
      { inspector: 'erlang', branch: 'trimates/erlang/k3fqa2mz' },
    ],
    phases: PHASES,
    ...over,
  },
});

const finding = (f: Partial<ProvedFinding> & Pick<ProvedFinding, 'proof'>): ProvedFinding => ({
  inspector: 'kerckhoffs',
  rule: 'sql-injection',
  severity: 'high',
  file: 'src/auth.ts',
  line: 14,
  message: 'SQL injection in the email field',
  ...f,
});

const result = (parts: PartResult[]): Entry => ({ kind: 'run-result', parts });

describe("a run's plan", () => {
  for (const columns of COLUMNS) {
    const width = contentWidth(columns);

    it(`heads the run with its scope, then each inspector's part on its own line with its branch, then the phases, at ${columns} columns`, () => {
      const lines = entryLines(plan(), width);
      const shown = text(lines);
      expect(shown[0]).toMatch(/^● .*src\/checkout and src\/cart$/);
      expect(shown.slice(1, 4)).toEqual(['  Kerckhoffs  trimates/kerckhoffs/k3fqa2mz', '  Itten       trimates/itten/k3fqa2mz', '  Erlang      trimates/erlang/k3fqa2mz']);
      expect(shown[4]).toBe(`  ${PHASES.join(' → ')}`);
      expect(shown).toHaveLength(5);
      const name = lines[1]!.find((s) => s.text === 'Kerckhoffs')!;
      expect(name.color).toBe(INSPECTORS.kerckhoffs.color);
      expect(name.bold).toBe(true);
    });

    it(`shows every branch exactly, wrapping a long one under its own column, at ${columns} columns`, () => {
      const long = 'trimates/kerckhoffs/k3fqa2mz-checkout--and--the-cart_and_the_login_flow_too';
      const lines = entryLines(plan({ parts: [{ inspector: 'kerckhoffs', branch: long }, { inspector: 'erlang', branch: 'trimates/erlang/k3fqa2mz' }] }), width);
      const part = lines.slice(1, -2);
      for (const line of lines) expect([...lineText(line)].length).toBeLessThanOrEqual(width);
      const column = '  Kerckhoffs  '.length;
      expect(lineText(part[0]!).slice(0, column)).toBe('  Kerckhoffs  ');
      for (const line of part.slice(1)) expect(lineText(line).slice(0, column)).toBe(' '.repeat(column));
      expect(part.map((l) => lineText(l).slice(column)).join('')).toBe(long);
      if (Math.min(width, PROSE_WIDTH) - column < long.length) expect(part.length).toBeGreaterThan(1);
      else expect(part).toHaveLength(1);
      expect(text(lines).at(-2)).toBe('  Erlang      trimates/erlang/k3fqa2mz');
    });

    it(`wraps a long scope under its indent, at ${columns} columns`, () => {
      const scope = 'src/checkout, src/cart, the login flow, the admin routes and every page the storefront serves to a shopper who is signed in';
      const lines = entryLines(plan({ scope }), width);
      const head = lines.slice(0, lines.length - 4);
      expect(head.length).toBeGreaterThan(1);
      for (const line of head) expect([...lineText(line)].length).toBeLessThanOrEqual(width);
      for (const line of head.slice(1)) expect(lineText(line)).toMatch(/^ {2}\S/);
      expect(unwrapped(head, 2)).toMatch(new RegExp(`^● .*${scope}$`));
    });
  }

  it('is never something Ctrl+O opens', () => {
    expect(collapsible(plan())).toBe(false);
  });

  it('shows a control character in its scope as its escape, never as itself', () => {
    const text = entryLines(plan({ scope: 'src\x1b[2Jcart' }), 80).map(lineText).join('\n');
    expect(text).not.toContain('\x1b');
    expect(text).toContain('src\\x1b[2Jcart');
  });
});

describe("a run's result", () => {
  const unproved: PartResult = {
    inspector: 'kerckhoffs',
    findings: [
      finding({ proof: { state: 'couldnt-test', reason: 'the login needs a second factor' } }),
      finding({ rule: 'session-in-url', severity: 'medium', file: 'src/session.ts', line: 8, message: 'The session id rides in the URL', proof: { state: 'not-reproducible' } }),
      finding({ rule: 'no-rate-limit', severity: 'low', file: 'src/auth.ts', line: 31, message: 'No limit on login attempts', proof: { state: 'couldnt-test', reason: 'the copy of the app has no mail server' } }),
    ],
  };

  for (const columns of COLUMNS) {
    const width = contentWidth(columns);

    it(`never reads as proved when no finding is, opened or not, at ${columns} columns`, () => {
      for (const expanded of [false, true]) {
        const shown = text(entryLines(result([unproved]), width, expanded)).join('\n');
        expect(shown).not.toMatch(/proved/i);
        expect(shown).not.toContain('✓');
      }
    });

    it(`says proved once for each proved finding and nowhere else, at ${columns} columns`, () => {
      const part: PartResult = { ...unproved, findings: [...unproved.findings, finding({ rule: 'weak-hash', severity: 'critical', message: 'Passwords are hashed with MD5', proof: { state: 'proved' } })] };
      const shown = text(entryLines(result([part]), width, true));
      expect(shown.filter((l) => /^ +Proved$/.test(l))).toHaveLength(1);
      expect(shown.join('\n').match(/proved/gi)).toHaveLength(2);
      expect(unwrapped(byPart(entryLines(result([part]), width))[0]!, 2)).toMatch(/ · 1 proved, /);
    });

    it(`gives each finding that could not be tested its own reason, at ${columns} columns`, () => {
      const lines = entryLines(result([unproved]), width, true);
      const shown = flat(lines);
      expect(shown).toContain("Couldn't test: the login needs a second factor");
      expect(shown).toContain("Couldn't test: the copy of the app has no mail server");
      expect(text(lines).filter((l) => /^ +Not reproducible$/.test(l))).toHaveLength(1);
      for (const line of lines) expect([...lineText(line)].length).toBeLessThanOrEqual(width);
    });

    it(`gives a reason all of a part's findings share once, and still marks each finding, at ${columns} columns`, () => {
      const reason = 'no copy of the app could start, so nothing was tried against it';
      const findings = Array.from({ length: 40 }, (_, i) => finding({ rule: `rule-${i}`, severity: i % 2 ? 'low' : 'high', proof: { state: 'couldnt-test', reason } }));
      const lines = entryLines(result([{ inspector: 'kerckhoffs', findings }]), width, true);
      const shown = text(lines);
      expect(flat(lines).split(reason)).toHaveLength(2);
      expect(shown.slice(1, 3).join(' ')).toMatch(/^ {2}Couldn't test: /);
      expect(shown.filter((l) => /^ +Couldn't test$/.test(l))).toHaveLength(40);
    });

    it(`says a part that could not test, with its reason, and lists none of its findings as judged, at ${columns} columns`, () => {
      const part: PartResult = { inspector: 'itten', findings: [finding({ inspector: 'itten', rule: 'contrast', message: 'Grey on grey', proof: { state: 'proved' } })], couldntTest: 'the dev server at localhost:3000 never answered' };
      for (const expanded of [false, true]) {
        const lines = entryLines(result([part]), width, expanded);
        const shown = unwrapped(lines, 2);
        expect(shown).toBe("✗ Itten · couldn't test: the dev server at localhost:3000 never answered");
        expect(lines[0]![0]!.text).toBe('✗ ');
      }
      expect(collapsible(result([part]))).toBe(false);
    });

    it(`says what a partial part left out, at ${columns} columns`, () => {
      const part: PartResult = { inspector: 'erlang', findings: [], partial: 'the admin routes, which need a signed-in user' };
      expect(text(entryLines(result([part]), width))).toEqual(['● Erlang · no findings · partial']);
      const opened = entryLines(result([part]), width, true);
      expect(text(opened)[0]).toBe('● Erlang · no findings · partial');
      expect(text(opened)[1]).toMatch(/^ {2}Left out: the admin routes/);
      expect(unwrapped(opened.slice(1), 2)).toBe('  Left out: the admin routes, which need a signed-in user');
    });

    it(`shows each part's counts in one line collapsed, and its findings most severe first opened, at ${columns} columns`, () => {
      const parts: PartResult[] = [unproved, { inspector: 'erlang', findings: [finding({ inspector: 'erlang', rule: 'slow-orders', severity: 'medium', message: 'p95 410 ms at 400 users', proof: { state: 'proved' } })] }];
      const collapsed = entryLines(result(parts), width);
      expect(byPart(collapsed).map((p) => unwrapped(p, 2))).toEqual(["● Kerckhoffs · 1 high, 1 medium, 1 low · 1 not reproducible, 2 couldn't test", '● Erlang · 1 medium · 1 proved']);
      for (const line of collapsed) expect([...lineText(line)].length).toBeLessThanOrEqual(width);
      const opened = text(entryLines(result(parts), width, true));
      const order = ['High · 1', 'sql-injection', 'Medium · 1', 'session-in-url', 'Low · 1', 'no-rate-limit', '● Erlang', 'Medium · 1', 'slow-orders'];
      let from = 0;
      for (const mark of order) {
        const i = opened.findIndex((l, j) => j >= from && l.includes(mark));
        expect(i, mark).toBeGreaterThanOrEqual(from);
        from = i + 1;
      }
    });
  }

  it("lists findings most severe first whatever order they came in, under the part's own line", () => {
    const part: PartResult = { inspector: 'kerckhoffs', findings: [...unproved.findings].reverse() };
    const opened = text(entryLines(result([part]), 77, true));
    expect(opened[0]).toMatch(/^● Kerckhoffs · /);
    expect(opened.findIndex((l) => l.includes('High · 1'))).toBeLessThan(opened.findIndex((l) => l.includes('Low · 1')));
  });

  it('is something Ctrl+O opens when a part has findings or left something out, and the latest such result is what it opens', () => {
    expect(collapsible(result([unproved]))).toBe(true);
    expect(collapsible(result([{ inspector: 'erlang', findings: [], partial: 'the admin routes' }]))).toBe(true);
    expect(collapsible(result([{ inspector: 'erlang', findings: [] }]))).toBe(false);
    const entries: Entry[] = [{ kind: 'user', text: 'run' }, plan(), result([unproved])];
    expect(ctrlOGroup(entries, false)).toEqual([2]);
  });
});

describe("a report-only run's plan", () => {
  for (const columns of COLUMNS) {
    const width = contentWidth(columns);
    it(`names what each part reads under it, and ends with what the run leaves out, at ${columns} columns`, () => {
      const leftOut = 'uncommitted changes, since the code is read at 1a2b3c4';
      const lines = entryLines(plan({ scope: '~/shop', parts: [{ inspector: 'kerckhoffs', reads: 'the code at 1a2b3c4' }, { inspector: 'itten', reads: 'the page at http://localhost:5173/' }, { inspector: 'erlang' }], leftOut }), width);
      const shown = text(lines);
      expect(shown[0]).toBe(`● Report-only run on ~/shop`);
      expect(shown.slice(1, 4)).toEqual(['  Kerckhoffs  the code at 1a2b3c4', '  Itten       the page at http://localhost:5173/', '  Erlang']);
      expect(shown[4]).toBe(`  ${PHASES.join(' → ')}`);
      expect(unwrapped(lines.slice(5), 2)).toBe(`  Left out: ${leftOut}`);
      for (const l of lines.slice(5)) expect(l.every((s) => s.dim || s.chrome)).toBe(true);
      for (const line of lines) expect([...lineText(line)].length).toBeLessThanOrEqual(width);
    });
  }

  it('shows a control character in what a part reads escaped, not as itself', () => {
    const shown = text(entryLines(plan({ parts: [{ inspector: 'itten', reads: 'the page at http://localhost:5173/\x1b[2J' }] }), 120));
    expect(shown[1]).not.toContain('\x1b');
  });
});

describe("what went wrong around a run's parts", () => {
  it('shows each note under the parts, wrapped to the width, escaped', () => {
    const note = "Trimates could not remove the run's checkout at ~/Library/Caches/Trimates/runs/trimates-run-k3fqa2mz-AbC123/shop: Permission denied\x1b[2J.";
    for (const columns of [60, 80, 120]) {
      const width = contentWidth(columns);
      const entry: Entry = { kind: 'run-result', parts: [{ inspector: 'kerckhoffs', findings: [], couldntTest: 'stopped' }], notes: [note] };
      const lines = entryLines(entry, width).map(lineText);
      for (const l of lines) expect(l.length, l).toBeLessThanOrEqual(width);
      const text = lines.join(' ').replace(/\s+/g, ' ');
      expect(text).toContain('✗ Trimates could not remove the run');
      expect(text).toContain('Permission denied');
      expect(text).not.toContain('\x1b');
    }
  });
});

describe('a run as it goes', () => {
  const p = (plan() as Extract<Entry, { kind: 'run-plan' }>).plan;
  const done: PartResult = { inspector: 'kerckhoffs', findings: [finding({ proof: { state: 'couldnt-test', reason: 'no running copy' } })] };
  for (const columns of COLUMNS)
    it(`is the plan under the spinner, with the phase it is in standing out, then each part done as the result shows it, at ${columns} columns`, () => {
      const [planBlock, parts] = runningRunLines('⠙', { plan: p, phase: 'read', parts: [{ inspector: 'kerckhoffs', state: 'done', result: done }, { inspector: 'itten', state: 'reading' }, { inspector: 'erlang', state: 'waiting' }] }, columns);
      const finished = entryLines(plan(), columns);
      expect(text(planBlock!)).toEqual(['⠙' + text(finished)[0]!.slice(1), ...text(finished).slice(1)]);
      const phases = planBlock!.find((l) => lineText(l).includes('route →'))!;
      expect(phases.filter((s) => s.bold).map((s) => s.text)).toEqual(['read']);
      expect(phases.filter((s) => /\w/.test(s.text) && !s.bold).every((s) => s.dim)).toBe(true);
      expect(text(parts!)).toEqual(text(entryLines({ kind: 'run-result', parts: [done] }, columns)));
    });

  it('shows no parts until one is done', () => {
    expect(runningRunLines('⠙', { plan: (plan() as Extract<Entry, { kind: 'run-plan' }>).plan, phase: 'plan', parts: [{ inspector: 'kerckhoffs', state: 'waiting' }] }, 80)).toHaveLength(1);
  });
});

describe('a fix run', () => {
  for (const columns of COLUMNS) {
    const width = contentWidth(columns);

    it(`heads the plan as a fix run with the fix phase, at ${columns} columns`, () => {
      const shown = text(entryLines(plan({ fix: true, phases: FIX_PHASES, parts: [{ inspector: 'kerckhoffs', branch: 'trimates/kerckhoffs/k3fqa2mz' }] }), width));
      expect(shown[0]).toMatch(/^● Fix run on src\/checkout and src\/cart$/);
      expect(shown.at(-1)).toBe('  route → plan → read → prove → fix → result');
    });

    it(`counts what was fixed and what is still open, and says under each proved finding which it is and why, at ${columns} columns`, () => {
      const part: PartResult = {
        inspector: 'kerckhoffs',
        findings: [
          finding({ rule: 'csp-missing', proof: { state: 'proved' }, fix: { state: 'fixed' } }),
          finding({ rule: 'cors-origin', proof: { state: 'proved' }, fix: { state: 'open', attempts: 3, reason: 'the live probe still sees it on GET /' } }),
          finding({ rule: 'rls-disabled', proof: { state: 'couldnt-test', reason: 'Kerckhoffs has no live probe for rls-disabled' } }),
        ],
      };
      expect(flat(entryLines(result([part]), width, false))).toContain('2 proved, 1 couldn\'t test · 1 fixed, 1 still open');
      const open = flat(entryLines(result([part]), width, true));
      expect(open).toContain('Proved · fixed');
      expect(open).toContain('Proved · still open after 3 attempts: the live probe still sees it on GET /');
      expect(open).not.toMatch(/rls-disabled.*fixed/);
    });
  }
});
