import { countable, COUNTS } from '../run/count.js';
import { LIVE } from '../run/live-proof.js';
import { countsText } from '../inspectors/types.js';
import { INSPECTORS } from '../ui/theme.js';
import { type Entry, type Level, levelOf, reportedAt, rulesOf } from './board.js';
import type { CaseReport } from './case.js';
import type { Ended } from './converse.js';
import type { CopyRun } from './prove.js';
import { HARNESSES } from './harness.js';
import { type Aside, isAdvice, type Said, saidLevel, type Story } from './stories.js';

// What each story and each report came to on the running copy, and what that cost: the numbers a test of it reads.
export type TriedStory = { title: string; level: Level; tried: 'seen' | 'not seen' | 'not tried'; on: string[]; reasons: string[]; minutes: number; probe: boolean; kinds: string[] };

// The kind of problem an entry is, under the inspector whose check knows it.
function kindOf(e: Entry, r: CaseReport): { of: string; rule: string } {
  const rule = e.rule ?? 'other';
  const knows = r.checks.find((c) => rulesOf(c.result.known).includes(rule) || c.result.findings.some((f) => f.rule === rule));
  return { of: knows?.inspector ?? e.trade ?? 'model', rule };
}
const hasProbe = (k: { of: string; rule: string }) => (k.of === 'kerckhoffs' && LIVE.has(k.rule)) || (k.of === 'erlang' && COUNTS.has(k.rule));
export function triedOf(r: CaseReport) {
  const reported = r.board.entries.filter((e) => e.trade === 'kerckhoffs' && e.kind === 'check');
  const toCount = r.board.entries.filter((e) => e.trade === 'erlang' && e.kind === 'check' && e.finding && countable(e.finding));
  const minutes = (ms: number) => Math.round(ms / 6000) / 10;
  const became = (n: number): TriedStory['tried'] => {
    const t = r.board.entries.find((e) => e.kind === 'tried' && e.about === n);
    return t?.is || r.board.get(n)?.grade === 'seen' || t?.grade === 'seen' ? 'seen' : t ? 'not seen' : 'not tried';
  };
  return {
    copies: (r.copy?.copies ?? []).map(({ ms, reports, ...c }) => ({ ...c, minutes: minutes(ms), reports: reports.map((i) => reported[i]!.n) })),
    ...(r.noCopy ? { noCopy: r.noCopy } : {}),
    reports: reported.map((e) => ({ n: e.n, rule: e.rule, ...(e.app ? { app: e.app } : {}), became: became(e.n), reason: r.untried.find((u) => u.n === e.n)?.reason })),
    // Erlang's reports that rows could show, and what was counted.
    ...(r.copy?.counted?.length ? { counted: r.copy.counted.map((c) => ({ n: toCount[c.at]!.n, rule: toCount[c.at]!.rule, became: c.state === 'not-seen' ? 'not seen' : c.state === 'seen' ? 'seen' : 'not tried', on: c.on, reason: c.reason })) } : {}),
    // What the model asked to have tried, and what the probe had done there.
    asked: r.asked.map(({ copy: _, ...a }) => a),
    stories: r.stories.map((s): TriedStory => {
      const of = entriesOf(s);
      const all = of.map(became);
      const asked = r.asked.filter((a) => of.includes(a.n));
      const copies = (r.copy?.copies ?? []).filter((c, at) => c.reports.some((i) => of.includes(reported[i]!.n)) || asked.some((a) => a.copy === at));
      const kinds = of.map((n) => r.board.get(n)!).filter((e) => e.kind === 'problem' || e.kind === 'check').map((e) => kindOf(e, r));
      return { title: s.title, level: s.level, tried: all.includes('seen') ? 'seen' : all.includes('not seen') ? 'not seen' : 'not tried', on: [...new Set((r.copy?.tried ?? []).filter((t) => t.state === 'seen' && t.at !== undefined && of.includes(reported[t.at]!.n)).flatMap((t) => t.on).concat((r.copy?.counted ?? []).filter((c) => c.state === 'seen' && of.includes(toCount[c.at]!.n)).flatMap((c) => c.on), asked.filter((a) => a.state === 'seen').map((a) => a.route)))], reasons: [...new Set(r.untried.filter((u) => of.includes(u.n)).map((u) => u.reason))], minutes: minutes(copies.reduce((sum, c) => sum + c.ms, 0)), probe: kinds.some(hasProbe), kinds: [...new Set(kinds.map((k) => `${k.of} ${k.rule}`))] };
    }),
  };
}
const entriesOf = (s: Story) => [...new Set([...s.wrong, s.means, s.fix].flatMap((x: Said) => x.entries))];

export const LEVEL_SAID: Record<Level, string> = { proved: 'Proved', likely: 'Likely', look: 'Worth a look' };
const SHOWN = 5;
const OPEN_SHOWN = 15;

const some = (list: string[], max: number) => `${list.slice(0, max).join(', ')}${list.length > max ? ` and ${list.length - max} more` : ''}`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const placesOf = (e: Entry) => (e.places.length ? e.places.map((p) => `${p.file}:${p.from}`) : e.finding ? [reportedAt(e)!] : []);

function storyText(s: Story, r: CaseReport): string {
  const entries = entriesOf(s).map((n) => r.board.get(n)!);
  const { tried, on } = triedOf(r).stories[r.stories.indexOf(s)]!;
  const places = [...new Set(entries.flatMap(placesOf))];
  const checks = [...new Set(entries.flatMap((e) => (e.kind === 'check' ? [`${INSPECTORS[e.trade!].name} ${e.rule}`] : [])))];
  const quiet = [...new Set(entries.flatMap((e) => (e.back === 'quiet' && e.backSaid ? [e.backSaid] : [])))];
  const silent = [...new Set(entries.flatMap((e) => (e.back === 'silent' && e.rule ? [e.rule] : [])))];
  const disputed = entries.some((e) => levelOf(e, r.board.entries) !== 'proved' && r.board.entries.some((o) => o.about === e.n && o.kind === 'dispute' && o.grade !== 'guess'));
  // Said only beside something surer: a story that is all doubtful says so in its heading.
  const marked = (x: Said, mark: string) => (s.level !== 'look' && saidLevel(x, r.board) === 'look' ? `${mark}${x.text}` : x.text);
  return [`${LEVEL_SAID[s.level]}: ${s.title}`, ...s.wrong.map((x) => marked(x, 'Worth checking, not sure: ')), marked(s.means, 'If the part worth checking holds: '), `Fix: ${s.fix.text}`, ...(s.beside ?? []).map((b) => `Belongs with “${b.title}”: ${b.why}`), `Where: ${places.length ? some(places, 8) : 'no place was named'}`, checks.length ? `Reported by: ${checks.join(', ')}` : 'No check of ours reported it.', ...(tried === 'not tried' ? [] : [tried === 'seen' && s.level !== 'proved' ? `On a running copy of the app the probe saw a problem of this kind${on.length ? ` on ${some(on, SHOWN)}` : ''}, and what it saw is told as proved by itself.` : `On a running copy of the app: ${tried}${tried === 'seen' && on.length ? ` on ${some(on, SHOWN)}` : ''}.`]), ...entries.flatMap((e) => r.board.entries.filter((o) => o.about === e.n && o.kind === 'tried' && o.trade === 'erlang').map((o) => `${o.says}.`)), ...(quiet.length ? [`A check stayed quiet there, and the reason was: ${quiet.join(', ')}`] : []), ...(silent.length ? [`A check that knows this kind of problem reported nothing there: ${silent.join(', ')}`] : []), ...(disputed ? ['The evidence is split: a reading of the code says otherwise.'] : [])].join('\n');
}

function restText(entries: Entry[], all: readonly Entry[]): string[] {
  const by = new Map<string, Entry[]>();
  for (const e of entries) {
    const key = e.kind === 'check' ? `${INSPECTORS[e.trade!].name} ${e.rule}` : e.says;
    by.set(key, [...(by.get(key) ?? []), e]);
  }
  return [...by].map(([key, same]) => {
    const beside = [...new Set(same.flatMap((e) => [...(e.back === 'quiet' && e.backSaid ? [`A check stayed quiet there, and the reason was: ${e.backSaid}`] : []), ...all.flatMap((o) => (o.about === e.n && o.kind === 'tried' ? [`On a running copy of the app: ${o.says[0]!.toLowerCase()}${o.says.slice(1)}`] : [])), ...all.flatMap((o) => (o.about === e.n && o.weak ? [`A reading doubts it: ${o.says}`] : []))]))];
    return [`- ${key}${same.length > 1 ? ` (${same.length})` : ''}: ${some([...new Set(same.flatMap(placesOf))], SHOWN) || 'no place named'}`, ...beside.slice(0, SHOWN)].join('. ');
  });
}

const endedSaid = (e: Ended): string | undefined => {
  switch (e.why) {
    case 'done':
      return undefined;
    case 'tokens':
      return 'stopped at the token limit';
    case 'minutes':
      return 'stopped at the time limit';
    case 'rounds':
      return 'stopped at the limit on rounds';
    case 'stopped':
      return 'was stopped';
    case 'error':
      return `stopped: ${e.error}`;
  }
};

// For the file beside the board: what was set aside, in full, each with the reading that did it.
export const asideText = (aside: Aside[]): string =>
  aside.map(({ entry, why }) => `${entry.kind === 'check' ? `${INSPECTORS[entry.trade!].name} ${entry.rule}` : 'Found by the model'}, ${placesOf(entry).join(', ') || 'no place named'}\n${entry.says}\nSet aside because: ${why.says} (${placesOf(why).join(', ')})\n`).join('\n');

export const adviceText = (entries: Entry[]): string => entries.map((e) => `${INSPECTORS[e.trade!].name} ${e.rule}, ${placesOf(e).join(', ') || 'no place named'}\n${e.says}\n`).join('\n');

function untriedText(r: CaseReport): string[] {
  const by = new Map<string, number>();
  for (const u of r.untried) by.set(u.reason, (by.get(u.reason) ?? 0) + 1);
  const why = [...by].sort((a, b) => b[1] - a[1]).map(([reason, n]) => `${reason}${n > 1 ? ` (${n})` : ''}`);
  return why.length ? [`${count(r.untried.length, 'report')} could not be tried on the running copy: ${why.slice(0, SHOWN).join('; ')}${why.length > SHOWN ? `; and ${why.length - SHOWN} more reasons` : ''}`] : [];
}

// What the checks could not judge or were not shown.
export const gaps = (r: CaseReport): string[] => [
  ...r.away.map((a) => `${INSPECTORS[a.inspector].name}: ${a.why}`),
  ...r.checks.flatMap((c) => (c.result.error ? [`${INSPECTORS[c.inspector].name} judged nothing: ${c.result.error}`] : c.result.partial ? [`${INSPECTORS[c.inspector].name} could not judge everything: ${c.result.partial}`] : [])),
  ...(r.credentials.length ? [`${count(r.credentials.length, 'credential file')} that git does not track, there and not read: ${some(r.credentials, 10)}`] : []),
  ...(r.skipped ? [`${count(r.skipped, 'link or nested repository', 'links or nested repositories')} left out`] : []),
];
export const copyGaps = (r: CaseReport): string[] => [...untriedText(r), ...(r.copy?.partial ?? []).map((p) => `On the running copy: ${p}`)];
export const startedText = (copies: CopyRun[]): string[] =>
  copies.map((c) => `Started ${c.app ? `${c.app} ` : ''}with ${c.start} in a VM of its own: ${c.started ? `${c.plans === undefined ? `${count(c.reports.length, 'report')} of Kerckhoffs` : `${count(c.plans, 'fault')} it was asked about`} tried there` : 'it did not start, or did not answer'}, ${(c.ms / 60_000).toFixed(1)} minutes${c.signedIn ? `. On it, ${c.signedIn}` : ''}`);

// Nothing in the app was of the kind any of its checks judge, or it could not run.
const judgedNothing = (r: CaseReport) => r.checks.filter((c) => c.result.error || (c.result.known?.length && c.result.known.every((k) => k.judgedNothing) && !c.result.findings.length));

function emptySaid(r: CaseReport): string {
  const looked = !r.noBrain && r.items.length > r.open.length;
  if (judgedNothing(r).length === r.checks.length && !looked) return 'Nothing was checked, so nothing can be said about this app. Why is below.';
  if (judgedNothing(r).length || r.checks.some((c) => c.result.partial) || r.open.length || r.notListed) return 'Nothing was found in what was checked, and part of the app was not checked. What that is stands below.';
  return 'Nothing was found. That is not a promise that nothing is there.';
}

export function reportText(r: CaseReport): string {
  const out: string[] = [];
  const add = (heading: string, lines: string[]) => lines.length && out.push(`${heading}\n${lines.join('\n')}`);
  const main = r.stories.filter((s) => s.level !== 'look');
  const advice = r.untold.filter((e) => isAdvice(e, r.board.entries));
  const rest = (level: Level) => r.untold.filter((e) => levelOf(e, r.board.entries) === level && !advice.includes(e));
  const proved = restText(rest('proved'), r.board.entries);
  if (main.length) out.push(main.map((s) => storyText(s, r)).join('\n\n'));
  add(main.length ? 'Also proved, and in no story above' : 'Proved', proved);
  add(main.length ? 'Also likely, and in no story above' : 'Likely', restText(rest('likely'), r.board.entries));
  const looks = r.stories.filter((s) => s.level === 'look').map((s) => storyText(s, r));
  const lookRest = restText(rest('look'), r.board.entries);
  if (looks.length || lookRest.length) out.push(['Worth a look, not sure', ...looks.map((l) => `${l}\n`), ...lookRest].join('\n'));
  if (advice.length) out.push(`Advice, with no harm seen here: ${[...new Set(advice.map((e) => `${INSPECTORS[e.trade!].name} ${e.rule}`))].join(', ')} (${count(advice.length, 'report')}).${r.adviceFile ? ` The details are in ${r.adviceFile}.` : ''}`);
  if (!out.length) out.push(emptySaid(r));
  // Told first, whatever the others found: silence about it would read as good news.
  const shut = judgedNothing(r);
  if (shut.length) out.unshift(shut.map((c) => `${HARNESSES[c.inspector].trade} was not checked: ${INSPECTORS[c.inspector].name} judged nothing${c.result.error ? `. ${c.result.error}` : ', since it found nothing of its kind to judge.'}`).join('\n'));

  if (r.aside.length) {
    const one = r.aside.length === 1;
    out.push(`Set aside: ${count(r.aside.length, 'report')}. A reading of the code says otherwise.${r.asideFile ? ` ${one ? 'It is' : 'They are'} in ${r.asideFile}, ${one ? 'with the reason' : 'each with the reason'}.` : ''}`);
  }

  const trades = (list: readonly (keyof typeof HARNESSES)[]) => list.map((t) => HARNESSES[t].trade.toLowerCase()).join(', ');
  add('Not looked at', [
    ...(r.open.length ? [`${r.open.length} of ${count(r.items.length, 'place')} on the list: ${some(r.open.map((i) => `${i.what} (${HARNESSES[i.trade].trade.toLowerCase()})`), OPEN_SHOWN)}`] : []),
    ...(r.notListed ? [`${count(r.notListed, 'more place')} did not fit on the list`] : []),
    ...gaps(r),
    ...r.conversations.flatMap((c) => (endedSaid(c.ended) ? [`The look at ${trades(c.trades)} ${endedSaid(c.ended)}`] : [])),
    ...(r.storyEnd && endedSaid(r.storyEnd) ? [`The writing of the stories ${endedSaid(r.storyEnd)}`] : []),
    ...(r.noCopy ? [`No copy of the app was started, so nothing is proved: ${r.noCopy}`] : []),
    ...copyGaps(r),
    ...(r.noBrain ? [`No model looked through the code: ${r.noBrain}`] : []),
  ]);
  const checks = r.checks.filter((c) => !c.result.error).map((c) => `${INSPECTORS[c.inspector].name} ${countsText(c.result.counts)}`);
  const looked = r.items.length - r.open.length;
  add('How it was checked', [
    `Read: ${r.base}.${r.copy?.copies.length ? '' : ' Nothing was run, so nothing is proved.'}`,
    ...startedText(r.copy?.copies ?? []),
    ...(r.copy?.said ?? []),
    ...(checks.length ? [`Checks: ${checks.join('; ')}`] : []),
    ...(r.noBrain ? [] : [`The model looked at ${looked} of ${count(r.items.length, 'place')}; ${count(r.refusedPosts, 'claim')} and ${count(r.refusedSentences, 'sentence')} of its own did not stand and were refused`, `${r.tokensGuessed ? 'About ' : ''}${r.tokens.toLocaleString('en-US')} tokens, ${(r.ms / 60_000).toFixed(1)} minutes`]),
  ]);
  if (r.copy?.ask.length) out.push(r.copy.ask.join('\n'));
  return out.join('\n\n');
}
