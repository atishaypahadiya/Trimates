import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { withoutGitLocation } from '../tools/git-location.js';
import { gitPrograms } from './git-programs.js';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `trimates-${name}-`)));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const setupEnv = { ...withoutGitLocation(process.env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: setupEnv, encoding: 'utf8' }).trim();

// A repository under a home folder of the test's own, with no global or system config but what a test gives.
function repo() {
  const home = temp('home');
  const root = join(home, 'shop');
  mkdirSync(join(root, 'src'), { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  const global = join(home, 'gitconfig');
  writeFileSync(global, '');
  return { home, root, env: { GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1', PATH: '/usr/bin:/bin' } as NodeJS.ProcessEnv, global };
}

const set = (root: string, key: string, value: string) => git(root, 'config', key, value);

describe('core.hooksPath', () => {
  it('is the folder named, real, from a subfolder of the project too', () => {
    const r = repo();
    const hooks = join(temp('hooks'), 'hooks');
    mkdirSync(hooks);
    set(r.root, 'core.hooksPath', hooks.replace(/^\/private/, ''));
    expect(gitPrograms(join(r.root, 'src'), r.home, r.env)).toEqual([hooks]);
  });

  it('relative, is taken from the top of the working tree, as git runs hooks there', () => {
    const r = repo();
    set(r.root, 'core.hooksPath', '../shared-hooks');
    expect(gitPrograms(join(r.root, 'src'), r.home, r.env)).toEqual([join(r.home, 'shared-hooks')]);
  });

  it('with ~, is under the home folder; one not there yet is named as it would be made', () => {
    const r = repo();
    writeFileSync(r.global, '[core]\n\thooksPath = ~/githooks/new\n');
    expect(gitPrograms(r.root, r.home, r.env)).toEqual([join(r.home, 'githooks', 'new')]);
  });

  it('is the last one set, the local over the global, outside a repository the global alone', () => {
    const r = repo();
    writeFileSync(r.global, '[core]\n\thooksPath = /opt/global-hooks\n');
    expect(gitPrograms(r.root, r.home, r.env)).toEqual(['/opt/global-hooks']);
    set(r.root, 'core.hooksPath', '/opt/local-hooks');
    expect(gitPrograms(r.root, r.home, r.env)).toEqual(['/opt/local-hooks']);
    expect(gitPrograms(temp('plain'), r.home, r.env)).toEqual(['/opt/global-hooks']);
  });

  it("is never Trimates' own setting, which comes in the command scope", () => {
    const r = repo();
    set(r.root, 'core.hooksPath', '/opt/local-hooks');
    set(r.root, 'core.fsmonitor', '/opt/fsmonitor');
    // Every git gitPrograms runs gets core.hooksPath=/dev/null and core.fsmonitor=false; were the command
    // scope read, the last values would be those, and the person's own would be lost.
    expect(gitPrograms(r.root, r.home, r.env)).toEqual(['/opt/local-hooks', '/opt/fsmonitor']);
  });

  it('is dropped when it is the home folder, a folder above it, / or /dev/null, which a fence cannot refuse', () => {
    const r = repo();
    for (const value of ['~', r.home, dirname(r.home), '/', '/dev/null']) {
      set(r.root, 'core.hooksPath', value);
      expect(gitPrograms(r.root, r.home, r.env), value).toEqual([]);
    }
  });
});

describe('core.fsmonitor', () => {
  it('as a boolean is the builtin daemon, with no program to protect', () => {
    const r = repo();
    for (const value of ['true', 'FALSE', 'Yes', 'no', 'on', 'OFF', '1', '0']) {
      set(r.root, 'core.fsmonitor', value);
      expect(gitPrograms(r.root, r.home, r.env), value).toEqual([]);
    }
    writeFileSync(join(r.root, '.git', 'config'), '[core]\n\tfsmonitor\n');
    expect(gitPrograms(r.root, r.home, r.env)).toEqual([]);
  });

  it('is the first word of the command, absolute, by ~, quoted, or relative to the top of the working tree', () => {
    const r = repo();
    const cases: [string, string][] = [
      ['/opt/watch/query --json', '/opt/watch/query'],
      ['~/bin/fsmonitor arg', join(r.home, 'bin', 'fsmonitor')],
      ["'/opt/my tools/query' --json", '/opt/my tools/query'],
      ['./tools/fsmonitor', join(r.root, 'tools', 'fsmonitor')],
    ];
    for (const [value, program] of cases) {
      set(r.root, 'core.fsmonitor', value);
      expect(gitPrograms(join(r.root, 'src'), r.home, r.env), value).toEqual([program]);
    }
  });

  it('named bare, is the program found on the PATH given, or nothing when there is none', () => {
    const r = repo();
    const bin = temp('bin');
    writeFileSync(join(bin, 'fsmonitor-helper'), '#!/bin/sh\n');
    chmodSync(join(bin, 'fsmonitor-helper'), 0o755);
    set(r.root, 'core.fsmonitor', 'fsmonitor-helper --since');
    expect(gitPrograms(r.root, r.home, { ...r.env, PATH: `/usr/bin:${bin}` })).toEqual([join(bin, 'fsmonitor-helper')]);
    expect(gitPrograms(r.root, r.home, r.env)).toEqual([]);
  });
});

describe('when git cannot say', () => {
  it('is empty, and does not throw', () => {
    const r = repo();
    writeFileSync(join(r.root, '.git', 'config'), '[core\n\thooksPath = /opt/hooks\n');
    expect(gitPrograms(r.root, r.home, r.env)).toEqual([]);
    expect(gitPrograms(join(r.home, 'gone'), r.home, r.env)).toEqual([]);
  });
});
