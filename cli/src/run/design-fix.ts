import type { Finding } from '../inspectors/types.js';
import { compareLooks, type Looks, type LooksCompared, pointOf } from './design-looks.js';

// Which ready design edits stay on the fix branch: each set is measured in a fresh VM beside the same pages without it.
export const MAX_ROUNDS = 4;

// name: of the change, for its commit. findings: what its edits settle.
export type DesignChange = { name: string; findings: Finding[] };
// tree: the files the VM ran. broke: what else went wrong with the edits in, apart from the looks of the pages.
export type Measured = { looks: Looks; tree: string; broke?: string };
export type DesignSteps = {
  // The checkout as the branch stands with only these on top; refused: those whose edits no longer fit, which are left out.
  put(changes: DesignChange[]): Promise<{ head: string; tree: string; refused: Map<DesignChange, string> } | { error: string }>;
  // before is left out for the look without any edit.
  measure(before?: Measured): Promise<Measured | { error: string }>;
};
export type DesignOutcome = { kept: true } | { kept: false; reason: string };
// told: what changed beside the edits that stayed, and is no fault.
export type DesignResult = { outcomes: Map<DesignChange, DesignOutcome>; head?: string; pages: string[]; widths: number[]; told: string[]; rounds: number };

const most = (list: string[]) => `${list.slice(0, 3).join('; ')}${list.length > 3 ? `; and ${list.length - 3} more` : ''}`;
const STOPPED = 'the run was stopped before it was measured';

export async function designLoop(changes: DesignChange[], steps: DesignSteps, signal?: AbortSignal): Promise<DesignResult> {
  const outcomes = new Map<DesignChange, DesignOutcome>();
  const back = (list: DesignChange[], reason: string) => list.forEach((c) => outcomes.set(c, { kept: false, reason }));
  const none = (reason: string): DesignResult => {
    back(changes.filter((c) => !outcomes.has(c)), signal?.aborted ? STOPPED : reason);
    return { outcomes, pages: [], widths: [], told: [], rounds: 0 };
  };
  const clean = await steps.put([]);
  if ('error' in clean) return none(`the run's checkout could not be made ready: ${clean.error}`);
  const before = await steps.measure();
  if ('error' in before) return none(`the pages could not be measured without it: ${before.error}`);
  const seen = changes.filter((c) => c.findings.every((f) => pointOf(f, before.looks, before.looks) !== 'unseen'));
  back(changes.filter((c) => !seen.includes(c)), 'the copy in the VM does not show what it is for, so nothing could tell whether it helps');

  let kept: { changes: DesignChange[]; tree: string; compared: LooksCompared } | undefined;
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
    const compared = 'error' in after ? undefined : compareLooks(before.looks, after.looks);
    const left = 'error' in after ? [] : batch.filter((c) => c.findings.some((f) => pointOf(f, before.looks, after.looks) !== 'gone'));
    const undone = 'error' in after ? [] : stand.filter((c) => c.findings.some((f) => pointOf(f, before.looks, after.looks) !== 'gone'));
    const worse = 'error' in after
      ? [after.error]
      : [
          ...(after.tree !== put.tree ? ['the files in the VM were not the ones of the branch'] : []),
          ...(after.broke ? [after.broke] : []),
          ...compared!.worse,
          ...undone.map((c) => `the edit for ${c.name} no longer helped`),
          ...(compared!.pages.length || compared!.worse.length ? [] : ['no page could be measured the same way twice']),
        ];
    if (worse.length && batch.length === 1) back(batch, `with it, ${most(worse)}`);
    else if (worse.length) {
      const half = Math.ceil(batch.length / 2);
      waiting.push(batch.slice(half), batch.slice(0, half));
    } else if (left.length) {
      back(left, 'what it was made for was still there with it in');
      const rest = batch.filter((c) => !left.includes(c));
      if (rest.length) waiting.push(rest);
    } else kept = { changes: [...stand, ...batch], tree: put.tree, compared: compared! };
  }
  for (const list of waiting) back(list, signal?.aborted ? STOPPED : 'it was put in beside an edit that made a page worse, and no round was left to measure it without that one');

  const last = await steps.put(kept?.changes ?? []);
  const same = kept && !('error' in last) && last.tree === kept.tree;
  if (kept && !same) back(kept.changes, `it held, and could not be put on the branch again${'error' in last ? `: ${last.error}` : ''}`);
  if (!kept || !same) return { outcomes, pages: [], widths: [], told: [], rounds };
  for (const c of kept.changes) outcomes.set(c, { kept: true });
  return { outcomes, head: (last as { head: string }).head, pages: kept.compared.pages, widths: kept.compared.widths, told: kept.compared.told, rounds };
}
