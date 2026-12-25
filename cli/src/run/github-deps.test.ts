import { describe, expect, it } from 'vitest';
import { gitHubDeps, gitHubLeftSaid } from './github-deps.js';

const A = 'a'.repeat(40);
const B = '0123456789abcdef0123456789abcdef01234567';
const of = (files: Record<string, string>) => gitHubDeps((f) => files[f]);
const pkg = (dependencies: Record<string, string>) => JSON.stringify({ name: 'x', repository: 'github:me/x', dependencies });

describe('gitHubDeps', () => {
  it('reads the exact commit each package manager writes down', () => {
    const forms: [string, string, string?][] = [
      ['package-lock.json', `{"packages":{"node_modules/r":{"resolved":"git+ssh://git@github.com/o/r.git#${A}"}}}`],
      ['package-lock.json', `{"dependencies":{"r":{"version":"git+https://github.com/o/r.git#${A}","from":"r@github:o/r"}}}`],
      ['package-lock.json', `{"packages":{"node_modules/r":{"resolved":"git://github.com/o/r.git#${A}"}}}`],
      ['package-lock.json', `{"packages":{"node_modules/r":{"resolved":"https://codeload.github.com/o/r/tar.gz/${A}"}}}`],
      ['pnpm-lock.yaml', `  r@https://codeload.github.com/o/r/tar.gz/${A}:\n    resolution: {tarball: https://codeload.github.com/o/r/tar.gz/${A}}\n`],
      ['pnpm-lock.yaml', `    resolution: {commit: ${A}, repo: git@github.com:o/r.git, type: git}\n`],
      ['pnpm-lock.yaml', `    resolution:\n      type: git\n      repo: https://github.com/o/r\n      commit: ${A}\n`],
      ['yarn.lock', `"r@github:o/r":\n  version "1.0.0"\n  resolved "https://codeload.github.com/o/r/tar.gz/${A}"\n`],
      ['yarn.lock', `"r@git+ssh://git@github.com/o/r.git":\n  resolved "git+ssh://git@github.com/o/r.git#${A}"\n`],
      ['yarn.lock', `  resolution: "r@https://github.com/o/r.git#commit=${A}"\n`],
      ['bun.lock', `    "r": ["r@git+ssh://git@github.com/o/r.git#${A}", {}, "${A}"],\n`],
      ['bun.lock', `    "r": ["r@github:o/r#aaaaaaa", {}, "o-r-aaaaaaa"],\n`, 'aaaaaaa'],
    ];
    for (const [name, text, commit] of forms) expect([name, text, of({ [name]: text, 'package.json': pkg({ r: 'github:o/r' }) })]).toEqual([name, text, { fetch: [{ repo: 'o/r', commit: commit ?? A }], left: [] }]);
  });

  it('takes each once, and nothing the lockfile only names', () => {
    const lock = `{"packages":{"node_modules/r":{"resolved":"git+ssh://git@github.com/O/r.js.git#${B}","funding":"https://github.com/sponsors/o"},"node_modules/s":{"resolved":"git+ssh://git@github.com/O/r.js.git#${B}"},"node_modules/t":{"resolved":"https://registry.npmjs.org/t/-/t-1.tgz","homepage":"https://github.com/o/t#readme"}}}`;
    expect(of({ 'package-lock.json': lock, 'package.json': pkg({ t: '^1' }) })).toEqual({ fetch: [{ repo: 'O/r.js', commit: B }], left: [] });
    expect(of({ 'yarn.lock': `resolved "git+https://github.com/../r.git#${A}"\nresolved "git+https://gitlab.com/o/r.git#${A}"\nresolved "https://evilgithub.com/o/r.git#${A}"\n` }).fetch).toEqual([]);
  });

  it('fetches nothing without a commit written down, and says so in one line', () => {
    const none = of({ 'package.json': pkg({ baileys: 'github:arugaz/node-whatsapp', short: 'o/r', branch: 'git+https://github.com/o/q.git#main', local: 'file:../x', npm: '^1' }) });
    expect(none).toEqual({ fetch: [], left: ['baileys', 'short', 'branch'].map((name) => ({ name, why: 'no-commit' })) });
    expect(gitHubLeftSaid(none.left)).toBe('baileys and 2 more are installed from GitHub with no commit in a lockfile, and the VM downloads only a commit that is written down; run your install, commit the lockfile it writes and run again');
    const file = of({ 'package.json': pkg({ xlsx: 'https://github.com/o/r/releases/download/v1/x.tgz' }), 'package-lock.json': '{"packages":{"node_modules/xlsx":{"resolved":"https://github.com/o/r/releases/download/v1/x.tgz"}}}' });
    expect(file).toEqual({ fetch: [], left: [{ name: 'xlsx', why: 'not-a-commit' }] });
    expect(gitHubLeftSaid([])).toBeUndefined();
  });
});
