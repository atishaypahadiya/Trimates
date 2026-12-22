import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { withoutGitLocation } from '../tools/git-location.js';
import { gitConfigFiles, gitGuards, gitPrograms } from './git-programs.js';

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
  // As named, not resolved: the fence resolves it and guards each link along the way as itself.
  it('is the folder as named, from a subfolder of the project too', () => {
    const r = repo();
    const hooks = join(temp('hooks'), 'hooks');
    mkdirSync(hooks);
    set(r.root, 'core.hooksPath', hooks.replace(/^\/private/, ''));
    expect(gitPrograms(join(r.root, 'src'), r.home, r.env)).toEqual([hooks.replace(/^\/private/, '')]);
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
    const cases: [string, string[]][] = [
      ['/opt/watch/query --json', ['/opt/watch/query']],
      ['~/bin/fsmonitor arg', [join(r.home, 'bin', 'fsmonitor')]],
      // A quoted path is guarded whole, and its first piece too, as guarding more costs nothing.
      ["'/opt/my tools/query' --json", ['/opt/my tools/query', '/opt/my', join(r.root, 'tools', 'query')]],
      ['./tools/fsmonitor', [join(r.root, 'tools', 'fsmonitor')]],
    ];
    for (const [value, programs] of cases) {
      set(r.root, 'core.fsmonitor', value);
      expect(gitPrograms(join(r.root, 'src'), r.home, r.env).sort(), value).toEqual([...programs].sort());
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

describe('a command git runs from its config', () => {
  it('is guarded by every path in it, not only its first word, as sh -c or env can run another', () => {
    const r = repo();
    const cases: [string, string, string[]][] = [
      ['core.fsmonitor', 'sh -c /opt/watch/query', ['/bin/sh', '/opt/watch/query']],
      ['core.fsmonitor', '/usr/bin/env FOO=1 /opt/watch/query --root=/opt/watch/root', ['/usr/bin/env', '/opt/watch/query', '/opt/watch/root']],
      ['core.sshCommand', 'ssh -i /opt/keys/deploy -F ~/ssh-config', ['/usr/bin/ssh', '/opt/keys/deploy', join(r.home, 'ssh-config')]],
    ];
    for (const [key, value, paths] of cases) {
      set(r.root, key, value);
      expect(gitPrograms(r.root, r.home, r.env).sort(), value).toEqual([...paths].sort());
      git(r.root, 'config', '--unset', key);
    }
  });

  it('is any of the settings that name a program, and none that do not', () => {
    const r = repo();
    const programs: [string, string][] = [
      ['core.editor', '/opt/bin/editor'],
      ['core.pager', '/opt/bin/pager'],
      ['core.askPass', '/opt/bin/askpass'],
      ['sequence.editor', '/opt/bin/seq-editor'],
      ['diff.external', '/opt/bin/diff'],
      ['diff.word.textconv', '/opt/bin/textconv'],
      ['merge.ours.driver', '/opt/bin/merge %O %A %B'],
      ['filter.lfs.smudge', '/opt/bin/lfs smudge'],
      ['filter.lfs.process', '/opt/bin/lfs-process'],
      ['gpg.program', '/opt/bin/gpg'],
      ['gpg.ssh.program', '/opt/bin/ssh-keygen'],
      ['credential.helper', '/opt/bin/helper'],
      ['credential.https://example.com.helper', '/opt/bin/site-helper'],
      ['hook.lint.command', '/opt/bin/lint'],
      ['alias.go', '!/opt/bin/go-alias'],
      ['pager.log', '/opt/bin/log-pager'],
      ['uploadpack.packObjectsHook', '/opt/bin/pack-hook'],
    ];
    for (const [key, value] of programs) set(r.root, key, value);
    // Values that are not programs, or name no path: an alias of git's own commands, a boolean pager, places.
    const places: [string, string][] = [['alias.st', 'status /opt/not-a-program'], ['pager.diff', 'false'], ['safe.directory', '/opt/work'], ['core.excludesFile', '/opt/ignore'], ['remote.origin.url', 'https://example.com/shop.git']];
    for (const [key, value] of places) set(r.root, key, value);
    expect(gitPrograms(r.root, r.home, r.env).sort()).toEqual(['/opt/bin/askpass', '/opt/bin/diff', '/opt/bin/editor', '/opt/bin/go-alias', '/opt/bin/gpg', '/opt/bin/helper', '/opt/bin/lfs', '/opt/bin/lfs-process', '/opt/bin/lint', '/opt/bin/log-pager', '/opt/bin/merge', '/opt/bin/pack-hook', '/opt/bin/pager', '/opt/bin/seq-editor', '/opt/bin/site-helper', '/opt/bin/ssh-keygen', '/opt/bin/textconv']);
  });
});

describe('the config files git read them from', () => {
  // A config file in a temporary folder could be rewritten to name a new hooks folder or program.
  it('are each file git read, the global and every file one includes, and never the command line', () => {
    const r = repo();
    const elsewhere = temp('included');
    const included = join(elsewhere, 'more.gitconfig');
    writeFileSync(included, '[core]\n\tpager = less\n');
    set(r.root, 'include.path', included);
    writeFileSync(r.global, '[user]\n\tname = t\n');
    expect(gitConfigFiles(join(r.root, 'src'), r.home, r.env).sort()).toEqual([join(r.root, '.git', 'config'), included, r.global].sort());
    expect(gitConfigFiles(r.root, r.home, { ...r.env, GIT_CONFIG_GLOBAL: '/dev/null' }).sort()).toEqual([join(r.root, '.git', 'config'), included].sort());
  });

  it('are also the ones that set nothing yet: the global git would read, and a file an include names that is not there', () => {
    const r = repo();
    writeFileSync(r.global, '');
    set(r.root, 'include.path', '../later.gitconfig');
    expect(gitConfigFiles(r.root, r.home, r.env).sort()).toEqual([join(r.root, '.git', 'config'), join(r.root, '.git', '..', 'later.gitconfig').replace('/.git/..', ''), r.global].sort());
    const { GIT_CONFIG_GLOBAL: _, ...noGlobal } = r.env;
    expect(gitConfigFiles(r.root, r.home, noGlobal)).toEqual(expect.arrayContaining([join(r.home, '.gitconfig'), join(r.home, '.config', 'git', 'config')]));
  });

  it('and the programs come from one look at git, both together', () => {
    const r = repo();
    set(r.root, 'core.hooksPath', '/opt/hooks');
    expect(gitGuards(r.root, r.home, r.env).sort()).toEqual(['/opt/hooks', join(r.root, '.git', 'config'), r.global].sort());
  });
});

describe('a command written with the shell in it', () => {
  it('is read with its variables and escapes as the shell would, and every path anywhere in it is guarded', () => {
    const r = repo();
    const env = { ...r.env, TOOLS: '/opt/tools' };
    const cases: [string, string[]][] = [
      ['$HOME/bin/fsm', [join(r.home, 'bin', 'fsm')]],
      ['${TOOLS}/fsm --x', ['/opt/tools/fsm']],
      ['/opt/my\\ tools/fsm', ['/opt/my tools/fsm']],
      ['`cat /opt/which`', ['/opt/which']],
      ['"$(cat /opt/which2)"', ['/opt/which2']],
      // Pieces next to each other are one word, quoted or not.
      ["/opt/'my tools'/fsm", ['/opt/my tools/fsm']],
      ['/opt/"$TOOLS"x/fsm', ['/opt//opt/toolsx/fsm']],
      // Nothing is filled in inside single quotes: the program is the path as written.
      ["'/opt/$TOOLS/fsm'", ['/opt/$TOOLS/fsm']],
      // A quoted word sh -c runs is a command of its own, whose program is its first word; read as a path
      // too, it is guarded as one, since guarding more costs nothing.
      ["sh -c '/opt/run me/fsm --x'", ['/bin/sh', '/opt/run', '/opt/run me/fsm --x', join(r.root, 'me', 'fsm')]],
    ];
    for (const [value, paths] of cases) {
      set(r.root, 'core.fsmonitor', value);
      expect(gitPrograms(r.root, r.home, env), value).toEqual(expect.arrayContaining(paths));
      if (value.startsWith('sh -c')) expect(gitPrograms(r.root, r.home, env).sort()).toEqual([...paths].sort());
    }
  });
});

describe('a setting git reads more than once, and the rest that name a program', () => {
  it('guards every value of it, and the settings that run tools, transports and submodule updates', () => {
    const r = repo();
    git(r.root, 'config', '--add', 'credential.helper', '/opt/bin/helper-one');
    git(r.root, 'config', '--add', 'credential.helper', '/opt/bin/helper-two');
    for (const [key, value] of [
      ['mergetool.mine.cmd', '/opt/bin/mergetool $LOCAL'],
      ['difftool.mine.path', '/opt/bin/difftool'],
      ['remote.origin.uploadpack', '/opt/bin/upload-pack'],
      ['remote.origin.receivepack', '/opt/bin/receive-pack'],
      ['submodule.lib.update', '!/opt/bin/update'],
      ['sendemail.smtpServer', '/opt/bin/sendmail'],
    ] as [string, string][])
      set(r.root, key, value);
    expect(gitPrograms(r.root, r.home, r.env).sort()).toEqual(['/opt/bin/difftool', '/opt/bin/helper-one', '/opt/bin/helper-two', '/opt/bin/mergetool', '/opt/bin/receive-pack', '/opt/bin/sendmail', '/opt/bin/update', '/opt/bin/upload-pack']);
  });
});
