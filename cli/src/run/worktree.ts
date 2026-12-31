import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { foldName, secretByAnySpelling } from '../tools/paths.js';
import { gitEnv, KILL_GRACE_MS, killGroup, partialCloneNote } from '../tools/shell.js';
import { commitFiles } from './commit-files.js';
import { isLockPath } from './lock.js';
import { probeRepo } from './repo.js';
import type { RunWorktree } from './types.js';

export type WorktreeOptions = { home?: string; signal?: AbortSignal; timeoutMs?: number };

export const WORKTREE_TIMEOUT_MS = 60_000;
// Cleanup is not given the run's signal: a run stopped halfway still has to take away what it made.
const CLEANUP_MS = 15_000;
const RUN_ID = /^[a-z2-7]{8}$/;
const COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
// The reason git keeps with the lock is how Trimates knows a checkout is its own: the run's id, and the
// process that made it, so a checkout whose process is gone can be told from one a run is still reading.
export const LOCK_REASON = /^trimates run ([a-z2-7]{8}) ([1-9][0-9]*)$/;
export const lockReason = (id: string, pid = process.pid) => `trimates run ${id} ${pid}`;
// mkdtemp adds six letters or digits to the prefix it is given.
const RUN_FOLDER = /^trimates-run-([a-z2-7]{8})-[A-Za-z0-9]{6}$/;

// A run folder with no owner file is one a run was making when it stopped; after this long it is not.
const UNOWNED_MS = 60 * 60_000;

const STOPPED = 'the run was stopped before its checkout was ready';
const TIMED_OUT = 'git took too long to make the run’s checkout';
const NOT_OURS = 'this checkout is not one Trimates made for a run, so Trimates leaves it alone';

const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

const read = (path: string) => {
  try {
    return readFileSync(path, 'utf8').replace(/\n$/, '');
  } catch {
    return undefined;
  }
};

// Every fenced program, any run's inspector or agent, may write in the temporary folders, so a checkout there
// could be changed or moved under a run. The fence never opens the person's Library/Caches for writing.
const RUNS = ['Library', 'Caches', 'Trimates', 'runs'];
const runFolders = (home: string) => join(real(home), ...RUNS);

// The folder runs are made in, made as needed (make) with only the person able to open it. No part of it may
// be a link, or a folder another user owns or can change: whoever could would choose where a checkout is made
// and what a cleanup removes. undefined when it is not there and make is not set.
function runsFolder(home: string, make: boolean): string | { error: string } | undefined {
  let path = real(home);
  for (const name of RUNS) {
    path = join(path, name);
    if (make)
      try {
        mkdirSync(path, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return { error: `Trimates could not make ${path} for the run’s checkout: ${(error as Error).message}` };
      }
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return make ? { error: `Trimates could not make ${path} for the run’s checkout` } : undefined;
    const refuse = stat.isSymbolicLink()
      ? 'is a link'
      : !stat.isDirectory()
        ? 'is not a folder'
        : stat.uid !== process.getuid?.()
          ? 'belongs to another user'
          : stat.mode & 0o022
            ? 'can be changed by other users'
            : undefined;
    if (refuse) return { error: `${path} ${refuse}, so Trimates will not make or take away a run’s checkout there` };
  }
  return path;
}

// Only a checkout one level inside a folder mkdtemp made for this run's id, in Trimates' folder for runs, is
// Trimates' own: a record naming any other place is left as it is, whatever its lock says.
function ownFolder(path: string, id: string, home: string): boolean {
  if (resolve(path) !== path) return false;
  const parent = dirname(path);
  return dirname(parent) === runFolders(home) && RUN_FOLDER.exec(basename(parent))?.[1] === id && basename(path) !== '';
}

const kind = (path: string) => {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  return !stat ? 'none' : stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'folder' : stat.isFile() ? 'file' : 'other';
};

// The git directory a checkout's .git file names, as git reads it: relative to the checkout, when
// worktree.useRelativePaths wrote it so.
function dotGitTarget(checkout: string): string | undefined {
  if (kind(join(checkout, '.git')) !== 'file') return undefined;
  const line = /^gitdir: (.+)$/.exec(read(join(checkout, '.git')) ?? '');
  return line ? real(resolve(checkout, line[1]!)) : undefined;
}

// What is on disk at a run's checkout is what it was made as: a folder, not a link that would have git remove
// whatever it leads to, whose .git names the run's record. A checkout git stopped before writing its .git
// holds nothing git would follow. Missing parts are fine: there is nothing there to remove.
function asMade(wt: RunWorktree): boolean {
  const parent = kind(dirname(wt.path));
  if (parent === 'none') return true;
  if (parent !== 'folder') return false;
  const checkout = kind(wt.path);
  if (checkout === 'none') return true;
  if (checkout !== 'folder') return false;
  if (kind(join(wt.path, '.git')) === 'none') return true;
  return dotGitTarget(wt.path) === real(wt.gitDir);
}

// git looks for a repository in every folder above the one it starts in; see probeRepo.
const ceiling = (...folders: string[]) => ({ GIT_CEILING_DIRECTORIES: [...folders, process.env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter) });

type Limit = { signal?: AbortSignal; deadline: number };
type Ran = { code: number | null; stdout: string; stderr: string; stopped?: string };

// git in its own process group, so a timeout or a stop also ends the git it starts for the checkout itself.
// Replace refs would have it read another commit in place of the one asked for, and check out its tree.
function git(args: string[], cwd: string, env: Record<string, string>, limit: Limit): Promise<Ran> {
  return new Promise((done) => {
    if (limit.signal?.aborted) return done({ code: null, stdout: '', stderr: '', stopped: STOPPED });
    const left = limit.deadline - Date.now();
    if (left <= 0) return done({ code: null, stdout: '', stderr: '', stopped: TIMED_OUT });
    const child = spawn('git', ['--no-pager', ...args], { cwd, env: gitEnv({ ...env, GIT_NO_REPLACE_OBJECTS: '1' }), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let stopped: string | undefined;
    let killer: NodeJS.Timeout | undefined;
    let settled = false;
    const stop = (why: string) => {
      stopped ??= why;
      if (child.pid) killGroup(child.pid, 'SIGTERM');
      killer = setTimeout(() => child.pid && killGroup(child.pid, 'SIGKILL'), KILL_GRACE_MS);
    };
    const timer = setTimeout(() => stop(TIMED_OUT), left);
    const onAbort = () => stop(STOPPED);
    limit.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString('utf8');
    });
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killer);
      limit.signal?.removeEventListener('abort', onAbort);
      // Whatever git left running in its group goes too, so nothing writes to the checkout after cleanup.
      if (child.pid) killGroup(child.pid, 'SIGKILL');
      done({ code, stdout, stderr, stopped });
    };
    child.on('error', (error) => {
      stderr += error.message;
      finish(null);
    });
    child.on('close', finish);
  });
}

const firstLine = (text: string) => text.trim().split('\n')[0]?.replace(/^(fatal|error): /, '') || 'git gave no reason';

type GitRecord = { dir: string; gitdir?: string; locked?: string };

function records(commonDir: string): GitRecord[] {
  const dir = join(commonDir, 'worktrees');
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.map((name) => ({ dir: join(dir, name), gitdir: read(join(dir, name, 'gitdir')), locked: read(join(dir, name, 'locked')) }));
}

// Takes away a checkout and git's record of it. git removes both when it can; when it cannot (the folder is
// already gone, or git was stopped halfway through making them), the record is deleted here, as git worktree
// prune would delete it, but only the record that owns names. Plain prune is not used, since it would also
// drop a record of the person's own whose folder is missing, such as one on a drive that is not mounted.
// made says the run made the folder of records itself, which git leaves behind, empty, when it is stopped
// while making the checkout and takes its record away.
async function discard(commonDir: string, path: string, owns: (r: GitRecord) => boolean, made = false) {
  const limit = { deadline: Date.now() + CLEANUP_MS };
  if (records(commonDir).some(owns)) await git(['--git-dir', commonDir, 'worktree', 'remove', '--force', '--force', path], commonDir, {}, limit);
  let dropped = false;
  for (const record of records(commonDir).filter(owns)) {
    rmSync(record.dir, { recursive: true, force: true });
    dropped = true;
  }
  // git deletes the folder of records when it removes the last one, and the run leaves .git as it found it.
  // rmdir fails on a folder that still holds a record, another run's or the person's.
  if (dropped || made)
    try {
      rmdirSync(join(commonDir, 'worktrees'));
    } catch {}
  rmSync(dirname(path), { recursive: true, force: true });
}

// git makes a record's folder and its lock file before it writes the reason into that file, and the gitdir file
// after, so one stopped in between leaves a record that names no checkout: this run's, when it is under the name
// git gives this checkout and its lock holds nothing, or the start of this run's reason. git's own prune would
// drop any record with no gitdir file.
function halfMade(r: GitRecord, path: string, reason: string): boolean {
  if (r.gitdir !== undefined || !reason.startsWith(r.locked ?? '')) return false;
  const name = basename(path);
  const given = basename(r.dir);
  return given.startsWith(name) && /^\d*$/.test(given.slice(name.length));
}

// A checkout of the repository at root, detached at head, for a report-only run to read in place of the
// project. head is the commit the run was planned on; if HEAD has moved since, nothing is made.
export async function addRunWorktree(root: string, head: string, id: string, options: WorktreeOptions = {}): Promise<RunWorktree | { error: string }> {
  if (!RUN_ID.test(id)) return { error: `not a run id: ${JSON.stringify(id)}` };
  if (!COMMIT.test(head)) return { error: `not a commit id: ${JSON.stringify(head)}` };
  const home = options.home ?? homedir();
  // Checked again here, right before anything is written, since the repository may have changed since the
  // run was planned.
  const state = probeRepo(root, home);
  if (state.kind === 'none') return { error: 'this folder is not in a git repository, so there is no commit to check out' };
  if (state.kind === 'unsafe') return { error: state.why };
  if (state.head === null) return { error: 'this repository has no commits yet, so there is nothing to check out' };
  if (state.head !== head) return { error: 'HEAD moved since the run was planned, so the checkout would not be the commit the run was asked about' };
  // Grafts give a commit other parents than it records, and GIT_NO_REPLACE_OBJECTS does not turn them off.
  if (kind(join(state.commonDir, 'info', 'grafts')) !== 'none') return { error: 'this repository has grafts, which make git show other history than its commits record, so Trimates cannot be sure what the checkout would hold' };
  // git writes a run's record wherever this leads, so a link could put it under another repository's .git.
  if (!['none', 'folder'].includes(kind(join(state.commonDir, 'worktrees')))) return { error: 'the folder this repository keeps its worktree records in is not a plain folder, so a run’s record could land in another repository' };
  if (options.signal?.aborted) return { error: STOPPED };

  const limit = { signal: options.signal, deadline: Date.now() + (options.timeoutMs ?? WORKTREE_TIMEOUT_MS) };
  const reason = lockReason(id);
  const place = await runPlace(id, home);
  if ('error' in place) return place;
  const { parent } = place;
  // Named after the project folder, so tools that read the folder's name see the project's.
  const path = join(parent, basename(state.root) || 'checkout');
  const hadRecords = existsSync(join(state.commonDir, 'worktrees'));
  const made = await make(state.root, state.commonDir, path, head, reason, home, limit);
  if ('error' in made || options.signal?.aborted) {
    await discard(state.commonDir, path, (r) => r.locked === reason || r.gitdir === join(path, '.git') || halfMade(r, path, reason), !hadRecords);
    return 'error' in made ? made : { error: STOPPED };
  }
  return { ...made, id };
}

async function runPlace(id: string, home: string): Promise<{ parent: string } | { error: string }> {
  const runs = runsFolder(home, true);
  if (typeof runs !== 'string') return runs ?? { error: 'Trimates could not make a folder for the run’s checkout' };
  let parent: string;
  try {
    parent = real(await mkdtemp(join(runs, `trimates-run-${id}-`)));
  } catch (error) {
    return { error: `Trimates could not make a folder for the run’s checkout: ${(error as Error).message}` };
  }
  // A folder whose owner is gone is one a sweep may take away, so the owner is written before anything else.
  try {
    if (dirname(parent) !== runs) throw new Error(`it was made at ${parent}`);
    writeFileSync(join(parent, 'owner'), `${process.pid}\n`, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    rmSync(parent, { recursive: true, force: true });
    return { error: `Trimates could not make a folder for the run’s checkout: ${(error as Error).message}` };
  }
  return { parent };
}

// An empty folder in a run's own place, for a copy of a folder git has no commit of. The sweep for runs that
// crashed takes it away as it does a checkout's; remove takes away this one.
export async function addRunFolder(id: string, name: string, options: Pick<WorktreeOptions, 'home'> = {}): Promise<{ path: string; remove: () => void } | { error: string }> {
  if (!RUN_ID.test(id)) return { error: `not a run id: ${JSON.stringify(id)}` };
  const place = await runPlace(id, options.home ?? homedir());
  if ('error' in place) return place;
  const path = join(place.parent, basename(name) || 'copy');
  // The owner file has the one name the copy cannot take.
  const at = path === join(place.parent, 'owner') ? `${path}-copy` : path;
  mkdirSync(at, { mode: 0o700 });
  return { path: at, remove: () => rmSync(place.parent, { recursive: true, force: true }) };
}

async function make(root: string, commonDir: string, path: string, head: string, reason: string, home: string, limit: Limit): Promise<Omit<RunWorktree, 'id'> | { error: string }> {
  // --lock with its reason is written with the record, before the checkout, so no prune can take a record
  // that is half made, and every record of a run carries its owner from the start.
  // git copies the project's sparse-checkout settings to the new checkout, which would then hold only part of
  // the project; settings given with -c outrank every config file, config.worktree included.
  const added = await git(['-c', 'core.sparseCheckout=false', '-c', 'core.sparseCheckoutCone=false', '-c', 'index.sparse=false', 'worktree', 'add', '--quiet', '--detach', '--lock', '--reason', reason, path, head], root, ceiling(real(home)), limit);
  if (added.stopped) return { error: added.stopped };
  if (added.code !== 0) return { error: partialCloneNote(added.stderr, added.code, root) ?? `git could not make the run’s checkout: ${firstLine(added.stderr)}` };

  const inside = ceiling(dirname(path));
  const where = await git(['rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'], path, inside, limit);
  if (where.stopped) return { error: where.stopped };
  const paths = where.stdout.replace(/\n$/, '').split('\n');
  if (where.code !== 0 || paths.length !== 3) return { error: 'git could not say where the run’s checkout keeps its record' };
  const [top, gitDir, common] = paths.map((p) => real(p)) as [string, string, string];
  if (top !== path || common !== commonDir || dirname(gitDir) !== join(commonDir, 'worktrees') || read(join(gitDir, 'locked')) !== reason)
    return { error: 'git put the run’s checkout somewhere other than where Trimates asked, so Trimates took it away' };

  const checkedOut = await git(['rev-parse', '--verify', '-q', 'HEAD'], path, inside, limit);
  if (checkedOut.stopped) return { error: checkedOut.stopped };
  if (checkedOut.stdout.trim() !== head) return { error: 'the run’s checkout is not at the commit the run was planned on, so Trimates took it away' };

  // S marks a file git left out of the checkout.
  const files = await git(['ls-files', '-t', '-z'], path, inside, limit);
  if (files.stopped) return { error: files.stopped };
  if (files.code !== 0) return { error: 'git could not list the files in the run’s checkout, so Trimates took it away' };
  if (files.stdout.split('\0').some((entry) => entry.startsWith('S ')))
    return { error: 'git left some of the project’s files out of the run’s checkout, as a sparse checkout does, so Trimates took it away' };
  return { path, gitDir, commonDir, head };
}

// Takes away a run's checkout and git's record of it, and nothing else: a checkout outside Trimates' own
// folders, or a record without a run's lock, is refused. home is an option only so tests can stand in a
// folder for it.
export async function removeRunWorktree(wt: RunWorktree, options: Pick<WorktreeOptions, 'home'> = {}): Promise<{ removed: true } | { error: string }> {
  const home = options.home ?? homedir();
  if (!RUN_ID.test(wt.id) || !ownFolder(wt.path, wt.id, home) || dirname(wt.gitDir) !== join(wt.commonDir, 'worktrees')) return { error: NOT_OURS };
  const runs = runsFolder(home, false);
  if (runs && typeof runs !== 'string') return runs;
  if (!asMade(wt)) return { error: NOT_OURS };
  const owns = (r: GitRecord) => r.dir === wt.gitDir && r.gitdir === join(wt.path, '.git') && LOCK_REASON.exec(r.locked ?? '')?.[1] === wt.id;
  const record = records(wt.commonDir).find((r) => r.dir === wt.gitDir);
  if (record && !owns(record)) return { error: NOT_OURS };
  await discard(wt.commonDir, wt.path, owns);
  if (existsSync(wt.gitDir) || existsSync(dirname(wt.path))) return { error: `Trimates could not take away the run’s checkout at ${wt.path}` };
  return { removed: true };
}

const alive = (pid: number) => {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process is there, run by someone else.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
};

type Listed = { path: string; locked?: string };

// git worktree list --porcelain -z: attributes end in NUL, and an empty one ends each worktree.
function listed(stdout: string): Listed[] {
  const out: Listed[] = [];
  let current: Listed | undefined;
  for (const field of stdout.split('\0')) {
    if (field === '') {
      if (current) out.push(current);
      current = undefined;
    } else if (field.startsWith('worktree ')) current = { path: field.slice('worktree '.length) };
    else if (current && (field === 'locked' || field.startsWith('locked '))) current.locked = field.slice('locked '.length);
  }
  if (current) out.push(current);
  return out;
}

// What a run that crashed left behind: checkouts whose lock names a run whose process is gone, or whose
// folder is gone, in Trimates' own folders, and run folders no record names whose owner is gone. Returns the
// paths it took away.
export async function pruneRunWorktrees(root: string, options: WorktreeOptions = {}): Promise<string[]> {
  const home = options.home ?? homedir();
  const state = probeRepo(root, home);
  const removed = state.kind === 'git' ? await pruneRecords(state.root, state.commonDir, home, options) : [];
  return [...removed, ...sweep(home)];
}

async function pruneRecords(root: string, commonDir: string, home: string, options: WorktreeOptions): Promise<string[]> {
  const list = await git(['worktree', 'list', '--porcelain', '-z'], root, ceiling(real(home)), { signal: options.signal, deadline: Date.now() + (options.timeoutMs ?? WORKTREE_TIMEOUT_MS) });
  if (list.code !== 0) return [];
  const removed: string[] = [];
  for (const entry of listed(list.stdout)) {
    const lock = LOCK_REASON.exec(entry.locked ?? '');
    if (!lock || !ownFolder(entry.path, lock[1]!, home)) continue;
    if (alive(Number(lock[2])) && existsSync(entry.path)) continue;
    const record = records(commonDir).find((r) => r.gitdir === join(entry.path, '.git') && r.locked === entry.locked);
    if (!record) continue;
    const gone = await removeRunWorktree({ id: lock[1]!, path: entry.path, gitDir: record.dir, commonDir, head: '' }, { home });
    if ('removed' in gone) removed.push(entry.path);
  }
  return removed;
}

// A run folder some record still names is left to the prune of that record's repository, which knows whether
// its run is still going: its checkout's .git names a record whose gitdir names the checkout back.
function named(folder: string): boolean {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return true;
  }
  for (const name of names) {
    const checkout = join(folder, name);
    if (kind(checkout) !== 'folder') continue;
    const record = dotGitTarget(checkout);
    const back = record && read(join(record, 'gitdir'));
    if (back && real(resolve(record, back)) === real(join(checkout, '.git'))) return true;
  }
  return false;
}

// Run folders left by a run that crashed before it had a record, or after its record was taken away: those
// no record names whose owner is gone, or that never got an owner and are over an hour old. rmSync takes
// links away without following them.
function sweep(home: string): string[] {
  const runs = runsFolder(home, false);
  if (typeof runs !== 'string') return [];
  const swept: string[] = [];
  let names: string[];
  try {
    names = readdirSync(runs);
  } catch {
    return [];
  }
  for (const name of names) {
    const folder = join(runs, name);
    const stat = lstatSync(folder, { throwIfNoEntry: false });
    if (!RUN_FOLDER.test(name) || !stat?.isDirectory() || named(folder)) continue;
    const owner = kind(join(folder, 'owner')) === 'file' ? /^([1-9][0-9]*)$/.exec(read(join(folder, 'owner')) ?? '') : null;
    if (owner ? alive(Number(owner[1])) : Date.now() - stat.mtimeMs < UNOWNED_MS) continue;
    try {
      rmSync(folder, { recursive: true, force: true });
      swept.push(folder);
    } catch {}
  }
  return swept;
}

// The run's commit as a git bundle at file, for a copy of the app to be made from it elsewhere.
export async function bundleRunWorktree(wt: RunWorktree, file: string, options: WorktreeOptions = {}): Promise<{ bundled: true } | { error: string }> {
  if (!asMade(wt)) return { error: 'the run’s checkout is not as Trimates made it, so it was not copied' };
  const limit = { signal: options.signal, deadline: Date.now() + (options.timeoutMs ?? WORKTREE_TIMEOUT_MS) };
  const made = await git(['bundle', 'create', '--quiet', file, 'HEAD'], wt.path, ceiling(dirname(wt.path)), limit);
  if (made.stopped) return { error: made.stopped };
  if (made.code !== 0) return { error: `git could not copy the run’s commit: ${firstLine(made.stderr)}` };
  return { bundled: true };
}

// The files at top, a copy in a run's own folder, as the one commit of a repository of Trimates' own beside it: what
// nobody has committed can then go where a run's commit goes, and nothing is written to the person's .git. What it gives
// back is a checkout of that commit, since what a copy started is told by asking git there.
export async function commitCopy(top: string, id: string, options: WorktreeOptions = {}): Promise<RunWorktree | { error: string }> {
  const home = options.home ?? homedir();
  if (!ownFolder(top, id, home) || kind(top) !== 'folder') return { error: 'this copy is not one Trimates made for a run, so Trimates leaves it alone' };
  const gitDir = join(dirname(top), '.trimates-copy.git');
  // Named after the project folder, as a run's own checkout is.
  const path = join(dirname(top), '.trimates-copy', basename(top));
  const limit = { signal: options.signal, deadline: Date.now() + (options.timeoutMs ?? WORKTREE_TIMEOUT_MS) };
  const run = (...args: string[]) => git(['--git-dir', gitDir, '--work-tree', top, '-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Trimates', '-c', 'user.email=trimates@localhost', ...UNSIGNED, ...args], top, ceiling(dirname(top)), limit);
  const failed = (r: Ran) => ({ error: r.stopped ?? `git could not keep the copy: ${firstLine(r.stderr)}` });
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const made = await git(['init', '--quiet', '--template=', `--separate-git-dir=${gitDir}`, path], dirname(top), ceiling(dirname(top)), limit);
  if (made.code !== 0) return failed(made);
  // Above any .gitattributes of the project's: every file goes in as it is, through no filter program.
  mkdirSync(join(gitDir, 'info'), { recursive: true });
  writeFileSync(join(gitDir, 'info', 'attributes'), '* -filter -text -ident -working-tree-encoding\n');
  // --force: what the project's .gitignore names and is in the copy is there because it is tracked.
  for (const args of [['add', '--all', '--force', '--', '.'], ['commit', '--quiet', '--no-verify', '--allow-empty', '--message', 'the folder as it stands']]) {
    const r = await run(...args);
    if (r.code !== 0) return failed(r);
  }
  const at = await run('rev-parse', '--verify', 'HEAD');
  const head = at.stdout.trim();
  if (at.code !== 0 || !COMMIT.test(head)) return failed(at);
  const wt = { id, path, gitDir, commonDir: gitDir, head };
  const out = await inCheckout(wt, ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null', 'reset', '--hard', '--quiet', 'HEAD'], options);
  return out.code === 0 ? wt : failed(out);
}

const inCheckout = (wt: RunWorktree, args: string[], options: WorktreeOptions) =>
  git(args, wt.path, ceiling(dirname(wt.path)), { signal: options.signal, deadline: Date.now() + (options.timeoutMs ?? WORKTREE_TIMEOUT_MS) });
const NOT_AS_MADE = { error: 'the run’s checkout is not as Trimates made it, so nothing more is done in it' };
// Trimates' fence keeps the signing programs from running, so a signing setting of the person's could only
// make the commit fail.
const UNSIGNED = ['-c', 'commit.gpgsign=false'];

// What the agent changed in the checkout, committed under the person's own git name with message. A link or a
// nested repository is never committed: either could point what reads the branch afterwards outside it.
export async function commitRunWorktree(wt: RunWorktree, base: string, message: string, options: WorktreeOptions = {}): Promise<{ commit: string } | { unchanged: true } | { error: string }> {
  const stray = await strayInRunWorktree(wt, base, options);
  if (stray) return { error: stray };
  const added = await inCheckout(wt, ['add', '--all', '--', '.'], options);
  if (added.stopped) return { error: added.stopped };
  if (added.code !== 0) return { error: `git could not take in the change: ${firstLine(added.stderr)}` };
  const staged = await inCheckout(wt, ['diff', '--cached', '--name-only', '-z', '--no-renames'], options);
  if (staged.stopped) return { error: staged.stopped };
  if (staged.code !== 0) return { error: `git could not list the change: ${firstLine(staged.stderr)}` };
  if (!staged.stdout) return { unchanged: true };
  // Only Trimates writes it, once the lock was seen to catch: an attempt that could would lock what nobody tried, or unlock.
  const lock = staged.stdout.split('\0').find((f) => f && isLockPath(f));
  const inIndex = lock !== undefined ? `${lock} is written by Trimates alone` : await strayInIndex(wt, base, options);
  if (inIndex) {
    await inCheckout(wt, ['reset', '--quiet', '--', '.'], options);
    return { error: inIndex };
  }
  const made = await inCheckout(wt, [...UNSIGNED, 'commit', '--quiet', '--no-verify', '--message', message], options);
  if (made.stopped) return { error: made.stopped };
  if (made.code !== 0) return { error: `git could not commit the change: ${firstLine(made.stderr)}` };
  const head = await inCheckout(wt, ['rev-parse', '--verify', 'HEAD'], options);
  return head.code === 0 ? { commit: head.stdout.trim() } : { error: `git could not say what it committed: ${firstLine(head.stderr)}` };
}

// Whatever an attempt left in the checkout, committed or not, gone: the checkout as it was at HEAD.
export async function discardInRunWorktree(wt: RunWorktree, options: WorktreeOptions = {}): Promise<{ discarded: true } | { error: string }> {
  if (!asMade(wt)) return NOT_AS_MADE;
  const reset = await inCheckout(wt, ['reset', '--quiet', '--hard', 'HEAD'], options);
  const clean = reset.code === 0 ? await inCheckout(wt, ['clean', '-ffdxq'], options) : reset;
  return clean.code === 0 ? { discarded: true } : { error: clean.stopped ?? `git could not put the checkout back: ${firstLine(clean.stderr)}` };
}

// One commit as a patch, for an attempt that did not hold to be kept outside the branch.
export async function patchOfCommit(wt: RunWorktree, commit: string, options: WorktreeOptions = {}): Promise<{ patch: string } | { error: string }> {
  if (!asMade(wt)) return NOT_AS_MADE;
  const r = await inCheckout(wt, ['format-patch', '-1', '--stdout', '--no-signature', commit], options);
  return r.code === 0 ? { patch: r.stdout } : { error: r.stopped ?? `git could not write the patch: ${firstLine(r.stderr)}` };
}

// The checkout back at base with only keep on top, each in order: attempts that did not hold are dropped. A
// commit that no longer applies without the ones dropped is named, and the checkout left at the last that did.
export async function rebuildRunWorktree(wt: RunWorktree, base: string, keep: string[], options: WorktreeOptions = {}): Promise<{ head: string; tree: string; kept: string[]; dropped: string[] } | { error: string }> {
  if (!asMade(wt)) return NOT_AS_MADE;
  const reset = await inCheckout(wt, ['reset', '--quiet', '--hard', base], options);
  if (reset.code !== 0) return { error: reset.stopped ?? `git could not go back to ${base.slice(0, 7)}: ${firstLine(reset.stderr)}` };
  const clean = await inCheckout(wt, ['clean', '-ffdxq'], options);
  if (clean.code !== 0) return { error: clean.stopped ?? `git could not clear the checkout: ${firstLine(clean.stderr)}` };
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const commit of keep) {
    const picked = await inCheckout(wt, [...UNSIGNED, 'cherry-pick', '--allow-empty', commit], options);
    if (picked.stopped) return { error: picked.stopped };
    if (picked.code === 0) {
      const head = await inCheckout(wt, ['rev-parse', '--verify', 'HEAD'], options);
      kept.push(head.stdout.trim());
      continue;
    }
    await inCheckout(wt, ['cherry-pick', '--abort'], options);
    dropped.push(commit);
  }
  const at = await headOfRunWorktree(wt, options);
  return 'error' in at ? at : { ...at, kept, dropped };
}

// Files of Trimates' own written into the commits they belong to. add is given the files of each commit, by their exact paths, and
// gives the whole text of each file; last is one more commit after them, for what belongs to none.
export type Added = Record<string, string>;
type Reader = (path: string) => string | undefined;
export async function sealRunWorktree(wt: RunWorktree, base: string, chain: { commit: string; add: (read: Reader) => Added }[], last: { message: string; add: (read: Reader) => Added } | undefined, options: WorktreeOptions = {}): Promise<{ head: string; kept: string[]; last?: string } | { error: string }> {
  const start = await rebuildRunWorktree(wt, base, [], options);
  if ('error' in start) return start;
  // A link in a file's place, or on the way to it, could lead a write out of the checkout.
  const plainAt = (path: string): 'file' | 'none' | 'other' => {
    let at = wt.path;
    const parts = path.split('/');
    for (const [i, part] of parts.entries()) {
      at = join(at, part);
      const st = lstatSync(at, { throwIfNoEntry: false });
      if (!st) return i === parts.length - 1 ? 'none' : 'other';
      if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) return 'other';
    }
    return 'file';
  };
  // From git's tree: the file system could open another file under this name. A file that is there and cannot be read is a
  // fault, never an empty one: what it holds would be written over.
  const filesOf = async (add: (read: Reader) => Added): Promise<{ files: Added } | { error: string }> => {
    const at = await headOfRunWorktree(wt, options);
    if ('error' in at) return at;
    const tree = commitFiles(wt.path, at.head);
    if (!tree) return { error: 'git could not give the files of the commit' };
    const unread: string[] = [];
    const files = add((path) => {
      const text = tree.read(path);
      if (text === undefined && tree.files.includes(path)) unread.push(path);
      return text;
    });
    return unread.length ? { error: `git could not give ${unread[0]} as it stands` } : { files };
  };
  const put = async (files: Added): Promise<string | undefined> => {
    for (const [path, text] of Object.entries(files)) {
      if (plainAt(path) === 'other') return `${path} is not a plain file`;
      writeFileSync(join(wt.path, path), text);
    }
    const added = await inCheckout(wt, ['add', '--force', '--', ...Object.keys(files).map((f) => `:(top,literal)${f}`)], options);
    return added.code === 0 ? undefined : (added.stopped ?? `git could not take in the file: ${firstLine(added.stderr)}`);
  };
  const commit = async (args: string[]): Promise<{ commit: string } | { error: string }> => {
    const made = await inCheckout(wt, [...UNSIGNED, 'commit', '--quiet', '--no-verify', ...args], options);
    if (made.code !== 0) return { error: made.stopped ?? `git could not commit it: ${firstLine(made.stderr)}` };
    const at = await headOfRunWorktree(wt, options);
    return 'error' in at ? at : { commit: at.head };
  };
  const kept: string[] = [];
  for (const c of chain) {
    const picked = await inCheckout(wt, [...UNSIGNED, 'cherry-pick', '--allow-empty', c.commit], options);
    if (picked.code !== 0) {
      await inCheckout(wt, ['cherry-pick', '--abort'], options);
      return { error: picked.stopped ?? `${c.commit.slice(0, 7)} no longer applied` };
    }
    const added = await filesOf(c.add);
    if ('error' in added) return added;
    const { files } = added;
    const fault = Object.keys(files).length ? await put(files) : undefined;
    if (fault) return { error: fault };
    const made = Object.keys(files).length ? await commit(['--amend', '--no-edit']) : await headOfRunWorktree(wt, options);
    if ('error' in made) return made;
    kept.push('commit' in made ? made.commit : made.head);
  }
  const after = last ? await filesOf(last.add) : { files: {} };
  if ('error' in after) return after;
  const { files } = after;
  if (last && Object.keys(files).length) {
    const fault = await put(files);
    const made = fault ? { error: fault } : await commit(['--message', last.message]);
    return 'error' in made ? made : { head: made.commit, kept, last: made.commit };
  }
  const at = await headOfRunWorktree(wt, options);
  return 'error' in at ? at : { head: at.head, kept };
}

// A branch in the person's repository at commit, for the fixes that held; never one that is there already.
export async function branchFromRunWorktree(wt: RunWorktree, name: string, commit: string, options: WorktreeOptions = {}): Promise<{ branch: string } | { error: string }> {
  if (!asMade(wt)) return NOT_AS_MADE;
  const valid = await inCheckout(wt, ['check-ref-format', '--branch', name], options);
  if (valid.code !== 0) return { error: `${name} is not a name git takes for a branch` };
  const made = await inCheckout(wt, ['branch', '--no-track', name, commit], options);
  if (made.code !== 0) return { error: made.stopped ?? `git could not make the branch ${name}: ${firstLine(made.stderr)}` };
  return { branch: name };
}

// The files the run changed since base, as paths in the checkout.
export async function changedSince(wt: RunWorktree, base: string, options: WorktreeOptions = {}): Promise<{ files: string[] } | { error: string }> {
  if (!asMade(wt)) return NOT_AS_MADE;
  const r = await inCheckout(wt, ['diff', '--name-only', '-z', '--no-renames', base, 'HEAD'], options);
  return r.code === 0 ? { files: r.stdout.split('\0').filter(Boolean) } : { error: r.stopped ?? `git could not list the changed files: ${firstLine(r.stderr)}` };
}

const MAX_ENTRIES = 200_000;

// git ls-tree -z, or ls-files -s -z, as each path's mode and object.
function treeEntries(listing: string): Map<string, { mode: string; id: string }> {
  const out = new Map<string, { mode: string; id: string }>();
  for (const entry of listing.split('\0')) {
    const m = /^(\d+) (?:(?:blob|tree|commit) )?([0-9a-f]+)(?: \d)?\t(.+)$/s.exec(entry);
    if (m) out.set(m[3]!, { mode: m[1]!, id: m[2]! });
  }
  return out;
}

// Files that change what git does for whoever checks the branch out later, which no fix needs to touch.
const GIT_FILES = new Set(['.gitmodules', '.gitattributes']);

// What is staged, checked as git will commit it: the index, which nothing the agent left running can change.
// Each path as the walk checks the folder, and no change to the files that steer git itself.
export async function strayInIndex(wt: RunWorktree, base: string, options: WorktreeOptions): Promise<string | undefined> {
  const was = await inCheckout(wt, ['ls-tree', '-r', '-z', '--full-tree', base], options);
  const now = await inCheckout(wt, ['ls-files', '--stage', '-z'], options);
  if (was.code !== 0 || now.code !== 0) return now.stopped ?? was.stopped ?? `git could not list what is staged: ${firstLine(now.stderr || was.stderr)}`;
  const before = treeEntries(was.stdout);
  for (const [path, entry] of treeEntries(now.stdout)) {
    const parts = path.split('/');
    if (parts.some((p) => foldName(p) === '.git')) return `${path} is a git folder or file inside the checkout`;
    const old = before.get(path);
    if (old?.mode === entry.mode && old.id === entry.id) continue;
    if (entry.mode === '120000') return `${path} is a link the commit did not have`;
    if (entry.mode === '160000') return `${path} is a nested repository the commit did not have`;
    if (GIT_FILES.has(foldName(parts[parts.length - 1]!))) return `${path} changes how git treats the files, which a fix has no need to do`;
    if (!old && parts.some(secretByAnySpelling)) return `${path} is named as a credential, and the commit did not have it`;
  }
  for (const path of before.keys()) if (GIT_FILES.has(foldName(path.split('/').pop()!)) && !treeEntries(now.stdout).has(path)) return `${path} was taken out, which changes how git treats the files`;
  return undefined;
}

// What an agent left in the checkout that Trimates will not run git on or commit, or undefined. Its fence
// refuses each of these as they are made, but a rename is judged by where it lands, so one made in a scratch
// folder could be moved in: a .git below the top, a link that is new or leads elsewhere than the commit's, a
// file or folder named as a credential that the commit did not have, or anything that is not a file or folder.
// Only git's objects are read for the commit's side, never the checkout's own settings.
export async function strayInRunWorktree(wt: RunWorktree, base: string, options: WorktreeOptions = {}): Promise<string | undefined> {
  if (!asMade(wt)) return NOT_AS_MADE.error;
  const format = await inCheckout(wt, ['rev-parse', '--show-object-format'], options);
  const listed = await inCheckout(wt, ['ls-tree', '-r', '-t', '-z', '--full-tree', base], options);
  if (format.code !== 0 || listed.code !== 0) return listed.stopped ?? format.stopped ?? `git could not list the commit's files: ${firstLine(listed.stderr || format.stderr)}`;
  const algorithm = format.stdout.trim() === 'sha256' ? 'sha256' : 'sha1';
  const tracked = treeEntries(listed.stdout);
  const blobId = (text: string) => createHash(algorithm).update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex');
  let seen = 0;
  const walk = (dir: string, rel: string): string | undefined => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (++seen > MAX_ENTRIES) return `the checkout holds more than ${MAX_ENTRIES} files and folders, too many to check`;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (path === '.git') continue;
      if (foldName(entry.name) === '.git') return `${path} is a git folder or file inside the checkout`;
      const was = tracked.get(path);
      if (entry.isSymbolicLink()) {
        if (was?.mode !== '120000' || blobId(readlinkSync(join(dir, entry.name))) !== was.id) return `${path} is a link the commit did not have`;
        continue;
      }
      if (!entry.isFile() && !entry.isDirectory()) return `${path} is neither a file nor a folder`;
      if (secretByAnySpelling(entry.name) && !was) return `${path} is named as a credential, and the commit did not have it`;
      if (entry.isDirectory()) {
        const inner = walk(join(dir, entry.name), path);
        if (inner) return inner;
      }
    }
    return undefined;
  };
  try {
    return walk(wt.path, '');
  } catch (error) {
    return `Trimates could not look through the checkout: ${(error as Error).message}`;
  }
}

// Where the checkout is now: its commit and that commit's tree.
export async function headOfRunWorktree(wt: RunWorktree, options: WorktreeOptions = {}): Promise<{ head: string; tree: string } | { error: string }> {
  if (!asMade(wt)) return NOT_AS_MADE;
  const at = await inCheckout(wt, ['rev-parse', 'HEAD', 'HEAD^{tree}'], options);
  const [head, tree] = at.stdout.trim().split('\n');
  const id = (s?: string): s is string => /^[0-9a-f]{40,64}$/.test(s ?? '');
  return at.code === 0 && id(head) && id(tree) ? { head, tree } : { error: at.stopped ?? `git could not say where the checkout is: ${firstLine(at.stderr)}` };
}
