import { createHash } from 'node:crypto';
import { constants, copyFileSync, lstatSync, mkdirSync, rmSync, type Stats } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { refusedFolder } from '../inspectors/runner.js';
import { type CommitFiles, commitFiles, standingFiles } from '../run/commit-files.js';
import { probeRepo } from '../run/repo.js';
import type { RunWorktree } from '../run/types.js';
import { addRunFolder, addRunWorktree, commitCopy, removeRunWorktree } from '../run/worktree.js';
import { secretName, tidy } from '../tools/paths.js';
import { readGit } from '../tools/shell.js';
import { walk } from '../tools/walk.js';

const MAX_FILES = 50_000;
const MAX_BYTES = 1024 * 1024 * 1024;

// The folder as it stands, uncommitted work included, in a place of Trimates' own. at: where the folder asked
// about is in it. credentials: files named as credentials that are in the person's folder and not in the copy.
// skipped: links and nested repositories left out. commit: the same files as a commit, for a copy of the app to be made
// from, and the folder asked about in it.
export type Snapshot = { at: string; worktree?: RunWorktree; base: string; credentials: string[]; skipped: number; commit?: () => Promise<{ wt: RunWorktree; rel: string } | { error: string }>; remove: () => Promise<void> };

const stat = (path: string): Stats | undefined => {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
};

// Whether a file can be put at rel under root without going through a link: one the commit holds could lead
// out of the copy.
function clear(root: string, rel: string): boolean {
  const parts = rel.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..' || p.toLowerCase() === '.git')) return false;
  for (let i = 1; i < parts.length; i++) {
    const s = stat(join(root, ...parts.slice(0, i)));
    if (!s) return true;
    if (!s.isDirectory()) return false;
  }
  return true;
}

function put(from: string, root: string, rel: string): boolean {
  if (!stat(from)?.isFile() || !clear(root, rel)) return false;
  const to = join(root, rel);
  if (stat(to)?.isDirectory()) return false;
  mkdirSync(dirname(to), { recursive: true });
  rmSync(to, { force: true });
  copyFileSync(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  return true;
}

async function credentialsIn(folder: string, home: string, signal: AbortSignal): Promise<string[]> {
  const found: string[] = [];
  // Without .gitignore: the .env a project keeps out of git is the one most worth naming.
  const all = walk(folder, { signal, home, gitignore: false, onSecret: (rel, dir) => found.push(dir ? `${rel}/` : rel) });
  while (!(await all.next()).done);
  return found.sort();
}

export async function takeSnapshot(target: string, id: string, options: { home: string; signal: AbortSignal }): Promise<Snapshot | { error: string }> {
  const { home, signal } = options;
  const refused = refusedFolder(target, home);
  if (refused) return { error: refused };
  const repo = probeRepo(target, home);
  if (repo.kind === 'unsafe') return { error: `Trimates will not read this repository: ${repo.why}` };
  const taken = repo.kind === 'git' && repo.head ? await ofCommit(target, repo.root, repo.head, repo.dirty, id, options) : await ofFolder(target, id, options);
  if ('error' in taken) return taken;
  if (signal.aborted) {
    await taken.remove();
    return { error: 'the run was stopped' };
  }
  return taken;
}

const isSecret = (rel: string) => rel.split('/').some((p) => secretName(p));
const changedIn = (root: string, rel: string) => readGit(['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignore-submodules=all'], root)?.split('\0').flatMap((e) => (e ? [e.slice(3)] : [])).filter((file) => !rel || file.startsWith(`${rel}/`));

// What a snapshot of target would hold, read where it is and before anything is copied, for the question that comes
// first. files is left out when the commit alone says it.
export async function standing(target: string, { home, signal }: { home: string; signal: AbortSignal }): Promise<{ root: string; rel: string; head: string; files?: CommitFiles } | { error: string }> {
  const repo = probeRepo(target, home);
  if (repo.kind === 'unsafe') return { error: `Trimates will not read this repository: ${repo.why}` };
  if (repo.kind === 'git' && repo.head) {
    const rel = relative(repo.root, target);
    if (!repo.dirty) return { root: repo.root, rel, head: repo.head };
    const changed = changedIn(repo.root, rel);
    const over = commitFiles(repo.root, repo.head);
    if (!changed || !over) return { error: 'git could not list the files of this folder' };
    return { root: repo.root, rel, head: repo.head, files: standingFiles(repo.root, changed.filter((f) => !isSecret(f)), over) };
  }
  const listed: string[] = [];
  for await (const found of walk(target, { signal, home })) {
    if (!found.dir) listed.push(found.rel);
    if (listed.length > MAX_FILES) return { error: `${tidy(target, home)} holds more files than Trimates copies for one run` };
  }
  return { root: target, rel: '', head: '', files: standingFiles(target, listed) };
}

// What says that a folder is as it was, by the commit and by each file's size and times, read where it is. A touched
// file counts as a changed one. undefined when it can't be told.
export async function stateOf(target: string, { home, signal }: { home: string; signal: AbortSignal }): Promise<string | undefined> {
  const repo = probeRepo(target, home);
  if (repo.kind === 'unsafe') return undefined;
  const sum = createHash('sha256');
  const add = (root: string, rel: string) => {
    const s = stat(join(root, rel));
    sum.update(JSON.stringify([rel, s && [s.mode, s.size, s.mtimeMs, s.ctimeMs, s.ino]]));
  };
  if (repo.kind === 'git' && repo.head) {
    const changed = repo.dirty ? changedIn(repo.root, relative(repo.root, target)) : [];
    if (!changed) return undefined;
    sum.update(repo.head);
    for (const file of changed) add(repo.root, file);
  } else {
    let files = 0;
    for await (const found of walk(target, { signal, home })) {
      if (found.dir) continue;
      if (++files > MAX_FILES) return undefined;
      add(target, found.rel);
    }
  }
  return signal.aborted ? undefined : sum.digest('hex');
}

async function ofCommit(target: string, root: string, head: string, dirty: boolean, id: string, { home, signal }: { home: string; signal: AbortSignal }): Promise<Snapshot | { error: string }> {
  const wt = await addRunWorktree(root, head, id, { home, signal });
  if ('error' in wt) return wt;
  const remove = async () => void (await removeRunWorktree(wt, { home }));
  try {
    const rel = relative(root, target);
    let skipped = 0;
    const changed = dirty ? changedIn(root, rel) : [];
    if (!changed) {
      await remove();
      return { error: 'git could not list the uncommitted changes' };
    }
    const tracked = new Set((readGit(['ls-tree', '-r', '--name-only', '-z', head], root) ?? '').split('\0'));
    const inFolder = await credentialsIn(target, home, signal);
    const whole = (file: string) => (rel ? `${rel}/${file}` : file);
    const isCredential = (file: string) => inFolder.some((c) => (c.endsWith('/') ? file.startsWith(whole(c)) : file === whole(c)));
    // What is gone goes first: a folder can stand where a file or a link was.
    for (const file of changed) {
      const now = stat(join(root, file));
      const had = stat(join(wt.path, file));
      if ((!now || now.isDirectory()) && had && !had.isDirectory() && clear(wt.path, file)) rmSync(join(wt.path, file));
    }
    for (const file of changed) {
      // Kept as committed: a credential is never copied, and the checks still see that git tracks this one.
      if (!stat(join(root, file)) || isCredential(file)) continue;
      if (!put(join(root, file), wt.path, file)) skipped++;
    }
    const credentials = inFolder.filter((c) => (c.endsWith('/') ? ![...tracked].some((t) => t.startsWith(whole(c))) : !tracked.has(whole(c))));
    return { at: rel ? join(wt.path, rel) : wt.path, worktree: wt, base: `commit ${head.slice(0, 7)}${dirty ? ' and the uncommitted changes' : ''}`, credentials, skipped, commit: async () => {
      const made = dirty ? await commitCopy(wt.path, id, { home, signal }) : wt;
      return 'error' in made ? made : { wt: made, rel };
    }, remove };
  } catch (error) {
    await remove();
    return { error: `the folder could not be copied: ${(error as Error).message}` };
  }
}

async function ofFolder(target: string, id: string, { home, signal }: { home: string; signal: AbortSignal }): Promise<Snapshot | { error: string }> {
  const place = await addRunFolder(id, target, { home });
  if ('error' in place) return place;
  const remove = async () => place.remove();
  const fail = (error: string) => (place.remove(), { error });
  try {
    let skipped = 0;
    let files = 0;
    let bytes = 0;
    for await (const found of walk(target, { signal, home })) {
      if (found.dir) continue;
      const s = stat(found.path);
      if (!s?.isFile()) {
        skipped++;
        continue;
      }
      if (++files > MAX_FILES || (bytes += s.size) > MAX_BYTES) return fail(`${tidy(target, home)} holds more than Trimates copies for one run (${MAX_FILES} files or 1 GB); start it in the folder of one app`);
      if (!put(found.path, place.path, found.rel)) skipped++;
    }
    return { at: place.path, base: 'the folder as it is, with no git history', credentials: await credentialsIn(target, home, signal), skipped, commit: async () => {
      const made = await commitCopy(place.path, id, { home, signal });
      return 'error' in made ? made : { wt: made, rel: '' };
    }, remove };
  } catch (error) {
    return fail(`the folder could not be copied: ${(error as Error).message}`);
  }
}
