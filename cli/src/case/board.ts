import { appendFileSync, chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Finding, InspectorResult, KnownCheck } from '../inspectors/types.js';
import type { Inspector } from '../ui/theme.js';

// check: a report of one of our own checks. The rest are posted by a model.
export const POSTS = ['problem', 'fact', 'question', 'answer', 'agree', 'dispute'] as const;
export type Post = (typeof POSTS)[number];

// How sure an entry is, set by Trimates from its evidence and never by a model. seen: on the running copy;
// check: one of our checks reports it; read: the lines cited were read and say what is quoted; guess: the rest.
export type Grade = 'seen' | 'check' | 'read' | 'guess';

// What the checks that know a kind of problem say of one a model found. quiet: such a check gave a reason for
// reporting nothing there, which may rest on a sign and not on a proof. silent: it gave neither a report nor a
// reason, so it may not have judged the place at all.
export type Back = 'agreed' | 'quiet' | 'silent' | 'unknown';

export type Level = 'proved' | 'likely' | 'look';

export type Place = { file: string; from: number; to: number; quote: string };

export type Entry = {
  n: number;
  by: string;
  // tried: what became of the entry named in about on the running copy; seen there, or tried and not seen.
  kind: Post | 'check' | 'tried';
  grade: Grade;
  says: string;
  places: Place[];
  // The inspector whose trade it belongs to, and the rule: a check's own, or the one a model says it found.
  trade?: Inspector;
  rule?: string;
  finding?: Finding;
  // Of several apps, the one whose running copy showed it: a route alone does not say.
  app?: string;
  about?: number;
  // Of a try the model asked for: the entry that says what the probe saw. It proves that entry and not the model's words.
  is?: number;
  // Of a dispute: why it is only a doubt, which lowers nothing and sets nothing aside.
  weak?: string;
  back?: Back;
  backSaid?: string;
};

export type Checked = { inspector: Inspector; result: InspectorResult };

// Lines a check and a model may be apart and still mean one place: a report stands at the handler, a reader
// often cites the query inside it.
const NEAR = 15;

const near = (p: Place, file: string, line?: number) => p.file === file && (line === undefined || (line >= p.from - NEAR && line <= p.to + NEAR));
// A route as a word of its own: GET / is not in GET /orders.
export const atRoute = (says: string, routes: (string | undefined)[]) => {
  const words = ` ${says.split(/[\s,;()"'`]+/).join(' ')} `;
  return routes.some((r) => r !== undefined && (words.includes(` ${r} `) || words.includes(` ${r}. `) || words.includes(` ${r}: `)));
};

export const rulesOf = (known: KnownCheck[] | undefined) => (known ?? []).flatMap((k) => k.rules);

export function goBack(rule: string | undefined, says: string, places: Place[], checks: Checked[]): { back: Back; said?: string } {
  const knowing = checks.flatMap((c) => (c.result.known ?? []).filter((k) => rule && k.rules.includes(rule)));
  const reports = checks.flatMap((c) => c.result.findings.filter((f) => f.rule === rule && !f.notRun));
  if (!knowing.length && !reports.length) return { back: 'unknown' };
  const same = reports.find((f) => places.some((p) => near(p, f.file, f.line)) || atRoute(says, [f.file, ...(f.routes ?? [])].filter((r) => / \//.test(r))));
  if (same) return { back: 'agreed' };
  const quiet = knowing.flatMap((k) => k.quiet).find((q) => places.some((p) => near(p, q.file, q.line)) || atRoute(says, [q.route]));
  return quiet ? { back: 'quiet', said: quiet.reason } : { back: 'silent' };
}

export class Board {
  readonly entries: Entry[] = [];
  // file: where the board is kept, one line of JSON for each entry; left out, it is only in memory.
  constructor(
    private readonly clean: (text: string) => string = (t) => t,
    private readonly file?: string,
  ) {
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    appendFileSync(file, '', { mode: 0o600 });
    chmodSync(file, 0o600);
  }

  add(entry: Omit<Entry, 'n'>): Entry {
    const { snippet: _, ...finding } = entry.finding ?? ({} as Finding);
    const full: Entry = { ...entry, n: this.entries.length + 1, says: this.clean(entry.says), ...(entry.finding ? { finding: { ...finding, message: this.clean(finding.message) } } : {}), places: entry.places.map((p) => ({ ...p, quote: this.clean(p.quote) })) };
    this.entries.push(full);
    if (this.file) appendFileSync(this.file, `${JSON.stringify({ ...full, level: levelOf(full, this.entries) })}\n`);
    return full;
  }

  get(n: unknown): Entry | undefined {
    return typeof n === 'number' ? this.entries[n - 1] : undefined;
  }

  addChecks(checks: Checked[]) {
    for (const { inspector, result } of checks)
      for (const f of result.findings) {
        if (f.notRun) continue;
        const says = f.routes?.length && !f.routes.some((r) => f.message.includes(r)) ? `${f.routes.slice(0, 3).join(', ')}: ${f.message}` : f.message;
        this.add({ by: inspector, kind: 'check', grade: 'check', says, places: f.line ? [{ file: f.file, from: f.line, to: f.line, quote: '' }] : [], trade: inspector, rule: f.rule, finding: f });
      }
  }
}

export function levelOf(e: Entry, all: readonly Entry[]): Level {
  const tried = all.filter((o) => o.about === e.n && o.kind === 'tried' && !o.is);
  if (e.grade === 'seen' || tried.some((o) => o.grade === 'seen')) return 'proved';
  if (e.grade === 'guess' || tried.length) return 'look';
  const about = (kind: Post) => all.some((o) => o.about === e.n && o.kind === kind && o.grade !== 'guess' && !o.weak);
  if (about('dispute')) return 'look';
  if (e.kind === 'check') return (e.finding?.severity !== 'info' && !e.finding?.look) || about('agree') ? 'likely' : 'look';
  // Read in the code and disputed by nobody. What the checks say of it is told beside it and lowers nothing.
  return 'likely';
}

const PLACE = (p: Place) => `${p.file}:${p.from}${p.to > p.from ? `-${p.to}` : ''}`;

// Where a check's report is, when it names no line.
export const reportedAt = (e: Entry): string | undefined => e.finding && `${e.finding.file}${e.app ? ` of ${e.app}` : ''}`;

export function entryLine(e: Entry, max = 400): string {
  const where = e.places.length ? e.places.map(PLACE).join(', ') : (reportedAt(e) ?? '');
  const says = e.says.length > max ? `${e.says.slice(0, max - 1)}…` : e.says;
  const unsure = e.kind === 'check' && (e.finding?.severity === 'info' || e.finding?.look) ? ', to check by hand' : '';
  return `#${e.n} ${e.by} ${e.kind}${e.about ? ` of #${e.about}` : ''}${e.rule ? ` ${e.rule}` : ''} [${e.grade}${unsure}${e.back ? `, checks: ${e.back}` : ''}] ${where}: ${says.replace(/\s+/g, ' ')}`;
}
