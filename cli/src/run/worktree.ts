import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { gitEnv, KILL_GRACE_MS, killGroup, partialCloneNote } from '../tools/shell.js';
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

const STOPPED = 'the run was stopped before its checkout was ready';
const TIMED_OUT = 'git took too long to make the run’s checkout';
const NOT_OURS = 'this checkout is not one Trimates made for a run, so Trimates leaves it alone';

const real = (path: string) => {
  try {
    return realpathSync(path);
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

const runFolders = () => real(tmpdir());

// Only a checkout one level inside a folder mkdtemp made for this run's id, in the temporary folder, is
// Trimates' own: a record naming any other place is left as it is, whatever its lock says.
function ownFolder(path: string, id: string): boolean {
  if (resolve(path) !== path) return false;
  const parent = dirname(path);
  return dirname(parent) === runFolders() && RUN_FOLDER.exec(basename(parent))?.[1] === id && basename(path) !== '';
}

// git looks for a repository in every folder above the one it starts in; see probeRepo.
const ceiling = (...folders: string[]) => ({ GIT_CEILING_DIRECTORIES: [...folders, process.env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter) });

type Limit = { signal?: AbortSignal; deadline: number };
type Ran = { code: number | null; stdout: string; stderr: string; stopped?: string };

// git in its own process group, so a timeout or a stop also ends the git it starts for the checkout itself.
function git(args: string[], cwd: string, env: Record<string, string>, limit: Limit): Promise<Ran> {
  return new Promise((done) => {
    if (limit.signal?.aborted) return done({ code: null, stdout: '', stderr: '', stopped: STOPPED });
    const left = limit.deadline - Date.now();
    if (left <= 0) return done({ code: null, stdout: '', stderr: '', stopped: TIMED_OUT });
    const child = spawn('git', ['--no-pager', ...args], { cwd, env: gitEnv(env), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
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
  if (records(commonDir).some(owns)) await git(['--git-dir', commonDir, 'worktree', 'remove', '--force', '--force', path], runFolders(), {}, limit);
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
  if (options.signal?.aborted) return { error: STOPPED };

  const limit = { signal: options.signal, deadline: Date.now() + (options.timeoutMs ?? WORKTREE_TIMEOUT_MS) };
  const reason = lockReason(id);
  let parent: string;
  try {
    parent = real(await mkdtemp(join(tmpdir(), `trimates-run-${id}-`)));
  } catch (error) {
    return { error: `Trimates could not make a temporary folder for the run’s checkout: ${(error as Error).message}` };
  }
  // Named after the project folder, so tools that read the folder's name see the project's.
  const path = join(parent, basename(state.root) || 'checkout');
  const hadRecords = existsSync(join(state.commonDir, 'worktrees'));
  const made = await make(state.root, state.commonDir, path, head, reason, home, limit);
  if ('error' in made || options.signal?.aborted) {
    await discard(state.commonDir, path, (r) => r.locked === reason || r.gitdir === join(path, '.git'), !hadRecords);
    return 'error' in made ? made : { error: STOPPED };
  }
  return { ...made, id };
}

async function make(root: string, commonDir: string, path: string, head: string, reason: string, home: string, limit: Limit): Promise<Omit<RunWorktree, 'id'> | { error: string }> {
  // --lock with its reason is written with the record, before the checkout, so no prune can take a record
  // that is half made, and every record of a run carries its owner from the start.
  const added = await git(['worktree', 'add', '--quiet', '--detach', '--lock', '--reason', reason, path, head], root, ceiling(real(home)), limit);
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
  return { path, gitDir, commonDir, head };
}

// Takes away a run's checkout and git's record of it, and nothing else: a checkout outside Trimates' own
// folders, or a record without a run's lock, is refused.
export async function removeRunWorktree(wt: RunWorktree): Promise<{ removed: true } | { error: string }> {
  if (!RUN_ID.test(wt.id) || !ownFolder(wt.path, wt.id) || dirname(wt.gitDir) !== join(wt.commonDir, 'worktrees')) return { error: NOT_OURS };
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
// folder is gone, in Trimates' own folders. Returns the paths it took away.
export async function pruneRunWorktrees(root: string, options: WorktreeOptions = {}): Promise<string[]> {
  const home = options.home ?? homedir();
  const state = probeRepo(root, home);
  if (state.kind !== 'git') return [];
  const list = await git(['worktree', 'list', '--porcelain', '-z'], state.root, ceiling(real(home)), { signal: options.signal, deadline: Date.now() + (options.timeoutMs ?? WORKTREE_TIMEOUT_MS) });
  if (list.code !== 0) return [];
  const removed: string[] = [];
  for (const entry of listed(list.stdout)) {
    const lock = LOCK_REASON.exec(entry.locked ?? '');
    if (!lock || !ownFolder(entry.path, lock[1]!)) continue;
    if (alive(Number(lock[2])) && existsSync(entry.path)) continue;
    const record = records(state.commonDir).find((r) => r.gitdir === join(entry.path, '.git') && r.locked === entry.locked);
    if (!record) continue;
    const gone = await removeRunWorktree({ id: lock[1]!, path: entry.path, gitDir: record.dir, commonDir: state.commonDir, head: '' });
    if ('removed' in gone) removed.push(entry.path);
  }
  return removed;
}
