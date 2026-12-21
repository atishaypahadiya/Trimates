// Runs every fenced shell block in README.md and docs/tutorial.md, in order,
// in one sandbox per page, and checks the text blocks that show a command's
// output against a fresh run.
//
// The sandbox is a scratch HOME under dist/readme-blocks/ in which
//   ~/kerckhoffs         is a clone of this checkout's HEAD, as the
//                        tutorial's network-only clone step would give (at
//                        packages/kerckhoffs in the Trimates monorepo, a
//                        repository whose one commit is that folder at HEAD,
//                        since the clone step names Kerckhoffs's own), and
//   ~/code/your-app      is a copy of the planted twin of the
//   ~/kerckhoffs/my-app  jwt-unverified fixture, as the fixture test scans it,
// so the tutorial's commands run as a reader types them. Blocks share the
// sandbox, not a shell: each block runs in its own bash -o pipefail, from
// the sandbox HOME, and is judged by its last command's exit code, as a
// reader typing it into a terminal would see it.
//
// A comment on the line before a block controls it:
//   <!-- run: needs=network -->      not run (or needs=docker); the only skips
//   <!-- run: expect=1 -->           the exit code the block must end with (default 0)
//   <!-- run: cwd=kerckhoffs -->     run from this directory under the sandbox HOME
//   <!-- run: stdout=REGEX -->       a line of its standard output must match
//   <!-- run: output-of=COMMAND -->  on a text block: COMMAND, run from this
//                                    checkout, must print exactly the block's
//                                    lines after its first ("$ COMMAND")
//
// Usage: node scripts/readme-blocks.js [PAGE.md ...]     exit 0 only when every block behaves

import { readFileSync, rmSync, mkdirSync, cpSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { realNames } from '../fixtures/make.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = process.argv.length > 2 ? process.argv.slice(2).map((p) => resolve(p)) : [join(ROOT, 'README.md'), join(ROOT, 'docs', 'tutorial.md')];
const SANDBOX = join(ROOT, 'dist', 'readme-blocks');

function cloneCheckout(dest) {
  const git = (...a) => spawnSync('git', a, { encoding: 'utf8' });
  const prefix = git('-C', ROOT, 'rev-parse', '--show-prefix');
  if (prefix.status !== 0) return prefix;
  const top = git('-C', ROOT, 'rev-parse', '--show-toplevel').stdout.trim();
  const clone = git('clone', '--quiet', '--shared', ...(prefix.stdout.trim() ? ['--no-checkout'] : []), top, dest);
  if (clone.status !== 0 || !prefix.stdout.trim()) return clone;
  const tree = `HEAD:${prefix.stdout.trim().replace(/\/$/, '')}`;
  const commit = git('-C', dest, '-c', 'user.name=readme-blocks', '-c', 'user.email=readme-blocks@example.invalid', 'commit-tree', '-m', 'Kerckhoffs at HEAD', tree);
  if (commit.status !== 0) return commit;
  return git('-C', dest, 'checkout', '--quiet', '-B', 'main', commit.stdout.trim());
}

let failed = 0;
let ran = 0;
const ok = (name, cond, detail = '') => { if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

for (const page of PAGES) {
  const name = relative(ROOT, page);
  const text = readFileSync(page, 'utf8');

  // Fenced blocks with the directive comment just before each.
  const blocks = [];
  const re = /(?:<!--\s*run:\s*([^>]*?)\s*-->\s*\n)?```(\w+)?\n([\s\S]*?)\n```/g;
  for (const m of text.matchAll(re)) {
    const opts = Object.fromEntries([...(m[1] ?? '').matchAll(/(\w[\w-]*)=("([^"]*)"|\S+)/g)].map((x) => [x[1], x[3] ?? x[2]]));
    blocks.push({ lang: m[2] ?? '', body: m[3], opts, line: text.slice(0, m.index).split('\n').length + (m[1] ? 1 : 0) });
  }

  rmSync(SANDBOX, { recursive: true, force: true });
  const HOME = join(SANDBOX, 'home');
  mkdirSync(join(HOME, 'code'), { recursive: true });
  // A clone, not a symlink: bin/kerckhoffs.js runs only when it is invoked by
  // its real path.
  const clone = cloneCheckout(join(HOME, 'kerckhoffs'));
  if (clone.status !== 0) { ok(`${name}: clone the checkout into the sandbox`, false, clone.stderr.trim()); continue; }
  for (const app of [join(HOME, 'code', 'your-app'), join(HOME, 'kerckhoffs', 'my-app')]) {
    cpSync(join(ROOT, 'fixtures', 'jwt-unverified', 'vulnerable'), app, { recursive: true });
    realNames(app);
  }
  const env = { ...process.env, HOME, NO_COLOR: '1' };

  for (const b of blocks) {
    const where = `${name}:${b.line}`;
    if (b.opts['output-of']) {
      const cmd = b.opts['output-of'];
      const lines = b.body.split('\n');
      const r = spawnSync('bash', ['-c', cmd], { cwd: ROOT, env, encoding: 'utf8' });
      const want = lines.slice(1).join('\n').trimEnd();
      const got = (r.stdout + r.stderr).trimEnd();
      ok(`block ${where}: the shown output is what ${cmd} prints`, lines[0] === `$ ${cmd}` && want === got, lines[0] !== `$ ${cmd}` ? `first line is not "$ ${cmd}"` : want === got ? '' : 'output differs; run the command and paste its output');
      continue;
    }
    if (!/^(bash|sh|shell)$/.test(b.lang)) continue;
    if (b.opts.needs) { console.log(`SKIP  block ${where}: needs ${b.opts.needs}`); continue; }
    ran++;
    const r = spawnSync('bash', ['-o', 'pipefail', '-c', b.body], { cwd: join(HOME, b.opts.cwd ?? ''), env, encoding: 'utf8', timeout: 120000 });
    const expect = Number(b.opts.expect ?? 0);
    const stdoutOk = !b.opts.stdout || r.stdout.split('\n').some((l) => new RegExp(b.opts.stdout).test(l));
    ok(`block ${where}: exits ${expect}${b.opts.stdout ? ` and prints a line matching /${b.opts.stdout}/` : ''}`, r.status === expect && stdoutOk, r.status === expect && stdoutOk ? '' : `exit ${r.status}; ${(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' / ').slice(0, 300)}`);
  }
}
ok('blocks: at least one shell block ran', ran > 0, `${ran} ran`);
rmSync(SANDBOX, { recursive: true, force: true });
console.log(failed ? `\n${failed} block(s) did not behave` : '\nevery block behaves');
process.exit(failed ? 1 : 0);
