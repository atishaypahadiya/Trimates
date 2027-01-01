import { ITTEN_LOOK, LOOK_SECONDS } from '../inspectors/itten.js';
import { type InspectorResult, type Located } from '../inspectors/types.js';
import { changesOf, commitMessage, readyOf } from '../run/change.js';
import { commitFiles } from '../run/commit-files.js';
import { type Baselines, type BranchProof, type Checked, compareControl, comparedSet, type Left, type ComparedSummary, leftToCheck, readChanges, routeChanges, summaryOf } from '../run/control.js';
import { designLoop, type DesignChange, type Measured } from '../run/design-fix.js';
import { type Looks, mendsPart } from '../run/design-looks.js';
import { TOKEN } from '../run/look-door.js';
import { probeRows } from '../run/live-proof.js';
import { judgeChecks } from '../run/project-checks.js';
import { applyReady } from '../run/ready.js';
import type { FixState, ProvedFinding, RunWorktree } from '../run/types.js';
import { commitRunWorktree, discardInRunWorktree, headOfRunWorktree, rebuildRunWorktree } from '../run/worktree.js';
import type { OnPages } from './app-pages.js';
import { checksOf, type Proving, shownAsOnMac, startedApp, tryCopy } from './on-copy.js';
import type { ToolContext } from './types.js';

// The pages' own words are in them, so each is made one line that a record can keep.
const MOST_BESIDE = 40;
const besideKept = (told: string[]) => [...told.slice(0, MOST_BESIDE).map((t) => t.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '?').slice(0, 600)), ...(told.length > MOST_BESIDE ? [`${told.length - MOST_BESIDE} more`] : [])];

export const PART_SAID = 'its edit stayed and mends a part: the places it is for were mended, and the rest is still open';

// Time for the browser to start and stop, beyond what Itten may take.
const LOOK_MORE_S = 30;

export type DesignToPut = {
  // The findings with ready edits, and the pages of the running app they were found on.
  findings: ProvedFinding[];
  pages: string[];
  script: string;
  look: (on: OnPages, signal: AbortSignal) => Promise<InspectorResult>;
  proving: Proving;
  // At the head the branch has without them.
  wt: RunWorktree;
  folder: string;
  rel: string;
  located: Located[];
  // How the app answered before any fix, so that an edit that changes an answer is seen.
  control?: { baselines: Baselines; left: Left[]; salt: string; examples: Map<string, Record<string, unknown>> };
  hide: (s: string) => string;
};
export type DesignPutIn = { fixes: Map<ProvedFinding, FixState>; head?: string; proof?: BranchProof; compared?: ComparedSummary; rounds: number };

export async function putDesignIn(o: DesignToPut, ctx: ToolContext): Promise<DesignPutIn> {
  const { proving, wt, folder, rel } = o;
  const opts = { home: ctx.home, signal: ctx.signal };
  const changes: (DesignChange & { findings: ProvedFinding[] })[] = changesOf(o.findings).map((at) => {
    const findings = at.map((i) => o.findings[i]!);
    return { name: findings[0]!.rule, findings };
  });
  const compared = o.control && comparedSet(o.control.baselines, o.control.left, o.control.examples, new Set());
  const control = compared?.targets.length ? compareControl(compared, o.control!.baselines, o.control!.salt) : undefined;
  type Ran = { broken: Set<string>; unsure: boolean; seen: Set<string>; checks?: Parameters<typeof judgeChecks>[1]; own?: Checked['own'] };
  const ran = new Map<string, Ran>();
  const reasons = new Map<string, string>();
  let copies = 0;
  let without: Ran | undefined;

  const measure = async (before?: Measured): Promise<Measured | { error: string }> => {
    let looks: Looks | undefined;
    let why: string | undefined;
    const copy = await tryCopy(proving, wt, folder, rel, before ? `design-${++copies}` : 'design-before', ctx, o.located, control, o.hide, undefined, undefined, {
      seconds: LOOK_SECONDS + LOOK_MORE_S,
      at: async (door, signal) => {
        proving.step?.(before ? 'measuring the pages with the design fixes' : 'measuring the pages without the design fixes');
        const at = await headOfRunWorktree(wt, opts);
        const top = rel ? `${rel}/` : '';
        const files = 'error' in at ? [] : (commitFiles(wt.path, at.head)?.files ?? []).flatMap((f) => (f.startsWith(top) ? [f.slice(top.length)] : []));
        const r = await o.look({ adapter: ITTEN_LOOK, path: o.script, url: door.url, send: { name: TOKEN, value: door.token }, folder, also: o.pages, files }, signal);
        looks = r.looks;
        why = r.error;
      },
    });
    if ('error' in copy) return copy;
    if (copy.lacking) return { error: `the app answered in the VM, but ${copy.lacking}` };
    const which = startedApp(proving, folder, rel, copy.seen);
    if (which) return { error: which };
    if (!looks?.[0].seen.length) return { error: why ?? copy.looked?.error ?? 'no page of it could be read' };
    const text = shownAsOnMac(folder, o.located, copy.report, ctx.env);
    const probed = probeRows(copy.report, (s) => text(o.hide(s)), copy.exit);
    const routes = control ? routeChanges(compared!, readChanges(copy.control)) : undefined;
    for (const b of routes?.broken ?? []) reasons.set(b.route, b.reason);
    const list = proving.checks?.list ?? [];
    const judged = before && list.length ? judgeChecks(list, without!.checks, copy.checks) : undefined;
    const now: Ran = {
      broken: new Set(routes?.broken.map((b) => b.route)),
      unsure: !routes || routes.unsure.length > 0 || Boolean(probed.gap),
      seen: new Set(probed.rows.filter((r) => r.outcome === 'seen').map((r) => `${r.rule} on ${r.route}`)),
      ...(copy.checks ? { checks: copy.checks } : {}),
      ...(before && proving.checks ? { own: list.length ? { passed: judged!.passed, unchecked: [...judged!.unchecked, ...proving.checks.left.map((l) => `${l}, not run`)] } : proving.checks.left.length ? { passed: 0, unchecked: proving.checks.left.map((l) => `${l}, not run`) } : { passed: 0, unchecked: [], none: true as const } } : {}),
    };
    if (!before) without = now;
    else ran.set(copy.tree, now);
    const route = before && [...now.broken].find((r) => !without!.broken.has(r));
    const found = before && [...now.seen].find((s) => !without!.seen.has(s));
    const broke = judged?.broken ?? (route ? reasons.get(route) : undefined) ?? (found ? `the security check saw ${found}, and did not without it` : undefined);
    return { looks, tree: copy.tree, ...(broke ? { broke } : {}) };
  };

  // Read before the first edit is in, since an edit may change what the project's checks are.
  if (control) proving.checks ??= checksOf(proving, wt, rel);
  const r = await designLoop(changes, {
    put: async (list) => {
      const made = await rebuildRunWorktree(wt, wt.head, [], opts);
      if ('error' in made) return made;
      const refused = new Map<DesignChange, string>();
      for (const c of list) {
        const put = applyReady(folder, readyOf(c.findings) ?? []);
        const done = 'refused' in put ? { error: put.refused } : await commitRunWorktree(wt, wt.head, commitMessage(...c.findings), opts);
        if ('commit' in done) continue;
        refused.set(c, 'error' in done ? `it does not fit the code with the other fixes: ${done.error}` : 'its edit changes nothing');
        const clean = await discardInRunWorktree(wt, opts);
        if ('error' in clean) return clean;
      }
      const at = await headOfRunWorktree(wt, opts);
      return 'error' in at ? at : { ...at, refused };
    },
    measure,
  }, ctx.signal);
  proving.step?.(undefined);

  const fixes = new Map<ProvedFinding, FixState>();
  const last = r.head ? await headOfRunWorktree(wt, { home: ctx.home }) : undefined;
  const held = last && !('error' in last) ? ran.get(last.tree) : undefined;
  const checked: Checked = { routes: [], answers: [], ...(held?.own ? { own: held.own } : {}), measured: { pages: r.pages, widths: r.widths, beside: besideKept(r.told) } };
  for (const c of changes) {
    const out = r.outcomes.get(c)!;
    const part = { ...checked, measured: { ...checked.measured!, part: true as const } };
    for (const f of c.findings) fixes.set(f, out.kept ? (mendsPart(f) ? { state: 'open', attempts: 0, reason: PART_SAID, part } : { state: 'fixed', checked }) : { state: 'open', attempts: 0, reason: `its edit was put back: ${out.reason}` });
  }
  return { fixes, rounds: r.rounds, ...(r.head ? { head: r.head, ...(compared && held && !held.unsure && !held.broken.size ? { compared: summaryOf(compared) } : {}), proof: !held || held.unsure ? 'not-reproved' : leftToCheck(checked) ? 'to-check' : 'proved' } : {}) };
}
