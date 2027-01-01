// The CLI end to end: each documented invocation of bin/erlang.js run as a
// child process, checking its exit code, where the report is written and
// what it says. Subjects are copies of the L07 fixture twins in dist/cli/.
//
//   erlang <dir>                 report to dist/reports/<dir name>/
//   erlang <dir> --out <file>    report to <file>
//   erlang --out <file> <dir>    the same, flag first
//   erlang --version
// Exit codes: 0 complete with no failing findings, 1 failing findings (error
// or warning; info never fails), 2 refused, 3 partial with no failing
// findings, 64 bad usage (an --out path that cannot be written included,
// checked before the scan), 70 an internal failure.
//
// Usage: node scripts/cli-test.js            exit 0 when every case holds

import { spawnSync, execFileSync } from 'node:child_process';
import { VERSION, commit, uncommitted, bundledFrom } from '../lib/erlang.js';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync, cpSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist', 'cli');
const BIN = join(ROOT, 'bin', 'erlang.js');
let failed = 0;
const ok = (name, cond, detail = '') => { if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };
const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: ROOT, encoding: 'utf8' });
const json = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null);
const twin = (name, to) => { const dir = join(OUT, to); cpSync(join(ROOT, 'fixtures', 'L07-no-timeout', name), dir, { recursive: true }); return dir; };

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const clean = twin('clean', 'cli-clean');
const planted = twin('planted', 'cli-planted');
const partial = twin('clean', 'cli-partial');
writeFileSync(join(partial, 'src', 'broken.js'), Buffer.from([0x66, 0x65, 0x74, 0x63, 0x68, 0x28, 0xff, 0xfe, 0x29, 0x0a]));
const refusedConfig = twin('clean', 'cli-bad-config');
writeFileSync(join(refusedConfig, 'erlang.config.json'), '{ "exclude": ["../outside"] }\n');

{
  const at = join(ROOT, 'dist', 'reports', 'cli-clean', 'report.json');
  rmSync(at, { force: true });
  const r = cli(clean);
  const rep = json(at);
  ok('<dir>: a clean subject exits 0 and writes dist/reports/<dir name>/report.json', r.status === 0 && rep?.status === 'complete' && rep.findings.length === 0, `exit ${r.status}${r.stderr ? `, ${r.stderr.trim().split('\n')[0]}` : ''}`);
  ok('<dir>: the last line says complete and where the report is', /^complete: 0 failing \(0 error, 0 warning\), 0 info\. Report: dist\/reports\/cli-clean\/report\.json$/.test(r.stdout.trim().split('\n').at(-1)), r.stdout.trim().split('\n').at(-1));
  ok('<dir>: the report names the scope config and what it excludes', rep?.erlang?.scope?.config === 'erlang.config.json' && rep.erlang.scope.exclude.includes('scripts'));
}
{
  const at = join(OUT, 'out-after.json');
  const r = cli(planted, '--out', at);
  const rep = json(at);
  ok('<dir> --out <file>: findings exit 1, and the report is written to <file>', r.status === 1 && rep?.findings.length > 0 && rep.status === 'complete', `exit ${r.status}`);
  ok('<dir> --out <file>: one line per finding, one for what was not judged, then the summary', r.stdout.trim().split('\n').length === rep.findings.length + (rep.erlang.notJudged ? 1 : 0) + 1 && /^complete: /.test(r.stdout.trim().split('\n').at(-1)));
  ok('<dir>: the report carries no absolute path', !JSON.stringify(rep).includes(ROOT));
}
{
  const at = join(OUT, 'out-before.json');
  const r = cli('--out', at, planted);
  ok('--out <file> <dir>: the flag may come first', r.status === 1 && json(at)?.findings.length > 0, `exit ${r.status}`);
}
{
  const at = join(OUT, 'partial.json');
  const r = cli(partial, '--out', at);
  const rep = json(at);
  ok('<dir>: a file that is not UTF-8, and no findings, exits 3 with the file named', r.status === 3 && rep?.status === 'partial' && rep.reason.includes('src/broken.js: not read'), `exit ${r.status}, ${rep?.reason}`);
}
{
  // A pool checkout never released, with no request handler: info only.
  const dir = join(OUT, 'cli-info');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'job.js'), "import pg from 'pg';\nconst pool = new pg.Pool({ statement_timeout: 5000, connectionTimeoutMillis: 2000 });\nexport async function run() {\n  const c = await pool.connect();\n  await c.query('select 1');\n}\n");
  const at = join(OUT, 'info.json');
  const r = cli(dir, '--out', at);
  const rep = json(at);
  const last = r.stdout.trim().split('\n').at(-1);
  ok('<dir>: info findings only exit 0, and the summary counts info apart', r.status === 0 && rep?.findings.length > 0 && rep.findings.every((f) => f.severity === 'info') && /^complete: 0 failing \(0 error, 0 warning\), \d+ info\./.test(last), `exit ${r.status}; ${last}`);
  writeFileSync(join(dir, 'broken.js'), Buffer.from([0x66, 0x28, 0xff, 0x29, 0x0a]));
  const r2 = cli(dir, '--out', at);
  ok('<dir>: partial with info findings only exits 3', r2.status === 3 && json(at)?.status === 'partial', `exit ${r2.status}`);
}
{
  const at = join(OUT, 'refused.json');
  const r = cli(join(OUT, 'no-such-dir'), '--out', at);
  const rep = json(at);
  ok('<dir> that does not exist: refused, exit 2, and the refusal is written', r.status === 2 && rep?.status === 'refused' && rep.findings.length === 0 && !rep.reason.includes(ROOT), `exit ${r.status}`);
}
{
  const at = join(OUT, 'bad-config.json');
  const r = cli(refusedConfig, '--out', at);
  const rep = json(at);
  ok('<dir> whose erlang.config.json breaks its schema: refused, exit 2', r.status === 2 && rep?.status === 'refused' && rep.reason.includes('erlang.config.json'), `exit ${r.status}`);
}
{
  const r = cli('--version');
  // commit() on hand-made .git layouts: packed refs, a worktree's .git file,
  // a detached HEAD, and no checkout at all.
  const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
  const g = (p, text) => { mkdirSync(dirname(join(OUT, 'git', p)), { recursive: true }); writeFileSync(join(OUT, 'git', p), text); };
  rmSync(join(OUT, 'git'), { recursive: true, force: true });
  g('packed/.git/HEAD', 'ref: refs/heads/main\n'); g('packed/.git/packed-refs', `# pack-refs with: peeled\n${B} refs/heads/mainline\n${A} refs/heads/main\n`);
  g('main/.git/HEAD', 'ref: refs/heads/main\n'); g('main/.git/refs/heads/main', `${A}\n`);
  g('main/.git/worktrees/wt/HEAD', 'ref: refs/heads/side\n'); g('main/.git/worktrees/wt/commondir', '../..\n'); g('main/.git/refs/heads/side', `${B}\n`);
  g('wt/.git', `gitdir: ${join(OUT, 'git', 'main', '.git', 'worktrees', 'wt')}\n`);
  g('detached/.git/HEAD', `${C}\n`);
  g('none/x', '');
  g('escape/.git/HEAD', 'ref: refs/../../HEAD\n');
  // The monorepo Erlang lives in, at packages/erlang: its commit. Anywhere else inside another repository: none.
  g('mono/.git/HEAD', `${C}\n`); g('mono/packages/erlang/x', ''); g('mono/vendor/erlang/x', '');
  const got = ['packed', 'main', 'wt', 'detached', 'none', 'escape', 'mono/packages/erlang', 'mono/vendor/erlang'].map((d) => commit(join(OUT, 'git', d)));
  ok('commit(): packed ref, loose ref, worktree, detached, no checkout, a ref that leaves .git, the monorepo at packages/erlang, a copy elsewhere in it', JSON.stringify(got) === JSON.stringify([A, A, B, C, null, null, C, null]), JSON.stringify(got.map((x) => x && x[0])));
  // uncommitted() on a scratch repository: clean, an untracked file, an
  // unstaged edit, a staged edit, and a directory git cannot read (a
  // directory inside this checkout would answer for this checkout).
  const repo = join(OUT, 'git', 'repo');
  const git = (...a) => execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-C', repo, ...a], { stdio: 'ignore' });
  mkdirSync(repo, { recursive: true });
  git('init', '-q');
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'one');
  const states = [uncommitted(repo)];
  writeFileSync(join(repo, 'new.txt'), 'untracked\n');
  states.push(uncommitted(repo));
  writeFileSync(join(repo, 'a.txt'), 'two\n');
  states.push(uncommitted(repo));
  git('add', 'a.txt');
  states.push(uncommitted(repo));
  states.push(uncommitted(join(OUT, 'git', 'does-not-exist')));
  ok('uncommitted(): clean, untracked only, unstaged edit, staged edit, and null where git cannot say', JSON.stringify(states) === JSON.stringify([false, false, true, true, null]), JSON.stringify(states));
  // In the monorepo, only Erlang's own files count: an edit beside packages/erlang is another project's.
  const pkg = join(repo, 'packages', 'erlang');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'b.txt'), 'one\n');
  git('add', '-A'); git('commit', '-q', '-m', 'two');
  const scoped = [uncommitted(pkg)];
  writeFileSync(join(repo, 'a.txt'), 'three\n');
  scoped.push(uncommitted(pkg));
  writeFileSync(join(pkg, 'b.txt'), 'two\n');
  scoped.push(uncommitted(pkg));
  ok('uncommitted() at packages/erlang: clean, an edit outside it, an edit inside it', JSON.stringify(scoped) === JSON.stringify([false, false, true]), JSON.stringify(scoped));
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const dirty = spawnSync('git', ['diff', '--quiet', 'HEAD', '--', '.'], { cwd: ROOT }).status === 1;
  ok(`--version: the version, the commit (as git names HEAD)${dirty ? ', and (uncommitted changes), since this checkout has some' : ', no suffix, since this checkout is clean'}; not the Erlang runtime; exit 0`, r.status === 0 && r.stdout.trim() === `erlang ${VERSION} (commit ${head}): load and resilience checks (not the Erlang runtime)${dirty ? ' (uncommitted changes)' : ''}`, r.stdout.trim());
}
// The copy Trimates bundles into its npm package has no .git: --version names the
// commit it was exported from, as bundled.json records it, and only in that shape.
{
  const copy = join(OUT, 'bundled');
  rmSync(copy, { recursive: true, force: true });
  mkdirSync(copy, { recursive: true });
  const stamp = (b) => writeFileSync(join(copy, 'bundled.json'), JSON.stringify(b));
  stamp({ repo: 'https://github.com/o/Trimates', path: 'packages/erlang', commit: '0123456789abcdef0123456789abcdef01234567' });
  const read = bundledFrom(copy);
  ok('bundledFrom: the repository and commit Trimates recorded', read?.repo === 'https://github.com/o/Trimates' && read?.commit === '0123456789abcdef0123456789abcdef01234567', JSON.stringify(read));
  const bad = [{ repo: 'https://github.com/o/Trimates', commit: 'HEAD' }, { repo: 'file:///etc', commit: '0123456789abcdef0123456789abcdef01234567' }, { repo: 'https://x y', commit: '0123456789abcdef0123456789abcdef01234567' }, 'not an object'];
  ok('bundledFrom: nothing from a bundled.json not in the shape Trimates writes', bad.every((b) => (stamp(b), bundledFrom(copy) === null)), '');
  rmSync(join(copy, 'bundled.json'));
  ok('bundledFrom: nothing with no bundled.json', bundledFrom(copy) === null, '');
  rmSync(copy, { recursive: true, force: true });
}
for (const [label, args] of [['no arguments', []], ['--out with no file', [clean, '--out']], ['--out alone', ['--out', join(OUT, 'x.json')]], ['an unknown flag', [clean, '--fast']]]) {
  const r = cli(...args);
  ok(`bad usage (${label}): exit 64 and the usage line, nothing written`, r.status === 64 && /^usage: /.test(r.stderr) && !existsSync(join(OUT, 'x.json')), `exit ${r.status}`);
}
{
  // A config that cannot be read, or is a directory, keeps exit 2 with its
  // own reason (through 0.2.2 both said "is not valid JSON").
  const unreadable = twin('clean', 'cli-config-unreadable');
  writeFileSync(join(unreadable, 'erlang.config.json'), '{}\n');
  chmodSync(join(unreadable, 'erlang.config.json'), 0o000);
  const a = cli(unreadable, '--out', join(OUT, 'config-unreadable.json'));
  chmodSync(join(unreadable, 'erlang.config.json'), 0o644);
  ok('a config that cannot be read: refused (exit 2), and the reason says permission denied', a.status === 2 && /erlang\.config\.json cannot be read \(permission denied\)/.test(json(join(OUT, 'config-unreadable.json'))?.reason ?? ''), `exit ${a.status}, ${a.stdout.trim()}`);
  const asDir = twin('clean', 'cli-config-dir');
  rmSync(join(asDir, 'erlang.config.json'), { force: true });
  mkdirSync(join(asDir, 'erlang.config.json'));
  const b = cli(asDir, '--out', join(OUT, 'config-dir.json'));
  ok('a config that is a directory: refused (exit 2), and the reason says so', b.status === 2 && /erlang\.config\.json is a directory, not a file/.test(json(join(OUT, 'config-dir.json'))?.reason ?? ''), `exit ${b.status}, ${b.stdout.trim()}`);
  for (const [label, body, says] of [['an array', '[1, 2]\n', /does not match schema\/config\.schema\.json/], ['not JSON', 'exclude: src\n', /is not valid JSON/], ['binary', Buffer.from([0xff, 0xfe, 0x00, 0x81, 0x9f]), /is not valid JSON/], ['empty', '', /is not valid JSON/]]) {
    const dir = twin('clean', `cli-config-${label.replace(/\W+/g, '-')}`);
    writeFileSync(join(dir, 'erlang.config.json'), body);
    const at = join(OUT, `config-${label.replace(/\W+/g, '-')}.json`);
    const r = cli(dir, '--out', at);
    ok(`a config that is ${label}: refused (exit 2), with the reason in the report`, r.status === 2 && json(at)?.status === 'refused' && says.test(json(at).reason), `exit ${r.status}, ${r.stdout.trim()}`);
  }
}
{
  // --out is checked before the scan: a path that cannot be written is bad
  // usage, one line on stderr naming it, and nothing is written.
  const oneLine = (r, re) => r.status === 64 && r.stdout === '' && r.stderr.trim().split('\n').length === 1 && re.test(r.stderr);
  const dirOut = join(OUT, 'out-is-a-directory');
  mkdirSync(dirOut);
  const a = cli(planted, '--out', dirOut);
  ok('--out a directory: exit 64, one line naming it', oneLine(a, /^erlang: --out .*out-is-a-directory is a directory, not a file$/m), `exit ${a.status}, ${a.stderr.trim()}`);
  const b = cli(planted, '--out', join(ROOT, 'package.json', 'x', 'report.json'));
  ok('--out under a file: exit 64, one line naming it', oneLine(b, /^erlang: --out .*report\.json is under .*package\.json, which is a file, not a directory$/m), `exit ${b.status}, ${b.stderr.trim()}`);
  const locked = join(OUT, 'out-locked');
  mkdirSync(locked);
  chmodSync(locked, 0o555);
  const c = cli(planted, '--out', join(locked, 'report.json'));
  chmodSync(locked, 0o755);
  ok('--out in a directory that cannot be written: exit 64, one line naming it, nothing written', oneLine(c, /^erlang: --out .*report\.json cannot be written: .*out-locked does not allow it \(permission denied\)$/m) && !existsSync(join(locked, 'report.json')), `exit ${c.status}, ${c.stderr.trim()}`);
  const fileOut = join(OUT, 'out-read-only.json');
  writeFileSync(fileOut, '{}\n');
  chmodSync(fileOut, 0o444);
  const d = cli(planted, '--out', fileOut);
  chmodSync(fileOut, 0o644);
  ok('--out a file that cannot be written: exit 64, one line naming it, the file untouched', oneLine(d, /^erlang: --out .*out-read-only\.json cannot be written \(permission denied\)$/m) && readFileSync(fileOut, 'utf8') === '{}\n', `exit ${d.status}, ${d.stderr.trim()}`);
  const deep = join(OUT, 'out-new', 'a', 'b', 'report.json');
  const e = cli(planted, '--out', deep);
  ok('  control: --out in folders that do not exist yet is fine: they are made', e.status === 1 && json(deep)?.findings.length > 0, `exit ${e.status}`);
}
{
  // A write that fails once the run has finished is an internal failure:
  // exit 70 and one line, no stack trace. The default report path is not
  // named on the command line, so a file in its way is found only then.
  const subject = twin('clean', 'cli-write-fails');
  const inTheWay = join(ROOT, 'dist', 'reports', 'cli-write-fails');
  rmSync(inTheWay, { recursive: true, force: true });
  mkdirSync(dirname(inTheWay), { recursive: true });
  writeFileSync(inTheWay, 'a file where the report folder goes\n');
  const r = cli(subject);
  rmSync(inTheWay, { force: true });
  ok('a report that cannot be written after the run: exit 70, one line, no stack trace', r.status === 70 && r.stderr.trim().split('\n').length === 1 && /^erlang: internal failure \(exit 70\): the report could not be written to dist\/reports\/cli-write-fails\/report\.json \(E[A-Z]+\)$/.test(r.stderr.trim()), `exit ${r.status}, ${r.stderr.trim()}`);
}

{
  // The harness scripts: a file or directory named on the command line that
  // is missing, unreadable, or the wrong kind is bad usage, exit 64 with one
  // line on stderr naming it, and no stack trace.
  const run = (cmd, ...args) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8' });
  const node = (script, ...args) => run(process.execPath, join(ROOT, script), ...args);
  const oneLine = (r, re) => r.status === 64 && r.stderr.trim().split('\n').length === 1 && re.test(r.stderr.trim());
  const says = (r) => `exit ${r.status}, ${r.stderr.trim().split('\n').slice(0, 2).join(' / ')}`;
  const H = join(OUT, 'harness');
  const reports = (name, body) => { const d = join(H, name, 'L11-cold-start', 'clean'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'report.json'), body); return join(H, name); };
  const good = reports('good', '{"schema":"report/1","findings":[]}\n');
  const aFile = join(H, 'a-file');
  writeFileSync(aFile, 'x\n');
  const unreadable = reports('unreadable', '{}\n');
  chmodSync(join(unreadable, 'L11-cold-start', 'clean', 'report.json'), 0o000);
  const compare = [
    ['a directory that does not exist', join(H, 'none'), /^compare-reports: .*harness\/none does not exist$/],
    ['a file where a directory goes', aFile, /^compare-reports: .*a-file is a file, not a directory$/],
    ['a report that is not JSON', reports('text', 'not json\n'), /^compare-reports: .*text\/L11-cold-start\/clean\/report\.json is not JSON \(/],
    ['a report that is binary', reports('binary', Buffer.from([0xff, 0xfe, 0x00, 0x81])), /^compare-reports: .*report\.json is not text \(it is not UTF-8\), so it is not JSON$/],
    ['a report that is a JSON array', reports('array', '[]\n'), /^compare-reports: .*report\.json holds a JSON array, not an object$/],
    ['a report that cannot be read', unreadable, /^compare-reports: .*report\.json cannot be read \(permission denied\)$/],
  ];
  for (const [label, bad, re] of compare) {
    const r = node('scripts/compare-reports.js', good, bad);
    ok(`compare-reports, ${label}: exit 64, one line naming it`, oneLine(r, re), says(r));
  }
  chmodSync(join(unreadable, 'L11-cold-start', 'clean', 'report.json'), 0o644);
  for (const [judge, label, kind, spec] of [['scripts/trace/judge-main.js', 'trace judge', 'trace', 'trace.json'], ['scripts/load/judge-main.js', 'load judge', 'load', 'load.json']]) {
    const outDir = join(H, `${kind}-out`);
    mkdirSync(outDir, { recursive: true });
    const form = (name, body) => { const d = join(H, `${kind}-${name}`); mkdirSync(join(d, kind), { recursive: true }); if (body !== null) writeFileSync(join(d, kind, spec), body); return d; };
    const locked = form('unreadable', '{}\n');
    chmodSync(join(locked, kind, spec), 0o000);
    const asDir = form('spec-dir', null);
    mkdirSync(join(asDir, kind, spec));
    const cases = [
      ['a form directory that does not exist', join(H, 'none'), outDir, new RegExp(`^${label}: .*harness/none does not exist$`)],
      ['a form directory that is a file', aFile, outDir, new RegExp(`^${label}: .*a-file is a file, not a directory$`)],
      ['an output directory that does not exist', form('ok', '{}\n'), join(H, 'none'), new RegExp(`^${label}: .*harness/none does not exist$`)],
      [`a form with no ${spec}`, form('empty', null), outDir, new RegExp(`^${label}: .*${kind}/${spec.replace('.', '\\.')} does not exist$`)],
      [`a ${spec} that cannot be read`, locked, outDir, new RegExp(`^${label}: .*${spec.replace('.', '\\.')} cannot be read \\(permission denied\\)$`)],
      [`a ${spec} that is a directory`, asDir, outDir, new RegExp(`^${label}: .*${spec.replace('.', '\\.')} is a directory, not a file$`)],
      [`a ${spec} that is not JSON`, form('text', 'scales: 1\n'), outDir, new RegExp(`^${label}: .*${spec.replace('.', '\\.')} is not JSON \\(`)],
      [`a ${spec} that is binary`, form('binary', Buffer.from([0xff, 0xfe, 0x00, 0x81])), outDir, new RegExp(`^${label}: .*${spec.replace('.', '\\.')} is not text \\(it is not UTF-8\\), so it is not JSON$`)],
      [`a ${spec} that is a JSON array`, form('array', '[]\n'), outDir, new RegExp(`^${label}: .*${spec.replace('.', '\\.')} holds a JSON array, not an object$`)],
    ];
    for (const [what, formDir, to, re] of cases) {
      const r = node(judge, formDir, to);
      ok(`${label}, ${what}: exit 64, one line naming it`, oneLine(r, re), says(r));
    }
    chmodSync(join(locked, kind, spec), 0o644);
  }
  const pageDir = join(H, 'page-dir.md');
  mkdirSync(pageDir);
  const lockedPage = join(H, 'locked.md');
  writeFileSync(lockedPage, '# A page\n');
  chmodSync(lockedPage, 0o000);
  for (const [label, page, re] of [['a page that does not exist', join(H, 'none.md'), /^blocks: .*none\.md does not exist$/], ['a page that is a directory', pageDir, /^blocks: .*page-dir\.md is a directory, not a page$/], ['a page that cannot be read', lockedPage, /^blocks: .*locked\.md cannot be read \(permission denied\)$/]]) {
    const r = node('scripts/docs/blocks.js', page);
    ok(`blocks, ${label}: exit 64, one line naming it`, oneLine(r, re), says(r));
  }
  chmodSync(lockedPage, 0o644);
  for (const [label, dir] of [['a directory that does not exist', join(H, 'none')], ['a file', aFile]]) {
    const r = run('bash', join(ROOT, 'scripts', 'release-gate.sh'), 'HEAD', '--local', dir);
    ok(`release-gate --local ${label}: exit 64 and it says the directory is missing, not that the gate does not hold`, oneLine(r, /^release-gate: --local .* is not a directory, so there is no local trace to compare$/) && !/does not hold/.test(r.stdout + r.stderr), says(r));
  }
}

// The gate on 0.5.0's commit, with whatever branch is checked out. The first
// run of it from build-0.5.1 read that branch's rows and said the gate did not
// hold. Needs the commit, gh signed in and the runs' artifacts, which GitHub
// keeps for 90 days; without them it is noted, not failed.
{
  const RELEASED = 'c48948bc72e7336c3deb766aa37d1e02eb205ec7';
  const has = (cmd, ...args) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8' }).status === 0;
  const artifacts = () => {
    const r = spawnSync('gh', ['api', `repos/{owner}/{repo}/actions/artifacts?name=trace-reports&per_page=100`, '-q', `[.artifacts[] | select(.workflow_run.head_sha == "${RELEASED}" and (.expired | not))] | length`], { cwd: ROOT, encoding: 'utf8' });
    return r.status === 0 ? Number(r.stdout.trim()) : 0;
  };
  console.log('\nThe release gate judges a commit by its own rows');
  if (!has('git', 'cat-file', '-e', `${RELEASED}^{commit}`)) console.log(`NOTE    not run: commit ${RELEASED.slice(0, 7)} is not in this clone`);
  else if (!has('gh', 'auth', 'status')) console.log('NOTE    not run: gh is not signed in');
  else if (artifacts() < 5) console.log(`NOTE    not run: fewer than five unexpired trace-reports artifacts for ${RELEASED.slice(0, 7)}`);
  else {
    const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
    const r = spawnSync('bash', [join(ROOT, 'scripts', 'release-gate.sh'), RELEASED], { cwd: ROOT, encoding: 'utf8' });
    ok(`release-gate ${RELEASED.slice(0, 7)} from a checkout of ${branch}: it holds`, r.status === 0 && new RegExp(`^release-gate: holds for ${RELEASED}$`, 'm').test(r.stdout) && !/PLANTED-MISSING/.test(r.stdout + r.stderr), `exit ${r.status}, ${(r.stdout + r.stderr).trim().split('\n').slice(-2).join(' / ')}`);
  }
}

{
  // Good practice: said in the report, and nothing a run fails for.
  const d = join(OUT, 'cli-practice');
  mkdirSync(join(d, 'app'), { recursive: true });
  writeFileSync(join(d, 'package.json'), '{ "name": "a", "private": true, "type": "module", "dependencies": { "next": "16.0.0", "react": "19.2.0", "express": "5.2.0" } }\n');
  writeFileSync(join(d, 'app', 'page.jsx'), "export const dynamic = 'force-dynamic';\nexport default function Page() { return <p>Hello</p>; }\n");
  cpSync(join(ROOT, 'fixtures', 'L11-cold-start', 'planted'), join(d, 'service'), { recursive: true });
  const at = join(OUT, 'practice.json');
  const r = cli(d, '--out', at);
  const found = json(at).findings;
  const these = ['no-load-shedding', 'dynamic-page', 'cold-start'];
  for (const check of these) {
    const f = found.filter((x) => x.check === check);
    ok(`good practice: ${check} is in the report file, as info`, f.length > 0 && f.every((x) => x.severity === 'info' && x.erlang.goodPractice === true && x.message.startsWith('Good practice, not a problem: ')), f.map((x) => x.severity).join());
  }
  const failing = found.filter((x) => x.severity !== 'info');
  ok('good practice: the summary and the exit code count none of them', r.status === (failing.length ? 1 : 0) && !failing.some((x) => these.includes(x.check)) && r.stdout.includes(`: ${failing.length} failing (`), `exit ${r.status}: ${r.stdout.trim().split('\n').at(-1)}`);
}

console.log(failed ? `\n${failed} CLI case(s) failed` : '\nevery documented invocation behaves');
process.exit(failed ? 1 : 0);
