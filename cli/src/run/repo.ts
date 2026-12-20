import { spawnSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, resolve } from 'node:path';
import { GIT_SAFETY, repoRisk } from '../tools/shell.js';

export type RepoState = { kind: 'none' } | { kind: 'unsafe'; why: string } | { kind: 'git'; root: string; commonDir: string; head: string | null; dirty: boolean };

const NO_ANSWER = 'git did not answer in this folder, so Trimates cannot tell what state its repository is in';

const real = (path: string) => {
  try {
    return realpathSync(path);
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
  const ceiling = { GIT_CEILING_DIRECTORIES: [real(home), process.env.GIT_CEILING_DIRECTORIES].filter(Boolean).join(delimiter) };
  const why = repoRisk(dir, ceiling);
  if (why) return { kind: 'unsafe', why };

  const git = (args: string[]) =>
    spawnSync('git', ['--no-pager', '--no-optional-locks', ...args], { cwd: dir, env: { ...process.env, ...ceiling, ...GIT_SAFETY }, stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });

  const where = git(['rev-parse', '--show-toplevel', '--git-common-dir']);
  if (where.status === null) return { kind: 'unsafe', why: NO_ANSWER };
  if (where.status !== 0) return { kind: 'none' };
  const paths = where.stdout.toString().replace(/\n$/, '').split('\n');
  if (paths.length !== 2) return { kind: 'unsafe', why: 'git named a folder with a line break in it, which Trimates cannot read plainly' };
  // git prints the common dir relative to the folder it ran in, unless it is elsewhere, as a worktree's is.
  const [root, commonDir] = [real(paths[0]!), real(resolve(dir, paths[1]!))];

  const head = git(['rev-parse', '--verify', '-q', 'HEAD']);
  if (head.status === null) return { kind: 'unsafe', why: NO_ANSWER };

  // A repository nested inside keeps its own settings, which the check above never read, and status would
  // run its filters to see whether it changed, so status leaves nested repositories out.
  const status = git(['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=all']);
  if (status.status !== 0) return { kind: 'unsafe', why: NO_ANSWER };

  return { kind: 'git', root, commonDir, head: head.status === 0 ? head.stdout.toString().trim() : null, dirty: status.stdout.length > 0 };
}
