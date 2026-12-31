import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Brain } from '../brain/brain.js';
import type { Finding } from '../inspectors/types.js';
import { countable } from '../run/count.js';
import type { Plan, PlanResult } from '../run/plan.js';
import type { Proving } from '../tools/on-copy.js';
import { INSPECTORS } from '../ui/theme.js';
import { countsText } from '../inspectors/types.js';
import { type Entry, levelOf, reportedAt } from './board.js';
import { type CaseInput, type CaseReport, runCase } from './case.js';
import { HARNESSES } from './harness.js';
import { groupLooks, lookAll, type LooksInput, type LooksReport, looksText, type Note } from './looks.js';
import { judged, seenNotes } from './looks-proof.js';
import { type Left, writePlans, type Written } from './plans.js';
import type { CopyRun, Prove } from './prove.js';
import { copyGaps, gaps, startedText } from './report.js';
import { isAdvice } from './stories.js';
import { tryAll } from './try-plans.js';

export const PLAN_LIMITS = { tokens: 300_000, ms: 10 * 60_000 };
const CHECKS_SHOWN = 15;

export type Sent = { results: PlanResult[]; started: boolean; ask?: string };
export type Copies = {
  prove: Prove;
  // Whom the person said yes to this time, and what stops it: a second go may have another model and has another stop.
  brain: Brain;
  name: string;
  signal: AbortSignal;
  said?: (step: string) => void;
  // The snapshot these copies are of: the one the looks read is gone by the time a person has answered.
  at: string;
  provings: Proving[];
  // The folder that is checked, from the top of the repository.
  rel: string;
  // The folders of the apps that cannot be started, and the routes of the app in one folder: a copy runs one app.
  skipped: string[];
  routesIn: (dir: string) => Promise<string[] | undefined>;
  send: (plans: Plan[], routes: string[], proving: Proving, name: string, checks: CaseReport['checks']) => Promise<Sent>;
};
export type LooksCaseInput = Omit<CaseInput, 'prove' | 'brain' | 'noBrain' | 'way' | 'limits' | 'ready' | 'boardFile'> & {
  brain: Brain;
  name: string;
  // Where the board, the notes, the plans and the whole report are kept.
  dir: string;
  copies: Copies | { cannot: string };
  shownAs: (path: string) => string;
  limits?: LooksInput['limits'];
};
export type LooksCase = {
  checks: CaseReport;
  report: LooksReport;
  // The copies started to try plans on, beside those of the checks.
  copies: CopyRun[];
  text: string;
  tokens: number;
  // With a command that starts the app: what no copy could be asked yet, on the same notes.
  again?: (copies: Copies) => Promise<LooksCase>;
};

// The checks and their copy go as they do with no model; the looks read beside them, and what the copy showed is joined
// to what they noted. Then what they noted is tried too, on copies of its own.
export async function runLooksCase(o: LooksCaseInput): Promise<LooksCase> {
  const began = Date.now();
  let hide = (t: string) => t;
  let input: LooksInput | undefined;
  let looking: ReturnType<typeof lookAll> | undefined;
  const { brain, name, dir, copies, shownAs, limits, ...of } = o;
  // The looks take part in what was not left out, and are told so in the words they would get for all of it.
  const request = o.request ?? (o.leaveOut?.length ? `Check this app's ${(['kerckhoffs', 'erlang', 'itten'] as const).filter((t) => !o.leaveOut!.includes(t)).map((t) => HARNESSES[t].trade.toLowerCase()).join(' and ')}.` : undefined);
  const checks = await runCase({
    ...of,
    boardFile: join(dir, 'board.jsonl'),
    noBrain: `${name} looked by itself`,
    prove: 'cannot' in copies ? copies : copies.prove,
    ready: (_, hides) => {
      hide = hides;
      input = { at: o.snapshot.at, dir, brain, hide, signal: o.signal, ...(limits ? { limits } : {}), ...(request ? { request } : {}) };
      o.said?.(`${name} is reading the app, three times beside each other`);
      looking = lookAll(input);
      looking.catch(() => {});
    },
  });
  const { looks, unread } = await looking!;
  o.said?.('putting together what was noted');
  const report: LooksReport = { ...judgedWith(await groupLooks(input!, looks, (after) => shownBy(checks, after, hide)), checks), unread };
  const state: State = { o, hide, checks, report, copies: [], waits: undefined, ask: [], written: 0, ms: 0 };
  if (!('cannot' in copies)) await tryThem(state, copies);
  state.ms = Date.now() - began;
  return made(state);
}

// waits: the plans no copy could be asked yet; undefined, none was written.
type State = { o: LooksCaseInput; hide: (t: string) => string; checks: CaseReport; report: LooksReport; copies: CopyRun[]; waits: Written[] | undefined; ask: string[]; written: number; ms: number };

const judgedWith = (r: LooksReport, checks: CaseReport) => (checks.copy ? judged(r, checks.copy) : r);
const toCount = (r: CaseReport): Finding[] => r.board.entries.flatMap((e) => (e.trade === 'erlang' && e.kind === 'check' && e.finding && countable(e.finding) ? [e.finding] : []));
const shownBy = (r: CaseReport, after: number, hide: (t: string) => string): Note[] =>
  r.copy ? seenNotes(r.copy, after, toCount(r)).map((x) => ({ ...x, title: hide(x.title), wrong: hide(x.wrong) })) : [];

async function tryThem(s: State, { at, brain, name, signal, said, provings, rel, skipped, routesIn, send }: Copies): Promise<void> {
  const { o, hide, report } = s;
  const routes = s.checks.checks.find((c) => c.inspector === 'kerckhoffs')?.result.routes ?? [];
  const down = provings.map((p) => p.notUp).filter(Boolean);
  if (!provings.length || signal.aborted || !report.groups.length) return;
  // Writing costs tokens: not before a copy may answer.
  if (down.length === provings.length) return;
  let left: Left[] = [];
  let written = s.waits;
  if (!written) {
    said?.(`${name} is writing the requests that would show or refute what was noted`);
    // The same check stands in the VM.
    const { checkPlan } = (await import(new URL('../../vmrun/guest/plan.mjs', import.meta.url).href)) as { checkPlan: (plan: unknown, routes: readonly string[]) => string | undefined };
    const w = await writePlans({ at, dir: o.dir, brain, hide, signal, notes: report.notes, groups: report.groups, routes, check: checkPlan, ...PLAN_LIMITS });
    written = w.plans;
    left = [...w.left, ...w.refused.map((r) => ({ ...r, why: `no request for it was taken: ${r.why}` }))];
    s.written += w.tokens;
  }
  const waits = new Set<string>();
  s.ask = [];
  const { tried, untried } = await tryAll({
    written,
    notes: report.notes,
    groups: report.groups,
    provings,
    rel,
    skipped,
    routes,
    routesIn,
    signal,
    send: async (plans, proving, copy) => {
      said?.('trying what was noted on a running copy');
      const began = Date.now();
      const r = await send(plans, routes, proving, copy, s.checks.checks);
      if (r.started || !r.results.every((x) => x.parts.every((p) => p.kind === 'not-expressible'))) s.copies.push({ ...(proving.app?.label ? { app: proving.app.label } : {}), start: proving.start, started: r.started, ms: Date.now() - began, reports: [], plans: plans.length });
      if (r.ask) s.ask.push(r.ask);
      for (const x of r.started ? [] : r.results) if (x.parts.some((p) => p.kind === 'not-started')) waits.add(x.id);
      return r.results;
    },
  });
  const now = new Set(written.map((w) => `${w.problem} ${w.plan.claim}`));
  const others = <T extends { problem: number; claim?: string }>(list: T[] | undefined) => (list ?? []).filter((t) => !now.has(`${t.problem} ${t.claim}`));
  const clean = <T>(x: T): T => JSON.parse(JSON.stringify(x), (_, v) => (typeof v === 'string' ? hide(v) : v)) as T;
  s.report = { ...report, tried: clean([...others(report.tried), ...tried]), untried: clean([...others(report.untried), ...untried, ...left]) };
  s.waits = written.filter((w) => waits.has(w.plan.id));
}

async function sayAgain(s: State, next: Copies): Promise<LooksCase> {
  const began = Date.now();
  if (s.checks.again) s.checks = await s.checks.again(next.prove);
  // Each stands alone: which of the notes tells the same is a model's to say, and nothing is read again.
  const had = new Set(s.report.notes.filter((x) => !x.look).map((x) => x.wrong));
  const more = shownBy(s.checks, 0, s.hide).filter((x) => !had.has(x.wrong)).map((x, i) => ({ ...x, n: s.report.notes.length + i + 1 }));
  s.report = { ...s.report, notes: [...s.report.notes, ...more], groups: [...s.report.groups, ...more.map((x) => ({ notes: [x.n] }))] };
  await tryThem(s, next);
  s.ms += Date.now() - began;
  return made(s, next.signal);
}

function made(s: State, signal = s.o.signal): LooksCase {
  const { o, checks, copies } = s;
  const noCopy = checks.copy?.copies.length || copies.length ? undefined : checks.noCopy;
  const report: LooksReport = { ...s.report, ...(noCopy ? { noCopy } : {}) };
  s.report = report;
  const file = join(o.dir, 'report.txt');
  const ask = [...new Set([...(checks.copy?.ask ?? []), ...s.ask])];
  const tokens = report.looks.reduce((n, l) => n + (l.tokens ?? 0), report.groupTokens ?? 0) + s.written;
  const text = (kept?: string) => s.hide([looksText(report, kept), ...checksText(checks, kept), aboutText(s, tokens), ...(ask.length ? [ask.join('\n')] : [])].join('\n\n'));
  writeFileSync(file, `${text()}\n`, { mode: 0o600 });
  return { checks, report, copies, text: text(o.shownAs(file)), tokens, ...((ask.length || checks.again) && !signal.aborted ? { again: (next: Copies) => sayAgain(s, next) } : {}) };
}

const first = (says: string) => /^(.+?[.!?])(?:\s|$)/.exec(says)?.[1] ?? says;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
function checksText(r: CaseReport, kept?: string): string[] {
  const rest = r.untold.filter((e) => e.kind === 'check' && levelOf(e, r.board.entries) !== 'proved');
  const advice = rest.filter((e) => isAdvice(e, r.board.entries));
  const told = (list: Entry[]) => {
    const by = new Map<string, string[]>();
    for (const e of list) by.set(kept ? first(e.says) : e.says, [...(by.get(kept ? first(e.says) : e.says) ?? []), `${reportedAt(e) ?? ''}${e.finding?.line ? `:${e.finding.line}` : ''}`]);
    return [...by].map(([says, at]) => `- ${says} (${[...new Set(at)].filter(Boolean).slice(0, kept ? 3 : undefined).join(', ')}${kept && new Set(at).size > 3 ? ` and ${new Set(at).size - 3} more` : ''})`);
  };
  const lines = told(rest.filter((e) => !advice.includes(e)));
  const shown = kept ? lines.slice(0, CHECKS_SHOWN) : lines;
  return [
    ...(lines.length ? [[`What the checks report beside that, read in the code and not seen running: ${lines.length}${kept ? `, in full in ${kept}` : ''}`, ...shown, ...(lines.length > shown.length ? [`and ${lines.length - shown.length} more`] : [])].join('\n')] : []),
    ...(advice.length ? [kept ? `${count(advice.length, 'report')} of the checks are only advice, with no harm seen here. They are in ${kept}.` : ['Advice, with no harm seen here', ...told(advice)].join('\n')] : []),
  ];
}

function aboutText(s: State, tokens: number): string {
  const { checks: r, o, report } = s;
  const left = [...gaps(r), ...copyGaps(r)];
  const counts = r.checks.filter((c) => !c.result.error).map((c) => `${INSPECTORS[c.inspector].name} ${countsText(c.result.counts)}`);
  return [
    ...(left.length ? ['Not looked at', ...left, ''] : []),
    'How it was checked',
    `Read: ${r.base}.${r.copy?.copies.length || s.copies.length ? '' : ' Nothing was run, so nothing is proved.'}`,
    ...startedText([...(r.copy?.copies ?? []), ...s.copies]),
    ...(r.copy?.said ?? []),
    ...(counts.length ? [`Checks: ${counts.join('; ')}`] : []),
    `${o.name} looked ${report.looks.length} times, ${tokens.toLocaleString('en-US')} tokens, ${(s.ms / 60_000).toFixed(1)} minutes`,
  ].join('\n');
}
