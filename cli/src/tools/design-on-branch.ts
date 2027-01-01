import { ITTEN_LOOK, LOOK_SECONDS } from '../inspectors/itten.js';
import { type Finding, type InspectorResult, type Located, type ToldEdit } from '../inspectors/types.js';
import { changesOf, commitMessage, offerMessage, readyOf } from '../run/change.js';
import { commitFiles } from '../run/commit-files.js';
import { type Baselines, type BranchProof, type Checked, compareControl, comparedSet, didOf, type Left, type ComparedSummary, leftToCheck, readChanges, routeChanges, summaryOf, writerOf, writtenSaid } from '../run/control.js';
import { inOneLine, refusedEdit } from '../run/design-edit.js';
import { designLoop, type DesignChange, type Measured, MODEL_TRIES, type Wrote } from '../run/design-fix.js';
import { awayIn, awaySaid, type Looks, mendsPart } from '../run/design-looks.js';
import { designPrompt } from '../run/design-prompt.js';
import { DECLINES } from '../run/fix-loop.js';
import { TOKEN } from '../run/look-door.js';
import { probeRows } from '../run/live-proof.js';
import { judgeChecks } from '../run/project-checks.js';
import { applyReady } from '../run/ready.js';
import type { VmRequest } from '../run/vm.js';
import type { FixState, ProvedFinding, RunWorktree } from '../run/types.js';
import { changedSince, commitRunWorktree, discardInRunWorktree, headOfRunWorktree, rebuildRunWorktree } from '../run/worktree.js';
import type { OnPages } from './app-pages.js';
import { askFixer, type Fixer } from './ask-fixer.js';
import { checksOf, type Proof, type Proving, shownAsOnMac, startedApp, tryCopy } from './on-copy.js';
import type { ToolContext } from './types.js';

// The pages' own words are in them, so each is made one line that a record can keep.
const MOST_BESIDE = 40;
const besideKept = (told: string[]) => [...told.slice(0, MOST_BESIDE).map((t) => t.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '?').slice(0, 600)), ...(told.length > MOST_BESIDE ? [`${told.length - MOST_BESIDE} more`] : [])];

export const PART_SAID = 'its edit stayed and mends a part: the places it is for were mended, and the rest is still open';

const seenIn = (rows: ReturnType<typeof probeRows>['rows']) => new Set(rows.filter((r) => r.outcome === 'seen').map((r) => `${r.rule} on ${r.route}`));

// Time for the browser to start and stop, beyond what Itten may take.
const LOOK_MORE_S = 30;
const ALLOWANCE_MOST_S = 90;

export type DesignToPut = {
  // The findings with ready edits, and the pages of the running app they were found on.
  findings: ProvedFinding[];
  // Those of them that stand there on the person's word.
  taken?: ReadonlySet<ProvedFinding>;
  // Those without an edit that a model can write one for, the most visible first, and who is asked.
  open?: { findings: ProvedFinding[]; fixing: Fixer; project: string };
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
  // The pages as the VM that proved the app showed them, which holds while the branch has nothing on top of what it ran.
  proof?: { seen: PagesSeen; report: string } & NonNullable<Proof['ran']>;
};
export type DesignPutIn = { fixes: Map<ProvedFinding, FixState>; head?: string; proof?: BranchProof; compared?: ComparedSummary; rounds: number; by: { model: boolean; edits: boolean } };

export type PagesSeen = { looks?: Looks; error?: string };
// Has the app's pages read while a VM runs it. What came of it goes into seen, since a VM's result says only whether it was done.
export function readingPages(o: Pick<DesignToPut, 'look' | 'pages' | 'script' | 'wt' | 'folder' | 'rel' | 'proving'>, what: string, seen: PagesSeen, ctx: ToolContext): NonNullable<VmRequest['look']> {
  const top = o.rel ? `${o.rel}/` : '';
  return {
    seconds: LOOK_SECONDS + LOOK_MORE_S,
    at: async (door, signal) => {
      const began = Date.now();
      o.proving.step?.(what);
      const at = await headOfRunWorktree(o.wt, { home: ctx.home, signal: ctx.signal });
      const files = 'error' in at ? [] : (commitFiles(o.wt.path, at.head)?.files ?? []).flatMap((f) => (f.startsWith(top) ? [f.slice(top.length)] : []));
      const r = await o.look({ adapter: ITTEN_LOOK, path: o.script, url: door.url, send: { name: TOKEN, value: door.token }, folder: o.folder, also: o.pages, files }, signal);
      seen.looks = r.looks;
      seen.error = r.error;
      // The VM is held open no longer than for the look.
      const wait = Math.min(r.allowance?.seconds ?? 0, ALLOWANCE_MOST_S, LOOK_SECONDS + LOOK_MORE_S - (Date.now() - began) / 1000);
      if (wait <= 0 || signal.aborted) return;
      // The security check in the same VM would otherwise be turned away for what the look asked.
      o.proving.step?.('waiting until the app takes requests again');
      await new Promise<void>((done) => {
        const end = () => (clearTimeout(timer), signal.removeEventListener('abort', end), done());
        const timer = setTimeout(end, wait * 1000);
        signal.addEventListener('abort', end);
      });
    },
  };
}
export const WITHOUT = 'measuring the pages without the design fixes';

export async function putDesignIn(o: DesignToPut, ctx: ToolContext): Promise<DesignPutIn> {
  const { proving, wt, folder, rel } = o;
  const opts = { home: ctx.home, signal: ctx.signal };
  const top = rel ? `${rel}/` : '';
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
  let fromProof = false;

  const measure = async (before?: Measured, own = false): Promise<Measured | { error: string }> => {
    if (!before && !own && o.proof) {
      const at = await headOfRunWorktree(wt, opts);
      if (!('error' in at) && at.tree === o.proof.tree) {
        if (!o.proof.seen.looks?.[0].seen.length) return { error: o.proof.seen.error ?? o.proof.looked?.error ?? 'no page of it could be read' };
        fromProof = true;
        const text = shownAsOnMac(folder, o.located, o.proof.report, ctx.env);
        const probed = probeRows(o.proof.report, (s) => text(o.hide(s)), o.proof.exit);
        without = { broken: new Set(), unsure: Boolean(probed.gap), seen: seenIn(probed.rows), ...(o.proof.checks ? { checks: o.proof.checks } : {}) };
        return { looks: o.proof.seen.looks!, tree: o.proof.tree };
      }
    }
    const seen: PagesSeen = {};
    const copy = await tryCopy(proving, wt, folder, rel, before ? `design-${++copies}` : 'design-before', ctx, o.located, control, o.hide, undefined, undefined, readingPages(o, before ? 'measuring the pages with the design fixes' : WITHOUT, seen, ctx));
    if ('error' in copy) return copy;
    if (copy.lacking) return { error: `the app answered in the VM, but ${copy.lacking}` };
    const which = startedApp(proving, folder, rel, copy.seen);
    if (which) return { error: which };
    const { looks } = seen;
    const away = awayIn(...(looks ?? []));
    // With an edit in, the loop says itself that such a page was not measured.
    if (!looks?.[0].seen.length && !(before && away.length)) return { error: seen.error ?? (away.length ? awaySaid(away, 'without it') : undefined) ?? copy.looked?.error ?? 'no page of it could be read' };
    const text = shownAsOnMac(folder, o.located, copy.report, ctx.env);
    const probed = probeRows(copy.report, (s) => text(o.hide(s)), copy.exit);
    const routes = control ? routeChanges(compared!, readChanges(copy.control)) : undefined;
    for (const b of routes?.broken ?? []) reasons.set(b.route, b.reason);
    const list = proving.checks?.list ?? [];
    const judge = () => (before && list.length ? judgeChecks(list, without!.checks, copy.checks) : undefined);
    const ownOf = (judged = judge()): Pick<Ran, 'own'> => (before && proving.checks ? { own: list.length ? { passed: judged!.passed, unchecked: [...judged!.unchecked, ...proving.checks.left.map((l) => `${l}, not run`)] } : proving.checks.left.length ? { passed: 0, unchecked: proving.checks.left.map((l) => `${l}, not run`) } : { passed: 0, unchecked: [], none: true as const } } : {});
    const now: Ran = {
      broken: new Set(routes?.broken.map((b) => b.route)),
      unsure: !routes || routes.unsure.length > 0 || Boolean(probed.gap),
      seen: seenIn(probed.rows),
      ...(copy.checks ? { checks: copy.checks } : {}),
    };
    if (!before) without = now;
    const wentWrong = (): string | undefined => {
      if (!before) return undefined;
      const route = [...now.broken].find((r) => !without!.broken.has(r));
      const found = [...now.seen].find((s) => !without!.seen.has(s));
      return judge()?.broken ?? (route ? reasons.get(route) : undefined) ?? (found ? `the security check saw ${found}, and did not without it` : undefined);
    };
    let broke = wentWrong();
    // The VM that proved answered other requests first than one that only measures, so an edit is blamed only beside a VM like its own.
    if (broke && fromProof) {
      fromProof = false;
      const back = await rebuildRunWorktree(wt, wt.head, [], opts);
      if (!('error' in back) && !('error' in (await measure(undefined, true)))) broke = wentWrong();
    }
    if (before) ran.set(copy.tree, { ...now, ...ownOf() });
    return { looks: looks!, tree: copy.tree, ...(broke ? { broke } : {}) };
  };

  const commits = new Map<DesignChange, string>();
  const did = new Map<Finding, ToldEdit>();
  const write = async (found: Finding, retry?: string): Promise<Wrote> => {
    const { fixing, project } = o.open!;
    const failed = (reason: string, more: Partial<Extract<Wrote, { reason: string }>> = {}): Wrote => ({ reason, retry: 'it ended before an edit was written', ...more });
    const stand = await headOfRunWorktree(wt, opts);
    if ('error' in stand) return failed(stand.error, { last: true });
    const was = commitFiles(wt.path, stand.head);
    if (!was) return failed('git could not give the code of the branch', { last: true });
    const files = was.files.filter((f) => f.startsWith(top));
    was.load(files.filter((f) => /\.(?:css|scss|less|html|[cm]?[jt]sx?|vue|svelte|astro|ejs|hbs|erb|pug|json|ya?ml)$/i.test(f)));
    // Trimates' own file tools name a file from the checkout's top, a coding agent from the folder it runs in.
    const prompt = designPrompt({ finding: found, files: files.map((f) => f.slice(top.length)), read: (f) => was.read(top + f), clean: o.hide, prefix: fixing.agent === 'own' ? top : '', ...(retry ? { retry } : {}) });
    proving.step?.(`${fixing.name} writes an edit for ${found.rule}`);
    const ran = await askFixer({ fixing, checkout: wt.path, folder, project, hideText: o.hide, prompt, doing: `fixing ${found.rule}${retry === undefined ? '' : `, try ${MODEL_TRIES}`}`, partly: true }, ctx);
    const back = async (w: Wrote): Promise<Wrote> => {
      const clean = await discardInRunWorktree(wt, opts);
      return 'error' in clean ? failed(clean.error, { stop: true }) : w;
    };
    if ('error' in ran) return back(failed(ran.error, 'stop' in ran && ran.stop ? { stop: true } : 'refused' in ran && ran.refused ? { last: true } : {}));
    const made = await commitRunWorktree(wt, wt.head, `${commitMessage(found)}\n\n${writtenSaid(writerOf(fixing.name))}`, opts);
    if ('unchanged' in made) {
      const said = 'said' in ran ? ran.said : undefined;
      return back(said && DECLINES.test(said) ? failed(`it would not: "${said}"`, { last: true }) : failed('it changed nothing', { retry: 'it changed no file' }));
    }
    if ('error' in made) return back(failed(made.error, { retry: 'it changed a file that may not change', wrote: true }));
    const changed = await changedSince(wt, stand.head, opts);
    const now = commitFiles(wt.path, made.commit);
    if ('error' in changed || !now) return failed('git could not say what it changed', { last: true });
    const no = refusedEdit({ changed: changed.files, files, was: was.read, now: now.read, sizes: found.work!.sizes, rule: found.rule });
    if (no) return { ...no, wrote: true };
    const change: DesignChange = { name: found.rule, findings: [found] };
    commits.set(change, made.commit);
    const [only, ...others] = changed.files;
    const line = only && !others.length ? inOneLine(only.slice(top.length), was.read(only) ?? '', now.read(only) ?? '') : undefined;
    if (line) did.set(found, { ...line, from: o.hide(line.from), to: o.hide(line.to) });
    return { change };
  };

  // Read before the first edit is in, since an edit may change what the project's checks are.
  if (control) proving.checks ??= checksOf(proving, wt, rel);
  const r = await designLoop(changes, {
    put: async (list) => {
      const made = await rebuildRunWorktree(wt, wt.head, [], opts);
      if ('error' in made) return made;
      const refused = new Map<DesignChange, string>();
      for (const c of list) {
        const commit = commits.get(c);
        if (commit) {
          const at = await headOfRunWorktree(wt, opts);
          if ('error' in at) return at;
          const picked = await rebuildRunWorktree(wt, at.head, [commit], opts);
          if ('error' in picked) return picked;
          if (picked.dropped.length) refused.set(c, 'it does not fit the code with the other fixes');
          continue;
        }
        const put = applyReady(folder, readyOf(c.findings) ?? []);
        const done = 'refused' in put ? { error: put.refused } : await commitRunWorktree(wt, wt.head, (c.findings.some((f) => o.taken?.has(f as ProvedFinding)) ? offerMessage : commitMessage)(...c.findings), opts);
        if ('commit' in done) continue;
        refused.set(c, 'error' in done ? `it does not fit the code with the other fixes: ${done.error}` : 'its edit changes nothing');
        const clean = await discardInRunWorktree(wt, opts);
        if ('error' in clean) return clean;
      }
      const at = await headOfRunWorktree(wt, opts);
      return 'error' in at ? at : { ...at, refused };
    },
    measure,
    ...(o.open ? { write } : {}),
  }, ctx.signal, o.open?.findings);
  proving.step?.(undefined);

  const fixes = new Map<ProvedFinding, FixState>();
  const last = r.head ? await headOfRunWorktree(wt, { home: ctx.home }) : undefined;
  const held = last && !('error' in last) ? ran.get(last.tree) : undefined;
  const checked: Checked = { routes: [], answers: [], ...(held?.own ? { own: held.own } : {}), measured: { pages: r.pages, widths: r.widths, beside: besideKept(r.told) } };
  for (const c of changes) {
    const out = r.outcomes.get(c)!;
    for (const f of c.findings) {
      const measured = { ...checked.measured!, ...(f.design?.places ? { places: f.design.places } : {}) };
      const part = { ...checked, measured: { ...measured, part: true as const } };
      fixes.set(f, out.kept ? (mendsPart(f) ? { state: 'open', attempts: 0, reason: PART_SAID, part } : { state: 'fixed', checked: { ...checked, measured } }) : { state: 'open', attempts: 0, reason: `its edit was put back: ${out.reason}` });
    }
  }
  const name = o.open && o.open.fixing.name;
  for (const f of o.open?.findings ?? []) {
    const out = r.points.get(f)!;
    const said = didOf(did.get(f));
    if (out.kept) fixes.set(f, { state: 'fixed', checked: out.settled ? checked : { ...checked, measured: { ...checked.measured!, by: writerOf(name!), ...(said ? { did: said } : {}) } } });
    else fixes.set(f, { state: 'open', attempts: out.tries, reason: !out.tries ? out.reason : !out.wrote ? `${name} wrote no edit for it: ${out.reason}` : out.tries > 1 ? `${name} tried twice, and its last edit was put back: ${out.reason}` : `${name}'s edit was put back: ${out.reason}` });
  }
  const model = [...r.points.values()].some((p) => p.kept && !p.settled);
  const edits = [...r.outcomes.values()].some((p) => p.kept);
  return { fixes, by: { model, edits }, rounds: r.rounds, ...(r.head ? { head: r.head, ...(compared && held && !held.unsure && !held.broken.size ? { compared: summaryOf(compared) } : {}), proof: !held || held.unsure ? 'not-reproved' : leftToCheck(checked) ? 'to-check' : 'proved' } : {}) };
}
