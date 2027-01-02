import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { SECRET_CHECKS } from '../inspectors/kerckhoffs.js';
import type { Located } from '../inspectors/types.js';
import { accountsFor, accountsIn } from '../run/accounts.js';
import { commitFiles, type CommitFiles } from '../run/commit-files.js';
import { oneOf, type Stood } from '../run/one-of.js';
import { type Reading, type ReadFinding, readingOf, tallyKey } from '../run/fix-loop.js';
import type { Judge } from '../run/held.js';
import type { HandedFinding } from '../run/handed.js';
import { INSPECTORS } from '../ui/theme.js';
import { isCheck, isFile, isLockPath, keepsAll, type Lock, LOCK_FILE, lockedPlan, type LockPlan, lockText, readLock, type ReadLock, SAYS_SUBJECT, type Try, withLines, WHO_NEEDS } from '../run/lock.js';
import { type Plan, type PlanResult, readPlans } from '../run/plan.js';
import type { RecordChange } from '../run/record.js';
import type { RunWorktree } from '../run/types.js';
import { unreadBars, type Unreads, unreadWords } from '../run/unread.js';
import { changedSince, rebuildRunWorktree, sealRunWorktree } from '../run/worktree.js';
import { appFolderOf, appFoldersOf, heldOf, names, type Proving, startedApp, tryCopy } from './on-copy.js';
import { asData, foldName } from './paths.js';
import type { ToolContext } from './types.js';

// As many as the VM takes at once (vmrun/guest/plan.mjs).
const MAX_TRIES = 12;

type Reader = Try['by'];
type Mend = RecordChange['mends'][number];
type Asked = {
  wt: RunWorktree;
  base: string;
  head: string;
  // The inspected folder, in the checkout and from the top of the repository.
  folder: string;
  // The same folder as the person has it. What is there and not in the commit would be lost in a merge, as git writes over
  // an ignored file without a word.
  own: string;
  rel: string;
  chain: string[];
  changes: RecordChange[];
  // What the tools that read code said of the commit before any fix, and what they say of the checkout as it stands.
  first: Reading;
  readAgain: (by: Reader[]) => Promise<{ found: ReadFinding[]; partial?: string; unread?: Unreads; reports: Map<string, Judge> } | { error: string }>;
  provings: Proving[];
  handed: HandedFinding[];
  routes: string[];
  located: Located[];
  hide: (s: string) => string;
  ctx: ToolContext;
};
export type LocksPut = { head: string; moved: Map<string, string>; changes: RecordChange[]; notes: string[] };

// all: what was read before any fix, where m comes from. A handed plan that does not say which of two it is for goes to neither.
export const planOf = (m: Mend, handed: HandedFinding[], all: Stood[]): LockPlan | undefined => oneOf(handed.filter((h) => !h.print || !m.print || h.print === m.print), m, all)?.plan;

// Each fix that held gets its lock, in its own commit, once the lock was seen to tell the code without the fix from the code
// with it. Whatever stands in the way costs the lock, and never the fix.
export async function lockFixes(o: Asked): Promise<LocksPut> {
  const same = (...notes: string[]): LocksPut => ({ head: o.head, moved: new Map(), changes: o.changes, notes });
  const open = o.changes.filter((c) => c.held && c.commit && !c.lock && o.chain.includes(c.commit));
  if (!open.length) return same();
  const opts = { home: o.ctx.home, signal: o.ctx.signal };
  // A lock this run did not write was judged by nobody. One carried from the run it continues was.
  const room = await roomForLocks(o, o.changes.some((c) => c.lock));
  if ('why' in room) return same(room.why);
  const { path, files, had } = room;

  const read = await readLocks(open, o);
  const tried = await tryLocks(open, had?.tries ?? [], o);
  const changes = o.changes.map((c) => {
    const [r, t] = [read.get(c), tried.said.get(c)];
    return r !== undefined || t !== undefined ? { ...c, lock: { ...(r !== undefined ? { read: r.said } : {}), ...(t !== undefined ? { try: t } : {}) } } : c;
  });
  const refused = open.flatMap((c) => (typeof tried.said.get(c) === 'string' ? [`The requests that showed ${c.mends[0]!.rule} were not kept as a lock: ${tried.said.get(c)}. The fix stays.`] : []));
  const more = new Map<string, Lock>();
  for (const c of open) {
    const [reads, tries] = [read.get(c)?.locks ?? [], tried.tries.get(c) ?? []];
    const at = more.get(c.commit!) ?? { read: [], tries: [] };
    if (reads.length || tries.length) more.set(c.commit!, { read: [...at.read, ...reads], tries: [...at.tries, ...tries] });
  }
  const back = async () => {
    const r = await rebuildRunWorktree(o.wt, o.head, [], opts);
    return 'error' in r ? ` The run's checkout could not be put back either: ${r.error}.` : '';
  };
  if (!more.size) return { ...same(...refused, ...(tried.moved ? [await back()].filter(Boolean) : [])), changes };

  const { says, untracked } = saysIn(files, o);
  const sealed = await sealRunWorktree(
    o.wt,
    o.base,
    o.chain.map((commit) => ({
      commit,
      add: (file): Record<string, string> => {
        const add = more.get(commit);
        if (!add) return {};
        const was = file(path);
        // Read strictly above, and written by nobody else since.
        return { [path]: lockText(was === undefined ? undefined : (JSON.parse(was) as Lock), add) };
      },
    })),
    says.length ? { message: SAYS_SUBJECT, add: (file) => Object.fromEntries(says.flatMap((p) => [[p, withLines(file(p))!]])) } : undefined,
    opts,
  );
  const whole = 'error' in sealed ? undefined : await readLock(commitFiles(o.wt.path, sealed.head)?.read(path) ?? '');
  if ('error' in sealed || !whole || 'wrong' in whole || !keepsAll(had, whole.lock)) {
    const why = 'error' in sealed ? sealed.error : whole && 'wrong' in whole ? `the file came out wrong: ${whole.wrong}` : 'a lock that was there would have been lost';
    const lost = (l: NonNullable<RecordChange['lock']>) => ({ ...(l.read !== undefined ? { read: l.read === true ? why : l.read } : {}), ...(l.try !== undefined ? { try: l.try === true ? why : l.try } : {}) });
    return { ...same(...refused, `No lock was written: ${why}. The fixes stay as they were.${await back()}`), changes: changes.map((c) => (c.lock && open.some((x) => x.commit === c.commit) ? { ...c, lock: lost(c.lock) } : c)) };
  }
  const moved = new Map(o.chain.map((c, i) => [c, sealed.kept[i]!]));
  const kept = [...more.values()];
  const said = [...new Set(kept.flatMap((l) => [...l.read.map((r) => `${r.check} in ${r.file}`), ...l.tries.map((t) => `the requests that showed ${t.check}`)]))];
  return {
    head: sealed.head,
    moved,
    changes: changes.map((c) => (c.commit && moved.has(c.commit) ? { ...c, commit: moved.get(c.commit)! } : c)),
    notes: [`Trimates wrote ${said.length === 1 ? 'a lock' : 'locks'} into ${path}, in the commit of the fix it belongs to, so that the mistake is seen if it comes back: ${names(said)}. The file was added after the last VM ran. ${WHO_NEEDS}${says.length ? ` The last commit of the branch says in ${names(says)} how to check them; the user can leave that commit out.` : ''}`, ...(untracked ? [`Nothing was added to ${untracked}, since one is in the folder and not in the commit.`] : []), ...refused],
  };
}

// Where the lock file goes and what it holds already, or why nothing is to be written there. carried: whether one that
// changed since base may be this run's own.
export async function roomForLocks(o: Pick<Asked, 'wt' | 'base' | 'head' | 'own' | 'rel' | 'ctx'>, carried: boolean): Promise<{ path: string; files: CommitFiles; had?: Lock } | { why: string }> {
  const path = o.rel ? `${o.rel}/${LOCK_FILE}` : LOCK_FILE;
  const opts = { home: o.ctx.home, signal: o.ctx.signal };
  const not = (why: string) => ({ why });
  const touched = await changedSince(o.wt, o.base, opts);
  const own = 'error' in touched ? undefined : touched.files.find((f) => isLockPath(f) && !(carried && f === path));
  if ('error' in touched || own !== undefined) return not(`No lock was written: ${'error' in touched ? touched.error : `a fix changed ${asData(own!)} itself`}.`);
  // By its exact path in the commit: the file system could open another file under this name.
  const files = commitFiles(o.wt.path, o.head);
  const near = files?.files.find((f) => f !== path && `${foldName(f)}/`.startsWith(`${foldName(path)}/`));
  if (!files || near !== undefined) return not(`No lock was written: ${near === undefined ? 'git could not give the files of the commit' : `${asData(near)} stands where ${path} goes`}.`);
  if (!files.files.includes(path) && lstatSync(join(o.own, LOCK_FILE), { throwIfNoEntry: false })) return not(`No lock was written: ${path} is in the folder and not in the commit.`);
  const there = files.files.includes(path) ? (files.read(path) ?? 'unread') : undefined;
  const had = there === undefined ? undefined : there === 'unread' ? { wrong: 'git could not give it' } : await readLock(there);
  if (had && 'wrong' in had) return not(`${path} is wrong: ${had.wrong}. No lock was written, and the file was left as it is.`);
  return { path, files, ...(had ? { had: had.lock } : {}) };
}

// Where other coding agents are told of the locks: AGENTS.md, made where there is none, and a CLAUDE.md only where the
// commit has one.
export function saysIn(files: CommitFiles, o: Pick<Asked, 'rel' | 'folder' | 'own'>): { says: string[]; untracked?: string } {
  const top = o.rel ? `${o.rel}/` : '';
  let untracked: string | undefined;
  const says = ['AGENTS.md', 'CLAUDE.md'].flatMap((name) => {
    const there = files.files.find((f) => f.startsWith(top) && foldName(f.slice(top.length)) === foldName(name));
    if (there === undefined) {
      if (name !== 'AGENTS.md' || lstatSync(join(o.folder, name), { throwIfNoEntry: false })) return [];
      if (!lstatSync(join(o.own, name), { throwIfNoEntry: false })) return [top + name];
      untracked = top + name;
      return [];
    }
    const text = files.read(there);
    return text !== undefined && withLines(text) !== undefined ? [there] : [];
  });
  return { says, ...(untracked ? { untracked } : {}) };
}

type ReadSaid = { said: true | string; locks: ReadLock[] };
async function readLocks(open: RecordChange[], o: Asked): Promise<Map<RecordChange, ReadSaid>> {
  const isReader = (m: Mend): m is Mend & { inspector: Reader } => m.inspector === 'kerckhoffs' || m.inspector === 'erlang';
  const cannot = (m: Mend): string | undefined => {
    if (!isReader(m)) return 'it was found on the page, not in the code';
    if (SECRET_CHECKS.has(m.rule)) return 'the secret is still in the history of the repository';
    if (!isCheck(m.rule) || !isFile(m.file) || !o.first.found.has(tallyKey(m))) return `Trimates did not find it in a file by reading the code before the fix`;
    return undefined;
  };
  const by = [...new Set(open.flatMap((c) => c.mends.filter((m) => !cannot(m)).map((m) => m.inspector as Reader)))];
  const again = by.length ? await o.readAgain(by) : undefined;
  const found = again && 'found' in again ? again.found : undefined;
  const after = found && readingOf(found);
  const judge = (m: Mend): string | undefined => {
    const why = cannot(m);
    if (why) return why;
    if (!again || 'error' in again) return `the code could not be read again: ${again?.error ?? 'nothing read it'}`;
    const bars = again.partial === undefined ? undefined : unreadBars(again.unread, m.inspector, SECRET_CHECKS.has(m.rule));
    if (bars !== undefined) return `only part of the code was read again: ${again.partial}; ${bars}`;
    const held = again.reports.get(m.inspector)?.({ check: m.rule, file: m.file });
    if (held?.state === 'broken') return 'Trimates still reports this check in that file after the fix';
    // A check that did not run finds nothing, which is no sign of a fix.
    if (held?.state !== 'holds' || [...after!.silent].some(([k, n]) => k.startsWith(`${m.inspector}\u0000`) && n > (o.first.silent.get(k) ?? 0))) return 'Trimates did not judge all of the code after the fix';
    return undefined;
  };
  return new Map(
    open.map((c) => {
      const each = c.mends.map((m) => ({ m, why: judge(m) }));
      const locks = each.flatMap(({ m, why }) => {
        if (why) return [];
        const unread = unreadWords(again && 'found' in again ? again.unread : undefined, m.inspector);
        return [{ by: m.inspector as Reader, check: m.rule, file: m.file, ...(unread.length ? { unread } : {}) }];
      });
      const why = each.find((e) => e.why)?.why;
      return [c, { locks, said: !why ? true : locks.length ? `${locks.length} of ${each.length} were locked: ${why}` : why }];
    }),
  );
}

type Candidate = { change: RecordChange; mend: Mend; plan: LockPlan };
async function tryLocks(open: RecordChange[], there: Try[], o: Asked): Promise<{ said: Map<RecordChange, true | string>; tries: Map<RecordChange, Try[]>; moved: boolean }> {
  const said = new Map<RecordChange, true | string>();
  const tries = new Map<RecordChange, Try[]>();
  const taken = new Set(there.map((t) => t.plan.id));
  const all: Candidate[] = [];
  const not = (c: RecordChange, why: string) => void said.set(c, why);
  for (const change of open)
    for (const mend of change.mends) {
      const plan = planOf(mend, o.handed, o.first.all ?? []);
      if (!plan) continue;
      let n = 1;
      const name = () => `${mend.rule.slice(0, 50)}-${n}`;
      while (taken.has(name())) n++;
      const id = name();
      taken.add(id);
      const made = await lockedPlan(plan, id);
      if ('refused' in made) not(change, asData(made.refused));
      else all.push({ change, mend, plan: made.plan });
    }
  if (!all.length) return { said, tries, moved: false };
  // One pair of copies for the run: of several apps, the one with the most to try.
  const keyOf = (p: Proving) => (p.app?.label ? p.app.dir : undefined);
  const count = (p: Proving) => all.filter((x) => x.mend.app === keyOf(p)).length;
  const proving = o.provings.reduce((a, b) => (count(b) > count(a) ? b : a));
  const mine: Candidate[] = [];
  for (const x of all) {
    if (x.mend.app !== keyOf(proving)) not(x.change, `the two copies ran ${proving.app?.label ?? 'another app'}, and it belongs to another app`);
    else if (mine.length === MAX_TRIES) not(x.change, `the two copies try at most ${MAX_TRIES}`);
    else mine.push(x);
  }
  const plans = mine.map((x) => x.plan as Plan);
  const before = await tryOn('before', o.base, plans, proving, o);
  const after = 'error' in before ? before : o.ctx.signal.aborted ? { error: 'the run was stopped' } : await tryOn('after', o.head, plans, proving, o);
  for (const [i, x] of mine.entries()) {
    const why = 'error' in before || 'error' in after ? `the two copies could not both be tried: ${'error' in before ? before.error : (after as { error: string }).error}` : fault(before.results[i]!, after.results[i]!);
    if (why) not(x.change, why);
    else {
      tries.set(x.change, [...(tries.get(x.change) ?? []), { by: x.mend.inspector as Reader, check: x.mend.rule, ...(x.mend.app !== undefined ? { app: x.mend.app } : {}), plan: x.plan }]);
      if (!said.has(x.change)) said.set(x.change, true);
    }
  }
  return { said, tries, moved: true };
}

// Each part on its own, since what a whole plan came to can hide a part that said nothing.
function fault(before: PlanResult, after: PlanResult): string | undefined {
  if (!before.parts.every((p) => p.state === 'held' || p.state === 'shown')) return 'the copy with the fix taken back did not show it';
  if (after.parts.every((p) => p.state === 'refuted')) return undefined;
  return after.parts.some((p) => p.state !== 'refuted' && p.state !== 'none') ? 'the copy with the fix in place still showed it' : 'the copy with the fix in place gave no answer to judge it by';
}

async function tryOn(name: 'before' | 'after', commit: string, plans: Plan[], proving: Proving, o: Asked): Promise<{ results: PlanResult[] } | { error: string }> {
  const { wt, folder, rel, ctx } = o;
  const at = await rebuildRunWorktree(wt, commit, [], { home: ctx.home, signal: ctx.signal });
  if ('error' in at) return at;
  const files = commitFiles(wt.path, commit);
  if (!files) return { error: 'git could not give the files of the commit' };
  const dir = appFolderOf(proving, rel);
  const dirs = appFoldersOf(proving, rel);
  const mine = { ...files, files: files.files.filter((f) => dirs.some((d) => !d || f.startsWith(`${d}/`))) };
  const accounts = accountsFor(o.routes, mine.files, accountsIn(mine));
  const copy = await tryCopy(proving, wt, folder, rel, `locks-${name}`, ctx, o.located, undefined, o.hide, { plans, routes: o.routes, ...(accounts ? { accounts } : {}) });
  if ('error' in copy) return copy;
  if (copy.lacking) return { error: `the copy answered, but ${copy.lacking}` };
  const which = startedApp(proving, folder, rel, copy.seen);
  if (which) return { error: which };
  return { results: await readPlans(copy.plans, { plans, routes: o.routes, held: heldOf(copy, proving, wt, dir), files, say: o.hide }) };
}
