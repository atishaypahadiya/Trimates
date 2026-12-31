import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, posix, resolve, sep } from 'node:path';
import { PLAIN_FOLDER } from './apps.js';
import type { CommitFiles } from './commit-files.js';
import { gitEnv, repoRisk } from '../tools/shell.js';

export type RepoState = { kind: 'none' } | { kind: 'unsafe'; why: string } | { kind: 'git'; root: string; commonDir: string; head: string | null; dirty: boolean };

const NO_ANSWER = 'git did not answer in this folder, so Trimates cannot tell what state its repository is in';
const NOT_OWN = 'the .git in this folder leads to a repository that is not this folder’s own, so Trimates leaves it alone';

const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

const isFolder = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const exists = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

const read = (path: string) => {
  try {
    return readFileSync(path, 'utf8').replace(/\n$/, '');
  } catch {
    return undefined;
  }
};

// Whether the git directory git found for the folder at root is that folder's own. A .git folder can name
// another repository as its common dir, and a .git file can name any git directory, so a folder someone
// handed over could have a run write its record into another repository's .git and check out its code.
// Only the layouts git itself makes are taken: a repository's own .git folder; a linked worktree's record,
// whose gitdir file, git's back-link, names this folder's .git; and a submodule's folder under the .git/modules
// of a folder above, whose core.worktree is this folder. All paths are real ones.
export function ownGitDir(root: string, gitDir: string, commonDir: string): boolean {
  const dotGit = join(root, '.git');
  const stat = lstatSync(dotGit, { throwIfNoEntry: false });
  if (stat?.isDirectory()) return gitDir === dotGit && commonDir === gitDir && !exists(join(gitDir, 'commondir'));
  if (!stat?.isFile()) return false;
  if (dirname(gitDir) === join(commonDir, 'worktrees')) {
    const back = read(join(gitDir, 'gitdir'));
    return back !== undefined && real(resolve(gitDir, back)) === dotGit;
  }
  if (commonDir !== gitDir || exists(join(gitDir, 'commondir'))) return false;
  for (let above = dirname(root); ; above = dirname(above)) {
    if (gitDir.startsWith(join(above, '.git', 'modules') + sep)) {
      const config = spawnSync('git', ['config', '--file', join(gitDir, 'config'), '--get', 'core.worktree'], { cwd: gitDir, env: gitEnv(), stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
      const worktree = config.status === 0 ? config.stdout.toString().replace(/\n$/, '') : '';
      return worktree !== '' && real(resolve(gitDir, worktree)) === root;
    }
    if (dirname(above) === above) return false;
  }
}

// What git says about the project folder, read without writing to it or running anything the repository
// set up. home is a parameter only so tests can stand in a folder for it.
export function probeRepo(dir: string, home = homedir()): RepoState {
  if (!isFolder(dir)) return { kind: 'none' };
  // git looks for a repository in every folder above the one it starts in, so a project under a home folder
  // kept in git (dotfiles) would be read as part of that repository, with its settings. Stopping at the home
  // folder still finds a repository the person opened, or the one around a subfolder they opened, since a
  // project lives below home. A ceiling at the folder itself would lose that, and a check that the top
  // level is the folder would refuse it. The settings are checked with the same ceiling, so they are those
  // of the repository the probe then reads.
  // Replace refs would have git read another commit's tree, or another tag's target, in place of HEAD's.
  const ceiling = { GIT_CEILING_DIRECTORIES: [real(home), process.env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter), GIT_NO_REPLACE_OBJECTS: '1' };
  const why = repoRisk(dir, ceiling);
  if (why) return { kind: 'unsafe', why };

  const git = (args: string[]) =>
    spawnSync('git', ['--no-pager', '--no-optional-locks', ...args], { cwd: dir, env: gitEnv(ceiling), stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });

  const where = git(['rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir']);
  if (where.status === null) return { kind: 'unsafe', why: NO_ANSWER };
  if (where.status !== 0) return { kind: 'none' };
  const paths = where.stdout.toString().replace(/\n$/, '').split('\n');
  if (paths.length !== 3) return { kind: 'unsafe', why: 'git named a folder with a line break in it, which Trimates cannot read plainly' };
  const [root, gitDir, commonDir] = paths.map((p) => real(p)) as [string, string, string];
  if (!ownGitDir(root, gitDir, commonDir)) return { kind: 'unsafe', why: NOT_OWN };

  // HEAD can name an annotated tag, whose own id is not a commit's.
  const head = git(['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  if (head.status === null) return { kind: 'unsafe', why: NO_ANSWER };

  // A repository nested inside keeps its own settings, which the check above never read, and status would
  // run its filters to see whether it changed, so status leaves nested repositories out.
  const status = git(['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=all']);
  if (status.status !== 0) return { kind: 'unsafe', why: NO_ANSWER };

  // A run saves how the app starts in TRIMATES.md and reads that file where it is, so it alone is no code left out.
  const changed = status.stdout.toString().split('\0').filter((e) => e && !/^(?:\?\?| M|M |MM|A |AM) (?:.*\/)?TRIMATES\.md$/.test(e));
  return { kind: 'git', root, commonDir, head: head.status === 0 ? head.stdout.toString().trim() : null, dirty: changed.length > 0 };
}

// What a checkout of the commit holds that the code does not: git worktree add fills in no submodule, and
// a file kept in Git LFS is its pointer until git lfs fetches it. A run must say so rather than read as whole.
export function committedGaps(root: string, head: string, rel: string): string[] {
  const git = (args: string[]) => spawnSync('git', ['--no-pager', '--no-optional-locks', ...args], { cwd: root, env: gitEnv({ GIT_NO_REPLACE_OBJECTS: '1' }), stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, maxBuffer: 256 * 1024 * 1024 });
  const gaps: string[] = [];
  const tree = git(['ls-tree', '-r', '-z', head, '--', rel || '.']);
  const subs = (tree.status === 0 ? tree.stdout.toString().split('\0') : []).flatMap((e) => (e.startsWith('160000 ') ? [e.slice(e.indexOf('\t') + 1)] : []));
  if (subs.length) {
    const named = subs.length > 3 ? `${subs.slice(0, 3).join(', ')} and ${subs.length - 3} more` : subs.length > 1 ? `${subs.slice(0, -1).join(', ')} and ${subs.at(-1)}` : subs[0];
    gaps.push(`the submodule${subs.length > 1 ? 's' : ''} ${named}, which the checkout does not hold`);
  }
  if (git(['grep', '-q', '-e', 'filter=lfs', head, '--', '.gitattributes', ':(glob)**/.gitattributes']).status === 0) gaps.push('files kept in Git LFS, read as their pointers');
  return gaps;
}

// The name and email git commits under in this repository, as the person set them, or undefined when either is
// not set: git would otherwise make one up from the account and host names.
export function gitIdentity(root: string, home = homedir()): { name: string; email: string } | undefined {
  const env = gitEnv({ GIT_CEILING_DIRECTORIES: [real(home), process.env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter) });
  const get = (key: string) => {
    const r = spawnSync('git', ['--no-pager', 'config', '--get', key], { cwd: root, env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
    const value = r.status === 0 ? r.stdout.toString().trim() : '';
    return value && !/[\u0000-\u001f\u007f<>]/.test(value) ? value : undefined;
  };
  const name = get('user.name');
  const email = get('user.email');
  return name && email ? { name, email } : undefined;
}

// The folders .gitmodules names that hold no file in the commit, so are empty wherever a copy of it is made: a commit
// holds only where a submodule is, and fetching it into the person's own folder puts nothing in the copy.
export function emptySubmodules(files: Pick<CommitFiles, 'files' | 'read'>): string[] {
  const paths = [...(files.read('.gitmodules') ?? '').matchAll(/^\s*path\s*=\s*"?([^"\r\n]+?)"?\s*$/gm)].map((m) => posix.normalize(m[1]!).replace(/\/$/, ''));
  return [...new Set(paths)].filter((p) => PLAIN_FOLDER.test(p) && !p.split('/').includes('..') && !files.files.some((f) => f.startsWith(`${p}/`))).slice(0, 20);
}

// Which of them what failed names, by its path or by an import that leads into it.
export function submoduleNamed(empty: string[], said: string, dir: string): string | undefined {
  const reached = said.split('\n').flatMap((l) => {
    const from = /^\W*([\w@./-]{1,200}\.[cm]?[jt]sx?)[(:]\d/.exec(l)?.[1];
    return [...l.matchAll(/['"](\.{1,2}\/[\w@./-]{1,200})['"]/g)].map((m) => posix.join(dir, from ? posix.dirname(from) : '', m[1]!));
  });
  const whole = (p: string) => new RegExp(`(?:^|[^\\w.-])${p.replace(/[.\\+*?^$()[\]{}|]/g, '\\$&')}(?![\\w-])`).test(said);
  return empty.find((p) => reached.some((r) => r === p || r.startsWith(`${p}/`)) || whole(p));
}
