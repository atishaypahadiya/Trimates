import type { Finding } from '../inspectors/types.js';
import { awayBefore, awayIn, awaySaid, changedElsewhere, compareLooks, type Looks, type LooksCompared, movedTo, ownWords, pointOf } from './design-looks.js';

// Which ready design edits stay on the fix branch: each set is measured in a fresh VM beside the same pages without it.
export const MAX_ROUNDS = 4;
// What a model is asked for once those are settled, and the VMs its edits may take, one each.
export const MODEL_ROUNDS = 4;
export const MODEL_POINTS = 4;
export const MODEL_TRIES = 2;
const BLIND = 'the texts of a page could not be compared';
// More than this set otherwise beside the point is a change of the app's look, and not of one place in it.
export const ELSEWHERE = 20;

// name: of the change, for its commit. findings: what its edits settle.
export type DesignChange = { name: string; findings: Finding[] };
// tree: the files the VM ran. broke: what else went wrong with the edits in, apart from the looks of the pages.
export type Measured = { looks: Looks; tree: string; broke?: string };
export type DesignSteps = {
  // The checkout as the branch stands with only these on top; refused: those whose edits no longer fit, which are left out.
  put(changes: DesignChange[]): Promise<{ head: string; tree: string; refused: Map<DesignChange, string> } | { error: string }>;
  // before is left out for the look without any edit.
  measure(before?: Measured): Promise<Measured | { error: string }>;
  // A model's edit for one finding, written on the checkout as put left it. retry: why its last one went back.
  write?(finding: Finding, retry?: string): Promise<Wrote>;
};
// reason is for the person, and can quote a page; retry is for the model, in Trimates' words alone. last: asking for this one
// again cannot go otherwise; stop: nor can asking for any.
export type Wrote = { change: DesignChange } | { reason: string; retry: string; wrote?: true; last?: true; stop?: true };
// settled: no edit of its own was needed. tries: how often the model was asked. wrote: its last try was an edit, that went back.
export type PointOutcome = { kept: true; settled?: true } | { kept: false; tries: number; wrote?: true; reason: string };
export type DesignOutcome = { kept: true } | { kept: false; reason: string };
// told: what changed beside the edits that stayed, and is no fault.
export type DesignResult = { outcomes: Map<DesignChange, DesignOutcome>; head?: string; pages: string[]; widths: number[]; told: string[]; rounds: number; points: Map<Finding, PointOutcome> };

const most = (list: string[]) => `${list.slice(0, 3).join('; ')}${list.length > 3 ? `; and ${list.length - 3} more` : ''}`;
const STOPPED = 'the run was stopped before it was measured';

export async function designLoop(changes: DesignChange[], steps: DesignSteps, signal?: AbortSignal, open: Finding[] = []): Promise<DesignResult> {
  const outcomes = new Map<DesignChange, DesignOutcome>();
  const points = new Map<Finding, PointOutcome>();
  const untried = (list: Finding[], reason: string) => list.forEach((f) => points.has(f) || points.set(f, { kept: false, tries: 0, reason: signal?.aborted ? STOPPED : `not tried: ${reason}` }));
  const back = (list: DesignChange[], reason: string) => list.forEach((c) => outcomes.set(c, { kept: false, reason }));
  const none = (reason: string): DesignResult => {
    back(changes.filter((c) => !outcomes.has(c)), signal?.aborted ? STOPPED : reason);
    untried(open, reason);
    return { outcomes, points, pages: [], widths: [], told: [], rounds: 0 };
  };
  const clean = await steps.put([]);
  if ('error' in clean) return none(`the run's checkout could not be made ready: ${clean.error}`);
  const before = await steps.measure();
  if ('error' in before) return none(`the pages could not be measured without it: ${before.error}`);
  const seen = changes.filter((c) => c.findings.every((f) => pointOf(f, before.looks, before.looks) !== 'unseen'));
  for (const c of changes) {
    const unseen = seen.includes(c) ? undefined : c.findings.find((f) => pointOf(f, before.looks, before.looks) === 'unseen');
    if (unseen) back([c], awayBefore(unseen, before.looks) ?? 'the copy in the VM does not show what it is for, so nothing could tell whether it helps');
  }

  type Kept = { changes: DesignChange[]; tree: string; looks: Looks; compared: LooksCompared };
  let kept: Kept | undefined;
  // What one look at the pages says of batch, on top of what stands.
  const judge = (after: Measured | { error: string }, tree: string, stand: DesignChange[], batch: DesignChange[]) => {
    if ('error' in after) return { worse: [after.error], plain: ['the app could not be measured with it'], left: [] as DesignChange[], untold: [] as DesignChange[] };
    const compared = compareLooks(before.looks, after.looks);
    const which = (point: ReturnType<typeof pointOf>, list: DesignChange[]) => list.filter((c) => c.findings.some((f) => pointOf(f, before.looks, after.looks) === point));
    const undone = which('there', stand);
    const nothing = !compared.pages.length && !compared.worse.length;
    // What stood was measured without batch, and only so can it stay when its page was turned away with it.
    const untold = compared.away && (nothing || which('unseen', stand).length) ? batch : which('unseen', batch);
    const others: [string, string][] = [
      ...(after.tree !== tree ? [['the files in the VM were not the ones of the branch', 'the app could not be measured with it'] as [string, string]] : []),
      ...(after.broke ? [[after.broke, 'the app no longer answered as it did, or one of its own checks failed'] as [string, string]] : []),
    ];
    const more: [string, string][] = [
      ...undone.map((c): [string, string] => [`the edit for ${c.name} no longer helped`, 'an edit that stood before it no longer helped']),
      ...(!nothing || compared.away ? [] : [['no page could be measured the same way twice', 'no page could be measured the same way twice'] as [string, string]]),
      ...(compared.pages.length && compared.pages.every((p) => compared.blind.includes(p)) ? [[BLIND, BLIND] as [string, string]] : []),
    ];
    return { worse: [...others.map(([w]) => w), ...compared.worse, ...more.map(([w]) => w)], plain: [...others.map(([, p]) => p), ...compared.plain, ...more.map(([, p]) => p)], left: which('there', batch).filter((c) => !untold.includes(c)), untold, compared, looks: after.looks };
  };
  const untoldSaid = (compared?: LooksCompared) => (compared?.away ? awaySaid(compared.away, 'with it') : 'nothing could tell whether what it was made for is gone');
  let rounds = 0;
  const waiting = seen.length ? [seen] : [];
  while (waiting.length && rounds < MAX_ROUNDS && !signal?.aborted) {
    const stand = kept?.changes ?? [];
    let batch = waiting.pop()!;
    const put = await steps.put([...stand, ...batch]);
    if ('error' in put) {
      back(batch, `it could not be put in: ${put.error}`);
      continue;
    }
    for (const c of batch) if (put.refused.has(c)) back([c], put.refused.get(c)!);
    batch = batch.filter((c) => !put.refused.has(c));
    if (!batch.length) continue;
    rounds++;
    const after = await steps.measure(before);
    if (signal?.aborted) {
      waiting.push(batch);
      break;
    }
    const { worse, left, untold, ...seenNow } = judge(after, put.tree, stand, batch);
    if (worse.length && batch.length === 1) back(batch, `with it, ${most(worse)}`);
    else if (worse.length) {
      const half = Math.ceil(batch.length / 2);
      waiting.push(batch.slice(half), batch.slice(0, half));
    } else if (left.length || untold.length) {
      back(left, 'what it was made for was still there with it in');
      back(untold, untoldSaid(seenNow.compared));
      const rest = batch.filter((c) => !left.includes(c) && !untold.includes(c));
      if (rest.length) waiting.push(rest);
    } else kept = { changes: [...stand, ...batch], tree: put.tree, looks: seenNow.looks!, compared: seenNow.compared! };
  }
  for (const list of waiting) back(list, signal?.aborted ? STOPPED : 'it was put in beside an edit that made a page worse, and no round was left to measure it without that one');

  const beside: string[] = [];
  const asked = steps.write && !signal?.aborted ? open.slice(0, MODEL_POINTS) : [];
  const retries = new Map<Finding, string>();
  let asks = 0;
  for (let n = 1; n <= MODEL_TRIES; n++) for (const f of asked) {
    if (points.get(f)?.kept || (n > 1 && !retries.has(f)) || asks >= MODEL_ROUNDS || signal?.aborted) continue;
    const stand: Kept | undefined = kept;
    const gone = (looks: Looks) => pointOf(f, before.looks, looks) === 'gone' && !movedTo(f, before.looks, looks);
    if (pointOf(f, before.looks, before.looks) === 'unseen') {
      untried([f], awayBefore(f, before.looks) ?? 'the copy in the VM does not show what it is for, so nothing could tell whether an edit helps');
      continue;
    }
    if (stand && gone(stand.looks)) {
      points.set(f, { kept: true, settled: true });
      continue;
    }
    // Each try starts from the branch as it stands, with nothing of the one before.
    const clear = await steps.put(stand?.changes ?? []);
    if ('error' in clear || clear.refused.size) {
      untried(asked, `the run's checkout could not be made ready: ${'error' in clear ? clear.error : 'an edit that held no longer fits'}`);
      break;
    }
    const not = (reason: string, retry?: string, wrote = true) => {
      points.set(f, { kept: false, tries: n, ...(wrote ? { wrote: true as const } : {}), reason });
      if (retry === undefined) retries.delete(f);
      else retries.set(f, retry);
    };
    const wrote = await steps.write!(f, retries.get(f));
    if (signal?.aborted) {
      not(STOPPED, undefined, false);
      break;
    }
    if (!('change' in wrote)) {
      // An edit that was measured and went back says more than the try after it that brought none.
      const first = points.get(f);
      not(wrote.reason, wrote.last || wrote.stop ? undefined : wrote.retry, wrote.wrote === true);
      if (!wrote.wrote && first && !first.kept && first.wrote) points.set(f, { ...first, reason: `${first.reason}. Asked again, it wrote no other: ${wrote.reason}` });
      if (!wrote.stop) continue;
      untried(asked, wrote.reason);
      break;
    }
    const batch = [wrote.change];
    const put = await steps.put([...(stand?.changes ?? []), ...batch]);
    if ('error' in put || put.refused.size) {
      not(`it could not be put in: ${'error' in put ? put.error : [...put.refused.values()][0]}`, 'it did not fit the code');
      continue;
    }
    asks++;
    const after = await steps.measure(before);
    if (signal?.aborted) {
      not(STOPPED);
      break;
    }
    const { worse, plain, untold, compared, looks } = judge(after, put.tree, stand?.changes ?? [], batch);
    const elsewhere = looks && changedElsewhere(stand?.looks ?? before.looks, looks, ownWords(f, before.looks));
    if (looks && elsewhere === undefined) {
      if (!worse.includes(BLIND)) worse.push(BLIND);
      if (!plain.includes(BLIND)) plain.push(BLIND);
    } else if (elsewhere! > ELSEWHERE) {
      worse.push(`${elsewhere} other texts and controls look different`);
      plain.push(`${elsewhere} other texts and controls changed their size, font or colour`);
    }
    if (worse.length) not(`with it, ${most(worse)}`, most([...new Set(plain)]));
    else if (untold.length) not(untoldSaid(compared));
    else if (!gone(looks!)) not('what it was made for was still there with it in', 'what it was made for was still measured');
    else {
      kept = { changes: [...(stand?.changes ?? []), ...batch], tree: put.tree, looks: looks!, compared: compared! };
      points.set(f, { kept: true });
      if (elsewhere) beside.push(`${elsewhere} other ${elsewhere === 1 ? 'text or control is' : 'texts and controls are'} set in another size, font or colour`);
    }
  }
  untried(asked, `the run had used the ${MODEL_ROUNDS} VMs it may take for such edits`);
  untried(open, `a run asks for an edit for at most ${MODEL_POINTS} design points, the most visible first`);

  rounds += asks;
  const last = await steps.put(kept?.changes ?? []);
  const same = kept && !('error' in last) && last.tree === kept.tree;
  if (kept && !same) back(kept.changes, `it held, and could not be put on the branch again${'error' in last ? `: ${last.error}` : ''}`);
  if (!kept || !same) {
    for (const [f, o] of points) if (o.kept) points.set(f, { kept: false, tries: 1, wrote: true, reason: 'it held, and could not be put on the branch again' });
    return { outcomes, points, pages: [], widths: [], told: [], rounds };
  }
  const [then, now] = [awayIn(...before.looks), awayIn(...kept.looks)];
  const notSeen = [...(then.length ? [awaySaid(then, 'without it')] : []), ...(now.length ? [awaySaid(now, 'with it')] : [])];
  for (const c of kept.changes) outcomes.set(c, { kept: true });
  return { outcomes, points, head: (last as { head: string }).head, pages: kept.compared.pages.filter((p) => !kept!.compared.blind.includes(p)), widths: kept.compared.widths, told: [...kept.compared.told, ...beside, ...notSeen], rounds };
}
