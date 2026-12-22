import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter } from 'node:path';
import { withoutInheritedGit } from '../tools/git-location.js';
import { KILL_GRACE_MS, killGroup } from '../tools/shell.js';

// A branch a fix run made, and only one: merge_run never touches another.
export const FIX_BRANCH = /^trimates\/kerckhoffs\/[A-Za-z0-9]{1,40}$/;
const MERGE_TIMEOUT_MS = 120_000;

type Ran = { code: number | null; stdout: string; stderr: string; stopped?: string };

// git and gh as the person runs them, so a push can use their credentials, but never waiting on a prompt:
// in a session of its own, with no terminal to ask on, and git's prompt for a password off. git's hooks stay
// off, as for every git Trimates runs: the repository's own code does not run.
function run(program: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<Ran> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let stopped: string | undefined;
    const child = spawn(program, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => (stdout = (stdout + d).slice(-200_000)));
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-20_000)));
    const stop = (why: string) => {
      stopped ??= why;
      if (child.pid) killGroup(child.pid, 'SIGTERM');
      setTimeout(() => child.pid && killGroup(child.pid, 'SIGKILL'), KILL_GRACE_MS).unref();
    };
    const timer = setTimeout(() => stop(`${program.split('/').pop()} did not finish within ${MERGE_TIMEOUT_MS / 1000}s`), MERGE_TIMEOUT_MS);
    const onAbort = () => stop('it was stopped');
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => (stderr += e.message));
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code, stdout, stderr, ...(stopped ? { stopped } : {}) });
    });
  });
}

const real = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
const firstLine = (s: string) => s.trim().split('\n')[0]?.slice(0, 300) || 'git gave no reason';

export function mergeEnv(env: NodeJS.ProcessEnv, home = homedir()): NodeJS.ProcessEnv {
  return { ...withoutInheritedGit(env), GIT_CEILING_DIRECTORIES: [real(home), env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter), GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' };
}
const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null'];
const git = (args: string[], root: string, env: NodeJS.ProcessEnv, signal?: AbortSignal) => run('git', [...NO_HOOKS, ...args], root, env, signal);

// A remote's address as it can be shown: a user name or token written into it is left out.
export const shownUrl = (url: string) => url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1').slice(0, 300);

export type BranchState = {
  branch: string;
  // The branch checked out in the folder, or undefined when HEAD is detached.
  current?: string;
  subjects: string[];
  // Tracked files with changes not committed; untracked files are left to git, which refuses to overwrite one.
  dirty: boolean;
  remote?: { name: string; url: string };
};

// What merging the branch would bring in, and where it could go.
export async function branchState(root: string, branch: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<BranchState | { error: string }> {
  if (!FIX_BRANCH.test(branch)) return { error: `${branch.slice(0, 80)} is not a branch a fix run made` };
  const exists = await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], root, env, signal);
  if (exists.code !== 0) return { error: `there is no branch ${branch} in this repository` };
  const head = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], root, env, signal);
  const current = head.code === 0 ? head.stdout.trim() : undefined;
  const log = await git(['log', '--reverse', '--format=%s', `HEAD..refs/heads/${branch}`], root, env, signal);
  if (log.code !== 0) return { error: `git could not list the branch's commits: ${firstLine(log.stderr)}` };
  const status = await git(['status', '--porcelain', '--untracked-files=no'], root, env, signal);
  if (status.code !== 0) return { error: `git could not tell whether the folder has changes: ${firstLine(status.stderr)}` };
  const remotes = await git(['remote'], root, env, signal);
  const names = remotes.stdout.split('\n').filter(Boolean);
  const name = names.includes('origin') ? 'origin' : names.length === 1 ? names[0]! : undefined;
  const url = name ? (await git(['remote', 'get-url', name], root, env, signal)).stdout.trim() : '';
  return { branch, ...(current ? { current } : {}), subjects: log.stdout.split('\n').filter(Boolean).slice(0, 50), dirty: status.stdout.trim() !== '', ...(name && url ? { remote: { name, url: shownUrl(url) } } : {}) };
}

export async function mergeLocally(root: string, branch: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ merged: string } | { error: string }> {
  const r = await git(['merge', '--no-ff', '--no-edit', `refs/heads/${branch}`], root, env, signal);
  if (r.code === 0) {
    const at = await git(['rev-parse', 'HEAD'], root, env, signal);
    return { merged: at.stdout.trim() };
  }
  // A merge stopped halfway leaves the folder in its middle: put it back as it was.
  const conflicted = await git(['diff', '--name-only', '--diff-filter=U'], root, env, signal);
  await git(['merge', '--abort'], root, env, signal);
  const files = conflicted.stdout.split('\n').filter(Boolean);
  return { error: r.stopped ?? (files.length ? `the branch conflicts with ${files.slice(0, 10).join(', ')}, so nothing was merged` : `git could not merge it: ${firstLine(r.stderr || r.stdout)}`) };
}

export async function pushBranch(root: string, remote: string, branch: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ pushed: true } | { error: string }> {
  const r = await git(['push', '--no-verify', remote, `refs/heads/${branch}:refs/heads/${branch}`], root, env, signal);
  return r.code === 0 ? { pushed: true } : { error: r.stopped ?? `git could not push it: ${firstLine(r.stderr)}` };
}

export async function openPullRequest(gh: string, root: string, branch: string, base: string, title: string, body: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<{ url: string } | { error: string }> {
  const r = await run(gh, ['pr', 'create', '--head', branch, '--base', base, '--title', title, '--body', body], root, env, signal);
  const url = r.stdout.split('\n').map((l) => l.trim()).find((l) => /^https:\/\/[^\s]+\/pull\/\d+$/.test(l));
  if (r.code === 0 && url) return { url };
  return { error: r.stopped ?? `gh could not open the pull request: ${firstLine(r.stderr || r.stdout)}` };
}
