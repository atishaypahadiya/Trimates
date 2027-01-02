import { besideInspect, ITTEN_HELD } from '../inspectors/itten.js';
import type { InspectorResult } from '../inspectors/types.js';
import { commitFiles } from '../run/commit-files.js';
import { mendsPart } from '../run/design-looks.js';
import type { Held, Judge, Spot } from '../run/held.js';
import { DESIGN_CHECKS, DESIGN_NOT_LOCKED, DESIGN_SUBJECT, isFile, keepsAll, LOCK_FILE, lockText, readLock, type ReadLock, withLines, WHO_NEEDS } from '../run/lock.js';
import type { FixState, ProvedFinding, RunWorktree } from '../run/types.js';
import { rebuildRunWorktree, sealRunWorktree } from '../run/worktree.js';
import { roomForLocks, saysIn } from './locks.js';
import { names } from './on-copy.js';
import { asData, secretByAnySpelling } from './paths.js';
import { PART_SAID } from './design-on-branch.js';
import type { ToolContext } from './types.js';

export type DesignReadRequest = { adapter: typeof ITTEN_HELD; path: string; folder: string; files: string[]; locks: { check: string; file: string }[] };
// some: a part of the files only.
// judge: what the check said of the files it could read.
type Unread = { error: string; some?: true; judge?: Judge };
type Asked = {
  // What became of each finding with edits, as it was measured.
  findings: ProvedFinding[];
  wt: RunWorktree;
  // The branch before the design fixes, and with those that stayed.
  before: string;
  head: string;
  folder: string;
  own: string;
  rel: string;
  // Itten's script that detection found.
  itten: string;
  read: (r: DesignReadRequest, onReport: (judge: Judge) => void) => Promise<InspectorResult>;
  ctx: ToolContext;
};

const FILES_SAID = 4;
// The same mistake where no measured page has it: nothing could show that a change there does no harm, so it is offered.
function restSaid(all: Spot[]): string {
  const files = new Map<string, Set<number>>();
  for (const { file, line } of all) files.set(file, (files.get(file) ?? new Set()).add(line));
  const n = [...files.values()].reduce((sum, lines) => sum + lines.size, 0);
  const said = [...files].slice(0, FILES_SAID).map(([file, lines]) => `${asData(file)}, ${lines.size === 1 ? 'line' : 'lines'} ${names([...lines].sort((a, b) => a - b).map(String))}`);
  const list = files.size > FILES_SAID ? `${said.join(', ')}, and ${files.size - FILES_SAID} more files` : said.length > 1 ? `${said.slice(0, -1).join(', ')}, and ${said.at(-1)}` : said[0];
  return `The same mistake is in ${n} more ${n === 1 ? 'place' : 'places'}, which no page Trimates opened shows: ${list}. Trimates changed ${n === 1 ? 'nothing there' : 'none of them'}: ask for it if you want ${n === 1 ? 'it' : 'them'} changed too`;
}

// The design fixes were measured after the locks of the others were written, so theirs come in a commit on top. It adds
// the lock file and the lines that say how to check it, and no page holds either: what was measured stays as it was.
// rest: the fixes that turned out to mend a part, with what they became.
export async function lockDesign(o: Asked): Promise<{ head: string; notes: string[]; rest: Map<ProvedFinding, FixState> }> {
  const rest = new Map<ProvedFinding, FixState>();
  const opts = { home: o.ctx.home, signal: o.ctx.signal };
  const stayed = o.findings.filter((f) => f.fix?.state === 'fixed' || (f.fix?.state === 'open' && f.fix.part));
  const same = (...notes: string[]) => ({ head: o.head, rest, notes: [...notes, ...(stayed.length ? [DESIGN_NOT_LOCKED] : [])] });
  const asked = new Map<string, ReadLock>();
  for (const f of stayed) if (f.fix?.state === 'fixed' && !mendsPart(f) && DESIGN_CHECKS.includes(f.rule)) for (const e of f.ready ?? []) if ('file' in e && isFile(e.file)) asked.set(JSON.stringify([f.rule, e.file]), { by: 'itten', check: f.rule, file: e.file });
  const locks = [...asked.values()];
  const script = besideInspect(o.itten, 'held.js');
  if (!locks.length || !script || o.ctx.signal.aborted) return same();

  const room = await roomForLocks({ ...o, base: o.before }, false);
  if ('why' in room) return same(room.why);
  const { path, files, had } = room;
  const without = await readAt(o.before, locks, script, o);
  const withIt = 'error' in without ? without : await readAt(o.head, locks, script, o);
  const back = await rebuildRunWorktree(o.wt, o.head, [], opts);
  if ('error' in back) return same(`No design fix was locked: the run's checkout could not be put back: ${back.error}.`);
  const unreadSaid = (r: Unread) => (r.some ? r.error : `the code could not be read: ${r.error}`);
  const why = (l: ReadLock): string | undefined => {
    if ('error' in without) return unreadSaid(without);
    if ('error' in withIt) return unreadSaid(withIt);
    const [was, now] = [without.judge(l), withIt.judge(l)];
    if (was.state !== 'broken') return was.state === 'unsure' ? `of the code without the fix Trimates could not tell: ${was.why}${was.at ? `: ${asData(was.at.file)}, line ${was.at.line}` : ''}` : 'the code without the fix did not show the mistake';
    return now.state === 'holds' ? undefined : now.state === 'unsure' ? `${now.why}${now.at ? `: ${asData(now.at.file)}, line ${now.at.line}` : ''}` : 'the code with the fix still shows the mistake';
  };
  for (const f of stayed) {
    const told = withIt.judge;
    if (f.fix?.state !== 'fixed' || !told) continue;
    const twins = locks.filter((l) => l.check === f.rule && f.ready?.some((e) => 'file' in e && e.file === l.file)).flatMap((l) => ((now) => (now.state === 'broken' ? [] : (now.twins ?? [])))(told(l)));
    if (twins.length) rest.set(f, { state: 'open', attempts: 0, reason: `${PART_SAID}. ${restSaid(twins)}`, part: { routes: [], answers: [], ...f.fix.checked, ...(f.fix.checked?.measured ? { measured: { ...f.fix.checked.measured, part: true } } : {}) } });
  }
  const each = locks.map((l) => ({ l, why: why(l) }));
  const not = notLockedSaid(each);
  const read = each.flatMap(({ l, why: w }) => (w ? [] : [l]));
  if (!read.length) return same(...not);

  const { says, untracked } = saysIn(files, o);
  const sealed = await sealRunWorktree(o.wt, o.head, [], { message: DESIGN_SUBJECT, add: (file) => ({ [path]: lockText(had, { read, tries: [] }), ...Object.fromEntries(says.map((p) => [p, withLines(file(p))!])) }) }, opts);
  const whole = 'error' in sealed ? undefined : await readLock(commitFiles(o.wt.path, sealed.head)?.read(path) ?? '');
  if ('error' in sealed || !whole || 'wrong' in whole || !keepsAll(had, whole.lock)) {
    const lost = await rebuildRunWorktree(o.wt, o.head, [], opts);
    return same(...not, `No design fix was locked: ${'error' in sealed ? sealed.error : 'the file came out wrong'}. The fixes stay as they were.${'error' in lost ? ` The run's checkout could not be put back either: ${lost.error}.` : ''}`);
  }
  const wrote = `Trimates wrote ${read.length === 1 ? 'a lock' : 'locks'} into ${path}, in a commit of its own, so that the mistake is seen if it comes back: ${names(read.map((l) => `${l.check} in ${l.file}`))}. The file was added after the last VM ran. ${WHO_NEEDS}${says.length ? ` That commit also says in ${names(says)} how to check ${LOCK_FILE}.` : ''}`;
  return { ...same(wrote, ...(untracked ? [`Nothing was added to ${untracked}, since one is in the folder and not in the commit.`] : []), ...not), head: sealed.head };
}

// One file that can't be read keeps every lock away, so a reason is said once and not for each file.
export function notLockedSaid(each: { l: ReadLock; why: string | undefined }[]): string[] {
  const byWhy = new Map<string, Map<string, string[]>>();
  for (const { l, why } of each) {
    if (!why) continue;
    const checks = byWhy.get(why) ?? new Map<string, string[]>();
    byWhy.set(why, checks.set(l.check, [...(checks.get(l.check) ?? []), l.file]));
  }
  return [...byWhy].map(([why, checks]) => {
    const n = [...checks.values()].flat().length;
    const which = names([...checks].map(([check, files]) => `${check} in ${files.length === 1 ? files[0] : `${files.length} files`}`));
    return n === 1 ? `No lock was written for ${which}: ${why}.` : `${n} locks were not written, for ${which}. The reason for all of them: ${why}.`;
  });
}

// The fence round the check opens those alone that are programs (src/inspectors/secret-sources.ts).
export function partSaid(partial: string, files: string[]): string {
  const shut = files.some((f) => partial.includes(f) && f.split('/').some(secretByAnySpelling));
  return `${partial.replace(/\.$/, '')}${shut ? ' (Trimates opens a file with such a name only if it is JavaScript, TypeScript, SQL or Prisma code)' : ''}, and the mistake could be there too`;
}

async function readAt(commit: string, locks: ReadLock[], path: string, o: Asked): Promise<{ judge: (l: ReadLock) => Held } | Unread> {
  const at = await rebuildRunWorktree(o.wt, commit, [], { home: o.ctx.home, signal: o.ctx.signal });
  if ('error' in at) return at;
  const top = o.rel ? `${o.rel}/` : '';
  const files = commitFiles(o.wt.path, commit)?.files.flatMap((f) => (f.startsWith(top) ? [f.slice(top.length)] : []));
  if (!files) return { error: 'git could not give the files of the commit' };
  let judge: Judge | undefined;
  const r = await o.read({ adapter: ITTEN_HELD, path, folder: o.folder, files, locks: locks.map(({ check, file }) => ({ check, file })) }, (j) => void (judge = j));
  if (r.status !== 'error' && r.partial) return { error: partSaid(r.partial, files), some: true, ...(judge ? { judge } : {}) };
  if (r.status === 'error' || !judge) return { error: (r.error ?? 'the check gave no report').replace(/\.$/, '') };
  return { judge };
}
