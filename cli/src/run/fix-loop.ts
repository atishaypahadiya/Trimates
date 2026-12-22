import type { Finding } from '../inspectors/types.js';
import { type Reproof, reproveLive } from './live-proof.js';

// The fresh VMs one fix run may start, the person's consent promises at most this many. A finding still seen
// after an attempt gets a strike, and after STRIKES it stays open.
export const MAX_VMS = 3;
export const STRIKES = 3;

export type FixOutcome = { state: 'fixed' } | { state: 'open'; attempts: number; reason: string; patches: string[] };

// What the loop does outside itself, each step on the run's checkout.
export type FixSteps = {
  // The coding agent, told to fix one finding in the checkout.
  agent(prompt: string): Promise<{ done: true } | { error: string }>;
  commit(message: string): Promise<{ commit: string } | { unchanged: true } | { error: string }>;
  // Whatever the last attempt left in the checkout, gone.
  discard(): Promise<{ discarded: true } | { error: string }>;
  // The run's base with keep on top, in order; a commit that no longer applies is dropped.
  rebuild(keep: string[]): Promise<{ head: string; tree: string; kept: string[]; dropped: string[] } | { error: string }>;
  // One commit kept as a patch outside the branch, where it was saved.
  savePatch(commit: string, name: string): Promise<{ path: string } | { error: string }>;
  // The checkout's HEAD in a fresh VM: Kerckhoffs' live report on it, and the tree it ran on.
  reprove(): Promise<{ report: string; exit: number | null; tree: string } | { error: string }>;
  tell(phase: 'fix' | 'reprove'): void;
};

export type FixResult = {
  outcomes: FixOutcome[];
  // The checkout's last commit when a fix held, and whether a VM ran on exactly its files.
  head?: string;
  proved: boolean;
  vms: number;
  notes: string[];
};

const where = (f: Finding) => (/^[A-Z]+ \//.test(f.file) ? `on ${f.file}` : `in ${f.file}${f.line ? `:${f.line}` : ''}`);

export const commitMessage = (f: Finding) => `Fix ${f.rule} ${where(f)}`;

export function fixPrompt(f: Finding, before?: string): string {
  return [
    'Fix one security finding in this project, which Kerckhoffs found and proved on a running copy of it.',
    '',
    `Check: ${f.rule}`,
    `Where: ${where(f).replace(/^(on|in) /, '')}`,
    `Severity: ${f.severity}`,
    `What Kerckhoffs says: ${f.message}`,
    ...(before ? ['', `An earlier attempt did not hold: ${before}. Try another way.`] : []),
    '',
    'Make the smallest change in this folder that fixes this one finding where the app handles it, so a request to the running app no longer shows it. Edit files only: you cannot run commands. Do not change tests, checks or config only to hide the finding, and do not touch anything unrelated.',
  ].join('\n');
}

type Target = { finding: Finding; state: 'open' | 'pending' | 'held'; strikes: number; commit?: string; last?: string; patches: string[] };

// Proved findings, fixed by the agent one at a time and reproved together, one VM a round. before is the
// live report that proved them; text cleans what the VM wrote, as the proof did.
export async function fixLoop(findings: Finding[], before: string, text: (s: string) => string, steps: FixSteps, signal?: AbortSignal): Promise<FixResult> {
  const targets: Target[] = findings.map((finding) => ({ finding, state: 'open', strikes: 0, patches: [] }));
  const notes: string[] = [];
  // The targets whose commits are on the checkout, in the order they were made.
  let chain: Target[] = [];
  let head: string | undefined;
  let tree: string | undefined;
  // The trees a VM ran on with no kept fix seen live, so a rebuild that lands on one needs no VM again.
  const proved = new Set<string>();
  let vms = 0;
  const result = (extra: string[] = []): FixResult => {
    const outcomes = targets.map((t): FixOutcome => (t.state === 'held' ? { state: 'fixed' } : { state: 'open', attempts: t.strikes, reason: t.last ?? 'it was not tried', patches: t.patches }));
    const held = chain.some((t) => t.state === 'held') && head !== undefined;
    const whole = held && tree !== undefined && proved.has(tree);
    const unsure = held && !whole ? [`Each fix kept was seen to hold, but not reproved together once the attempts that failed were taken out${vms >= MAX_VMS ? `: the run had used its ${MAX_VMS} VMs` : ''}.`] : [];
    const said = [...notes, ...extra, ...unsure];
    return { outcomes, ...(held ? { head } : {}), proved: whole, vms, notes: said };
  };

  const giveUp = async (t: Target, reason: string, label: string) => {
    t.strikes++;
    t.last = reason;
    t.state = 'open';
    if (!t.commit) return;
    const saved = await steps.savePatch(t.commit, `${t.finding.rule}-${label}`);
    if ('path' in saved) t.patches.push(saved.path);
    else notes.push(`An attempt at ${t.finding.rule} could not be kept as a patch: ${saved.error}`);
    t.commit = undefined;
  };
  // The checkout rebuilt from the fixes that held, when an attempt on it did not.
  const settle = async (label: string): Promise<string | undefined> => {
    if (chain.every((t) => t.state === 'held')) return undefined;
    const keep = chain.filter((t) => t.state === 'held');
    const r = await steps.rebuild(keep.map((t) => t.commit!));
    if ('error' in r) return r.error;
    let k = 0;
    for (const t of keep) {
      if (r.dropped.includes(t.commit!)) await giveUp(t, 'its change no longer applied once an attempt that did not hold was taken out', label);
      else t.commit = r.kept[k++];
    }
    chain = keep.filter((t) => t.state === 'held');
    head = chain.length ? r.head : undefined;
    tree = r.tree;
    return undefined;
  };
  const reprove = async (): Promise<{ proofs: Reproof[]; tree: string } | { error: string }> => {
    steps.tell('reprove');
    vms++;
    const again = await steps.reprove();
    if ('error' in again) return again;
    const proofs = reproveLive(before, again.report, again.exit, findings, text);
    return 'error' in proofs ? proofs : { proofs, tree: again.tree };
  };
  const proofOf = (proofs: Reproof[], t: Target) => proofs[targets.indexOf(t)]!;

  for (let round = 1; vms < MAX_VMS && !signal?.aborted; round++) {
    const open = targets.filter((t) => t.state === 'open' && t.strikes < STRIKES);
    if (!open.length) break;
    steps.tell('fix');
    for (const t of open) {
      if (signal?.aborted) break;
      const ran = await steps.agent(fixPrompt(t.finding, t.last));
      const made = 'error' in ran ? ran : await steps.commit(commitMessage(t.finding));
      if ('commit' in made) {
        t.state = 'pending';
        t.commit = made.commit;
        chain.push(t);
        head = made.commit;
        tree = undefined;
        continue;
      }
      await giveUp(t, 'error' in made ? made.error : 'the agent changed nothing', `${round}`);
      const back = await steps.discard();
      if ('error' in back) return result([`The checkout could not be put back after an attempt: ${back.error}`]);
    }
    const pending = chain.filter((t) => t.state === 'pending');
    if (signal?.aborted) break;
    if (!pending.length) continue;
    const r = await reprove();
    if ('error' in r) {
      notes.push(`Round ${round} could not be reproved: ${r.error}`);
      for (const t of pending) await giveUp(t, `it could not be reproved: ${r.error}`, `${round}`);
    } else {
      // A fix proved in an earlier round and seen live again was undone by one of this round's attempts.
      const undone = chain.filter((t) => t.state === 'held' && proofOf(r.proofs, t).state === 'still');
      if (undone.length) {
        const rules = undone.map((t) => t.finding.rule).join(', ');
        for (const t of pending) await giveUp(t, `it was tried together with a change that undid the fix for ${rules}`, `${round}`);
      } else {
        proved.add(r.tree);
        tree = r.tree;
        for (const t of pending) {
          const p = proofOf(r.proofs, t);
          if (p.state === 'fixed') t.state = 'held';
          else await giveUp(t, p.reason, `${round}`);
        }
      }
    }
    const failed = await settle(`${round}`);
    if (failed) return result([`The fixes could not be put together: ${failed}`]);
  }

  // What was stopped halfway is not kept: only what a VM saw hold.
  const unproved = chain.filter((t) => t.state === 'pending');
  if (unproved.length) {
    for (const t of unproved) await giveUp(t, 'the run was stopped before it could be reproved', 'stopped');
    const failed = await settle('stopped');
    if (failed) return result([`The fixes could not be put together: ${failed}`]);
  }
  // Taking out an attempt that did not hold leaves files no VM ran on: one more, if the budget allows.
  if (chain.length && tree !== undefined && !proved.has(tree) && vms < MAX_VMS && !signal?.aborted) {
    const r = await reprove();
    if ('error' in r) notes.push(`The fixes kept could not be reproved together: ${r.error}`);
    else {
      const undone = chain.filter((t) => proofOf(r.proofs, t).state === 'still');
      if (!undone.length) proved.add(r.tree);
      for (const t of undone) await giveUp(t, `it did not hold once the attempts that failed were taken out: ${(proofOf(r.proofs, t) as { reason: string }).reason}`, 'last');
      const failed = await settle('last');
      if (failed) return result([`The fixes could not be put together: ${failed}`]);
    }
  }
  return result();
}
