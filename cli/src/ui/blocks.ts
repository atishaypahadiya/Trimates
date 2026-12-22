import stringWidth from 'string-width';
import { bySeverity, countOf, countsText, type Finding, SEVERITIES } from '../inspectors/types.js';
import type { LiveRun, PartResult, Phase, ProofState, ProvedFinding, RunPlan } from '../run/types.js';
import { exactWrap, hardWrap, indentLines, type Line, pad, plain, type Seg, wrap } from './lines.js';
import { printable } from './printable.js';
import { markdown } from './markdown.js';
import { AMBER, DIFF, ERROR, type Inspector, INSPECTORS, PROSE_WIDTH, REPLY_WIDTH, SUCCESS, USER_BAND } from './theme.js';

// What a run's plan and result say. Product wording, kept here so it can change in one place.
export const RUN_HEADING = 'Report-only run on';
export const FIX_HEADING = 'Fix run on';
export const PHASE_NAMES: Record<Phase, string> = { route: 'route', plan: 'plan', read: 'read', prove: 'prove', fix: 'fix', result: 'result' };
export const PHASE_SEP = ' → ';
export const PROVED = 'proved';
export const NOT_REPRODUCIBLE = 'not reproducible';
export const COULDNT_TEST = "couldn't test";
export const PARTIAL = 'partial';
export const FIXED = 'fixed';
export const STILL_OPEN = 'still open';
export const LEFT_OUT = 'Left out';

export type DiffLine = { type: ' ' | '+' | '-'; text: string };
export type Hunk = { oldStart: number; newStart: number; lines: DiffLine[] };
export type PlanItem = { text: string; state: 'done' | 'current' | 'todo' };

export type Entry =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string; thinking?: string; thoughtMs?: number; tokens?: number }
  | { kind: 'interrupted' }
  | { kind: 'note'; text: string }
  | { kind: 'info'; rows: [string, string][] }
  | { kind: 'error'; text: string; hint: string }
  // One thing done: who did it and what, then its result in one line, with the whole of it a Ctrl+O away.
  | { kind: 'action'; by?: Inspector; what: string; result: string; detail: string[]; failed?: boolean }
  | { kind: 'diff'; path: string; hunks: Hunk[] }
  | { kind: 'plan'; items: PlanItem[] }
  // A tool Trimates ran: what and on what, then a one-line result, with its output a Ctrl+O away. An
  // inspector's run is by it, and Ctrl+O opens its findings.
  | { kind: 'tool'; verb: string; target: string; summary: string; detail: string[]; failed?: boolean; by?: Inspector; findings?: Finding[] }
  | { kind: 'worked'; ms: number; tokens?: number }
  // A command the person ran with !: until code is set it is still running. note says what !cd did.
  | { kind: 'shell'; command: string; output: string[]; code?: number | null; ms?: number; stopped?: boolean; note?: string }
  | { kind: 'run-plan'; plan: RunPlan }
  // Each part's counts in a line, with its findings and what it left out a Ctrl+O away.
  | { kind: 'run-result'; parts: PartResult[]; notes?: string[] };

// A ! command shows its last lines; Ctrl+O shows the rest.
export const SHELL_PREVIEW = 10;

// Entries Ctrl+O opens and closes.
export const collapsible = (e: Entry) =>
  ((e.kind === 'action' || e.kind === 'tool') && e.detail.length > 0) || (e.kind === 'tool' && !!e.findings?.length) || (e.kind === 'assistant' && !!e.thinking) || (e.kind === 'shell' && e.output.length > SHELL_PREVIEW) || (e.kind === 'run-result' && e.parts.some((p) => !p.couldntTest && (p.findings.length > 0 || !!p.partial)));

// What Ctrl+O opens or closes: the latest result, with the tools that ran beside it. In a turn that ran tools that
// is their output, which the screen offers, never the thought that came after them; with no tools, the thought.
export function ctrlOGroup(entries: Entry[], toolsRunning: boolean): number[] {
  const lastUser = entries.findLastIndex((e) => e.kind === 'user');
  const results = entries.flatMap((e, i) => (i > lastUser && e.kind !== 'assistant' && collapsible(e) ? [i] : []));
  const latest = toolsRunning || results.length ? (results.at(-1) ?? -1) : entries.findLastIndex(collapsible);
  if (latest === -1) return [];
  let first = latest;
  while (entries[latest]!.kind === 'tool' && entries[first - 1]?.kind === 'tool') first--;
  return Array.from({ length: latest - first + 1 }, (_, i) => first + i).filter((i) => collapsible(entries[i]!));
}

// 950 tokens, 6.2k tokens, 48k tokens.
export function formatTokens(n: number): string {
  return n < 1000 ? `${n} token${n === 1 ? '' : 's'}` : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}k tokens`;
}

export function duration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

const prose = (columns: number) => Math.min(PROSE_WIDTH, columns);

// Each entry as lines at the content width, the window less its margins. expanded opens what is collapsed, such as a model's thinking.
export function entryLines(entry: Entry, columns: number, expanded = false): Line[] {
  switch (entry.kind) {
    case 'user': {
      const band = { bg: USER_BAND.bg, color: USER_BAND.fg };
      return entry.text
        .split('\n')
        .flatMap((para) => wrap([{ text: para, ...band }], Math.max(1, columns - 2)))
        .map((line, i) => pad([{ text: i === 0 ? '> ' : '  ', color: AMBER, bg: USER_BAND.bg, chrome: true }, ...line], columns, band));
    }
    case 'assistant': {
      const thought: Line[] = entry.thoughtMs === undefined ? [] : [plain(`Thought for ${duration(entry.thoughtMs)}${entry.tokens ? ` · ↓ ${formatTokens(entry.tokens)}` : ''}`, { dim: true })];
      if (expanded && entry.thinking) thought.push(...indentLines(wrap([{ text: entry.thinking.trim(), dim: true }], prose(columns) - 2), [{ text: '  ' }]), []);
      // The reply hangs under its bullet: every line after the first starts where the text does.
      const reply = markdown(entry.text, Math.min(columns - 2, REPLY_WIDTH)).map((line, i): Line => (line.length ? [{ text: i === 0 ? '● ' : '  ', chrome: true, ...(i === 0 ? { color: AMBER } : {}) }, ...line] : line));
      return [...thought, ...reply];
    }
    case 'interrupted':
      return [plain('Interrupted · what should Trimates do instead?', { dim: true })];
    case 'note':
      return entry.text.split('\n').flatMap((para) => wrap([{ text: para, dim: true }], prose(columns)));
    case 'info': {
      const left = Math.max(...entry.rows.map(([a]) => [...a].length)) + 3;
      return entry.rows.flatMap(([a, b]) =>
        wrap([{ text: b, dim: true }], Math.max(10, prose(columns) - left)).map((l, i) => [{ text: i === 0 ? a.padEnd(left) : ' '.repeat(left) }, ...l]),
      );
    }
    case 'action':
      return actionLines(entry, columns, expanded);
    case 'tool':
      return toolLines(entry, columns, expanded);
    case 'diff':
      return diffLines(entry.path, entry.hunks, columns);
    case 'plan':
      return planLines(entry.items, columns);
    case 'worked':
      return [plain(`Worked for ${duration(entry.ms)}${entry.tokens ? ` · ↓ ${formatTokens(entry.tokens)}` : ''}`, { dim: true })];
    case 'shell':
      return shellLines(entry, columns, expanded);
    case 'run-plan':
      return runPlanLines(entry.plan, columns);
    case 'run-result':
      return [
        ...entry.parts.flatMap((part) => runPartLines(part, columns, expanded)),
        ...(entry.notes ?? []).flatMap((note) => exactWrap([{ text: '✗ ', color: ERROR }, { text: printable(note) }], prose(columns), [{ text: '  ' }])),
      ];
    case 'error':
      return [
        ...wrap([{ text: '✗ ', color: ERROR }, { text: entry.text }], prose(columns), [{ text: '  ' }]),
        ...wrap([{ text: entry.hint, dim: true }], prose(columns) - 2).map((l) => [{ text: '  ' }, ...l]),
      ];
  }
}

// An inspector's name in its colour; nothing else of the line takes it.
export function who(by: Inspector | undefined): Seg[] {
  if (!by) return [{ text: '● ' }];
  const { name, color } = INSPECTORS[by];
  return [{ text: '● ', ...(color ? { color } : {}) }, { text: name, bold: true, ...(color ? { color } : {}) }, { text: ' · ' }];
}

function actionLines(entry: Extract<Entry, { kind: 'action' }>, columns: number, expanded: boolean): Line[] {
  const width = prose(columns);
  const head = wrap([...who(entry.by), { text: entry.what }], width, [{ text: '  ' }]);
  const mark: Seg = entry.failed ? { text: '✗ ', color: ERROR } : { text: '└ ', dim: true };
  const more = entry.detail.length && !expanded ? [{ text: ' · ctrl+o to open', dim: true }] : [];
  const result = wrap([mark, { text: entry.result, dim: !entry.failed }, ...more], width - 2, [{ text: '  ' }]).map((l) => [{ text: '  ' }, ...l]);
  const detail = expanded ? entry.detail.flatMap((d) => wrap([{ text: d, dim: true }], width - 4).map((l) => [{ text: '    ' }, ...l])) : [];
  return [...head, ...result, ...detail];
}

// The tool's line, its result under it, and, opened, its output. The line shows what the tool ran on exactly,
// wrapped as the approval box wraps a command; the output is kept as it is, broken at the edge.
export function toolLines(entry: Extract<Entry, { kind: 'tool' }>, columns: number, expanded = false): Line[] {
  const width = prose(columns);
  const color = entry.by ? INSPECTORS[entry.by].color : undefined;
  const mark: Seg = entry.failed ? { text: '✗ ', color: ERROR, chrome: true } : { text: '● ', chrome: true, ...(color ? { color } : {}) };
  const what: Seg[] = entry.by ? [{ text: `${entry.verb} ` }, { text: entry.target, ...(color ? { color } : {}) }] : [{ text: `${entry.verb} ${entry.target}` }];
  const head = exactWrap([mark, ...what], width, [{ text: '  ' }]);
  const summary = wrap([{ text: entry.summary, dim: true }], width - 2, [{ text: '  ' }]).map((l) => [{ text: '  ', chrome: true }, ...l]);
  if (expanded && entry.findings?.length) return [...head, ...summary, ...findingLines(entry.findings, width)];
  const detail = expanded ? entry.detail.flatMap((d) => hardWrap([{ text: d.replace(/\t/g, '  ') || ' ', dim: true }], Math.max(1, columns - 4)).map((l) => [{ text: '    ', chrome: true }, ...l])) : [];
  return [...head, ...summary, ...detail];
}

const INDENT = 4;
const GAP = 2;
// Below this a message has too little room beside its rule, and goes under it.
const LEAST_MESSAGE = 24;

// An inspector's findings, most severe first, under a heading per severity with its count: the rule and the
// message side by side, the place dim under the message. Narrow, the message goes under the rule.
// after gives what goes under a finding's place, by its index in all.
export function findingLines(all: Finding[], width: number, after?: (index: number) => Seg[]): Line[] {
  // Laid out as drawn: a control character in a report shows as an escape, wider than itself.
  const findings = all.map((f, index) => ({ ...f, index, rule: printable(f.rule), file: printable(f.file), message: printable(f.message) }));
  const room = Math.max(1, width - INDENT);
  // The column fits the rules that fit in it; a longer one goes on a line of its own rather than push every message right.
  const most = Math.floor(room * 0.4);
  const ruleWidth = Math.max(1, ...findings.map((f) => stringWidth(f.rule)).filter((w) => w <= most));
  const side = room - ruleWidth - GAP >= LEAST_MESSAGE;
  const at = side ? ruleWidth + GAP : GAP;
  const indent: Seg = { text: ' '.repeat(INDENT), chrome: true };
  const under: Seg = { text: ' '.repeat(INDENT + at), chrome: true };
  const out: Line[] = [];
  for (const severity of SEVERITIES) {
    const these = findings.filter((f) => f.severity === severity);
    if (!these.length) continue;
    out.push([indent, { text: `${severity[0]!.toUpperCase()}${severity.slice(1)} · ${these.length}`, bold: true }]);
    for (const f of these) {
      const where = f.line ? `${f.file}:${f.line}` : f.file;
      const message = wrap([{ text: f.message }], Math.max(1, room - at));
      const place = hardWrap([{ text: where, dim: true }], Math.max(1, room - at));
      if (side && stringWidth(f.rule) <= ruleWidth) {
        out.push(...message.map((l, i) => [indent, { text: i === 0 ? f.rule.padEnd(ruleWidth + GAP) : ' '.repeat(at) }, ...l]));
      } else {
        out.push(...hardWrap([{ text: f.rule }], room).map((l) => [indent, ...l]));
        out.push(...message.map((l) => [under, ...l]));
      }
      out.push(...place.map((l) => [under, ...l]));
      const more = after?.(f.index);
      if (more?.length) out.push(...wrap(more, Math.max(1, room - at)).map((l) => [under, ...l]));
    }
  }
  return out;
}

const cap = (text: string) => `${text[0]!.toUpperCase()}${text.slice(1)}`;

// The run, on what, then each inspector's branch, or what it reads, under its name, shown exactly, then the
// phases in order, then what the run cannot see.
export function runPlanLines(plan: RunPlan, columns: number): Line[] {
  const width = prose(columns);
  const head = exactWrap([{ text: '● ', chrome: true }, { text: `${plan.fix ? FIX_HEADING : RUN_HEADING} ${printable(plan.scope)}` }], width, [{ text: '  ' }]);
  const names = plan.parts.map((p) => INSPECTORS[p.inspector].name);
  const column = 2 + Math.max(0, ...names.map((n) => n.length)) + 2;
  const parts = plan.parts.flatMap((p, i) => {
    const { name, color } = INSPECTORS[p.inspector];
    return exactWrap([{ text: printable(p.branch ?? p.reads ?? '') }], Math.max(1, width - column)).map((l, j): Line =>
      j === 0 ? [{ text: '  ', chrome: true }, { text: name, bold: true, ...(color ? { color } : {}) }, { text: ' '.repeat(column - 2 - names[i]!.length), chrome: true }, ...l] : [{ text: ' '.repeat(column), chrome: true }, ...l],
    );
  });
  const phases = wrap([{ text: plan.phases.map((p) => PHASE_NAMES[p]).join(PHASE_SEP), dim: true }], width - 2, [{ text: '  ' }]).map((l) => [{ text: '  ', chrome: true }, ...l]);
  const leftOut = plan.leftOut ? wrap([{ text: `${LEFT_OUT}: ${printable(plan.leftOut)}`, dim: true }], width - 2).map((l): Line => [{ text: '  ', chrome: true }, ...l]) : [];
  return [...head, ...parts, ...phases, ...leftOut];
}

// A run while it goes: the plan under the spinner, with the phase it is in standing out, then each part that
// is done, as the result will show it.
export function runningRunLines(frame: string, run: LiveRun, columns: number): Line[][] {
  const [head, ...rest] = runPlanLines(run.plan, columns);
  const phases = run.plan.phases.flatMap((p, i): Seg[] => [...(i ? [{ text: PHASE_SEP, dim: true }] : []), { text: PHASE_NAMES[p], ...(p === run.phase ? { bold: true } : { dim: true }) }]);
  const at = rest.findIndex((l) => l.some((s) => s.text === run.plan.phases.map((p) => PHASE_NAMES[p]).join(PHASE_SEP)));
  const plan = [[{ text: `${frame} `, chrome: true }, ...head!.slice(1)], ...rest.map((l, i) => (i === at ? [{ text: '  ', chrome: true }, ...phases] : l))];
  const done = run.parts.flatMap((p) => (p.state === 'done' ? runPartLines(p.result, columns) : []));
  return done.length ? [plan, done] : [plan];
}

const proofWord = (proof: ProofState) => (proof.state === 'proved' ? PROVED : proof.state === 'not-reproducible' ? NOT_REPRODUCIBLE : COULDNT_TEST);

// An inspector's part of a run: its counts, and how many of its findings each proof state holds, in one line.
// Opened, what it left out, the reason none of it could be tested when that is one reason, then its findings by
// severity, each with its proof state. A part that could not test at all lists nothing as judged.
export function runPartLines(part: PartResult, columns: number, expanded = false): Line[] {
  const width = prose(columns);
  const { name, color } = INSPECTORS[part.inspector];
  const tint = color ? { color } : {};
  const indent: Line = [{ text: '  ' }];
  if (part.couldntTest) return wrap([{ text: '✗ ', color: ERROR, chrome: true }, { text: name, bold: true, ...tint }, { text: ` · ${COULDNT_TEST}: ${printable(part.couldntTest)}` }], width, indent);
  const findings = bySeverity(part.findings) as ProvedFinding[];
  const tally = [PROVED, NOT_REPRODUCIBLE, COULDNT_TEST].flatMap((word) => {
    const n = findings.filter((f) => proofWord(f.proof) === word).length;
    return n ? [`${n} ${word}`] : [];
  });
  const fixes = [FIXED, STILL_OPEN].flatMap((word) => {
    const n = findings.filter((f) => f.fix && (f.fix.state === 'fixed') === (word === FIXED)).length;
    return n ? [`${n} ${word}`] : [];
  });
  const counts = [countsText(countOf(findings)), ...(tally.length ? [tally.join(', ')] : []), ...(fixes.length ? [fixes.join(', ')] : []), ...(part.partial ? [PARTIAL] : [])].join(' · ');
  const head = wrap([{ text: '● ', chrome: true, ...tint }, { text: name, bold: true, ...tint }, { text: ` · ${counts}` }], width, indent);
  if (!expanded) return head;
  // Flush under its own start: a hanging indent would line up with the severity headings below it.
  const note = (text: string) => wrap([{ text, dim: true }], width - 2).map((l): Line => [{ text: '  ', chrome: true }, ...l]);
  const reasons = new Set(findings.map((f) => (f.proof.state === 'couldnt-test' ? f.proof.reason : undefined)));
  // One reason for many findings is said once, above them, rather than under each.
  const shared = findings.length > 1 && reasons.size === 1 ? [...reasons][0] : undefined;
  const fixLine = (i: number): Seg[] => {
    const fix = findings[i]!.fix;
    if (!fix) return [];
    if (fix.state === 'fixed') return [{ text: ` · ${FIXED}`, color: SUCCESS }];
    return [{ text: ` · ${STILL_OPEN} after ${fix.attempts} ${fix.attempts === 1 ? 'attempt' : 'attempts'}: ${printable(fix.reason)}`, dim: true }];
  };
  const proof = (i: number): Seg[] => {
    const p = findings[i]!.proof;
    if (p.state === 'proved') return [{ text: cap(PROVED) }, ...fixLine(i)];
    if (p.state === 'not-reproducible' || shared !== undefined) return [{ text: cap(proofWord(p)), dim: true }];
    return [{ text: `${cap(COULDNT_TEST)}: ${printable(p.reason)}`, dim: true }];
  };
  return [
    ...head,
    ...(part.partial ? note(`${LEFT_OUT}: ${printable(part.partial)}`) : []),
    ...(shared !== undefined ? note(`${cap(COULDNT_TEST)}: ${printable(shared)}`) : []),
    ...findingLines(findings, width, proof),
  ];
}

// The command in the band the person's messages have, marked !, then its output as the shell gave it.
export function shellLines(entry: Extract<Entry, { kind: 'shell' }>, columns: number, expanded = false): Line[] {
  const band = { bg: USER_BAND.bg, color: USER_BAND.fg };
  const head = entry.command
    .split('\n')
    .flatMap((para) => wrap([{ text: para, ...band }], Math.max(1, columns - 2)))
    .map((line, i) => pad([{ text: i === 0 ? '! ' : '  ', color: AMBER, bg: USER_BAND.bg, chrome: true }, ...line], columns, band));
  const shown = expanded || entry.output.length <= SHELL_PREVIEW ? entry.output : entry.output.slice(-SHELL_PREVIEW);
  const hidden = entry.output.length - shown.length;
  const indent: Seg = { text: '  ', chrome: true };
  const out: Line[] = hidden ? [[indent, { text: `… ${hidden} earlier lines · ctrl+o to show them`, dim: true }]] : [];
  for (const line of shown) out.push(...hardWrap([{ text: line.replace(/\t/g, '  ') || ' ' }], Math.max(1, columns - 2)).map((l) => [indent, ...l]));
  if (entry.note) out.push([indent, { text: entry.note, dim: true }]);
  if (entry.code !== undefined && (entry.stopped || entry.code !== 0)) {
    const ms = entry.ms ?? 0;
    out.push([indent, { text: '✗ ', color: ERROR }, { text: entry.stopped ? `stopped after ${duration(ms)}` : `exit ${entry.code ?? '?'} · ${duration(ms)}`, dim: true }]);
  }
  return [...head, ...out];
}

// A tool's label says what it did, as its finished line does; while it runs, its line says what it is doing.
const DOING: Record<string, string> = { Asked: 'Asking', Called: 'Calling', Fetched: 'Fetching', Found: 'Finding', Listed: 'Listing', Merged: 'Merging', Moved: 'Moving', Opened: 'Opening', Ran: 'Running', Read: 'Reading', Searched: 'Searching', Started: 'Starting', Stopped: 'Stopping', Waited: 'Waiting' };
export function doing(verb: string): string {
  const [first = '', ...rest] = verb.split(' ');
  return [DOING[first] ?? first, ...rest].join(' ');
}

// The line of a tool still running, with the spinner's frame.
export function runningToolLine(frame: string, verb: string, target: string, columns: number): Line[] {
  return exactWrap([{ text: `${frame} `, chrome: true }, { text: `${doing(verb)} ${target}`, dim: true }], prose(columns), [{ text: '  ' }]);
}

const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The path, then each changed line with its number: removals on red, additions on green, then a count.
export function diffLines(path: string, hunks: Hunk[], columns: number): Line[] {
  const width = Math.min(columns, PROSE_WIDTH + 4);
  const top = Math.max(...hunks.map((h) => Math.max(h.oldStart, h.newStart) + h.lines.length), 1);
  const gutter = String(top).length;
  let added = 0;
  let removed = 0;
  const body = hunks.flatMap((h, hi) => {
    let oldN = h.oldStart;
    let newN = h.newStart;
    const rows = h.lines.flatMap((l): Line[] => {
      const n = l.type === '-' ? oldN++ : l.type === '+' ? newN++ : (oldN++, newN++);
      if (l.type === '+') added++;
      if (l.type === '-') removed++;
      const bg = l.type === '+' ? DIFF.addBg : l.type === '-' ? DIFF.removeBg : undefined;
      const style = bg ? { bg, color: DIFF.fg } : {};
      const sign: Seg = { text: `${l.type} `, ...(bg ? { bg, color: l.type === '+' ? SUCCESS : ERROR } : { dim: true }) };
      const num: Seg = { text: `${String(n).padStart(gutter)} `, dim: true };
      const text = l.text.replace(/\t/g, '  ');
      const room = width - gutter - 3;
      const chunks = text.length ? (text.match(new RegExp(`.{1,${Math.max(1, room)}}`, 'gu')) ?? ['']) : [''];
      return chunks.map((chunk, i) => {
        const line: Line = [i === 0 ? num : { text: ' '.repeat(gutter + 1) }, i === 0 ? sign : { text: '  ', ...style }, { text: chunk, ...(bg ? style : {}) }];
        return bg ? pad(line, width, style) : line;
      });
    });
    return hi === 0 ? rows : [[{ text: ' '.repeat(gutter) + ' ⋮', dim: true }], ...rows];
  });
  const counts = [added ? s(added, 'addition', 'additions') : '', removed ? s(removed, 'removal', 'removals') : ''].filter(Boolean).join(', ') || 'No changes';
  return [[{ text: path, bold: true }], ...body, plain(counts, { dim: true })];
}

// A run's plan: done items struck through and dim, the current one in bold, the rest plain.
export function planLines(items: PlanItem[], columns: number): Line[] {
  const width = prose(columns);
  return items.flatMap((item) => {
    const style = item.state === 'done' ? { dim: true, strike: true } : item.state === 'current' ? { bold: true } : {};
    const mark: Seg = item.state === 'done' ? { text: '✓ ', dim: true } : item.state === 'current' ? { text: '▸ ', bold: true } : { text: '○ ' };
    return wrap([mark, { text: item.text, ...style }], width, [{ text: '  ' }]);
  });
}

// Blocks with one blank line between them.
export function stack(blocks: Line[][]): Line[] {
  return blocks.filter((b) => b.length).flatMap((b, i) => (i === 0 ? b : [[], ...b]));
}
