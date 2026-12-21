// hygiene.sh against a terms list of made-up words, in a scratch repository:
// a term must fail whether it is written plainly or split by regex syntax, in
// a file, a path or a commit message, and ordinary text must pass. A baseline
// of blob ids skips exactly those contents in history mode and nowhere else.
// Binary content is read as bytes, never skipped.
//
// Usage: node scripts/hygiene-test.js     exit 0 when every case holds
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = join(ROOT, 'dist', 'hygiene-test');
let failed = 0;
const ok = (name, cond, detail = '') => { if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  hygiene-test: ${name}${detail && !cond ? `  (${detail})` : ''}`); };

rmSync(SCRATCH, { recursive: true, force: true });
mkdirSync(join(SCRATCH, 'scripts'), { recursive: true });
copyFileSync(join(ROOT, 'scripts', 'hygiene.sh'), join(SCRATCH, 'scripts', 'hygiene.sh'));
writeFileSync(join(SCRATCH, '.kerckhoffs-private-terms'), '# made-up terms\nsubject zorblax\nquintar\nplonk (with|by)\n');
const git = (...a) => execFileSync('git', ['-C', SCRATCH, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=hygiene-test', '-c', 'user.email=hygiene-test@example.invalid', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
git('init', '-q');
writeFileSync(join(SCRATCH, '.git', 'info', 'exclude'), '.kerckhoffs-private-terms\n');
git('add', 'scripts/hygiene.sh');
git('commit', '-q', '-m', 'the check');
// The owner's own baseline must never decide a case here.
const BASELINE = join(SCRATCH, '.git', 'test-baseline');
const hygiene = (...a) => spawnSync('bash', [join(SCRATCH, 'scripts', 'hygiene.sh'), ...a], { cwd: SCRATCH, encoding: 'utf8', env: { ...process.env, KERCKHOFFS_HYGIENE_BASELINE: BASELINE } });

// Each spelling alone in a staged file: the check must refuse it.
const refused = {
  'written plainly': 'a zorblax here',
  'in capitals': 'a ZORBLAX here',
  'with a letter in brackets': "tokens: ['Zor[b]lax']",
  'with a capital in brackets': 'C: Z[O]RBLAX',
  'with an escape': 'zorb\\lax',
  'with a non-capturing group': 'zorb(?:l)ax',
  'with a lookbehind': '(?<=z)orblax',
  'with a counted repeat': 'zor{1}blax',
  'with an optional letter': 'zorbl?ax',
  'with an alternation bar': 'zorb|lax',
  'with a dot': 'zorb.lax',
  'with a plain pattern term split': 'quin[t]ar',
};
const passed = {
  'two words with a space between': 'the zorb and the lax',
  'an ordinary line': 'Scan only directories you have the right to read.',
  'regex that spells no term': "tokens: ['co-authored-by', '\\bA[G]ENTS\\.md']",
  'two sentences that would form a phrase if joined': 'It is a plonk. Without it, nothing runs.',
};
const stage = (file, content) => {
  git('reset', '-q');
  writeFileSync(join(SCRATCH, file), Buffer.isBuffer(content) ? content : `${content}\n`);
  git('add', '--', file);
  return hygiene('staged');
};
for (const [label, content] of Object.entries(refused)) {
  const r = stage('case.txt', content);
  ok(`a staged line ${label} is refused`, r.status !== 0 && /case\.txt:1 matches a private term/.test(r.stderr), `exit ${r.status}: ${r.stderr.trim()}`);
}
for (const [label, content] of Object.entries(passed)) {
  const r = stage('case.txt', content);
  ok(`a staged line of ${label} passes`, r.status === 0, `exit ${r.status}: ${r.stderr.trim()}`);
}

// A PNG with one grey pixel, and a tEXt chunk when metadata is given.
const png = (text) => {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])));
    return Buffer.concat([len, Buffer.from(type), data, crc]);
  };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...(text ? [chunk('tEXt', Buffer.from(`Author\0${text}`, 'latin1'))] : []),
    chunk('IDAT', deflateSync(Buffer.from([0, 0x80]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};
const utf16be = (t) => Buffer.from(t, 'utf16le').swap16();
const binaryRefused = {
  'a NUL in the first line, then the term': ['case.txt', Buffer.from('notes\0 zorblax here\nmore\n'), 1],
  'a NUL in the first line, the term on the next': ['case.txt', Buffer.from('notes\0\nzorblax here\n'), 2],
  'a NUL, then the term split by brackets': ['case.txt', Buffer.from('\0 Zor[b]lax\n'), 1],
  // The PNG signature holds two newlines, so tEXt starts line 3.
  'PNG metadata naming the term': ['image.png', png('zorblax'), 3],
  'UTF-16 metadata naming the term': ['font.bin', Buffer.concat([Buffer.from([0, 1, 0, 0]), utf16be('Made by zorblax')]), 1],
};
const binaryPassed = {
  'a PNG with ordinary metadata': ['image.png', png('a grey pixel')],
  'a PNG without metadata': ['image.png', png()],
  'UTF-16 metadata without the term': ['font.bin', Buffer.concat([Buffer.from([0, 1, 0, 0]), utf16be('Regular 400')])],
  'a NUL in an ordinary line': ['case.txt', Buffer.from('notes\0 and more\n')],
};
// No NUL, so grep calls it text, but a byte invalid as UTF-8 stops sed partway.
binaryRefused['an invalid UTF-8 byte before the term'] = ['case.txt', Buffer.from('caf\xe9 then zorblax\n', 'latin1'), 1];
for (const [label, [file, bytes, line]] of Object.entries(binaryRefused)) {
  const r = stage(file, bytes);
  ok(`binary: ${label} is refused`, r.status !== 0 && new RegExp(`${file.replace('.', '\\.')}:${line} matches a private term`).test(r.stderr), `exit ${r.status}: ${r.stderr.trim()}`);
  rmSync(join(SCRATCH, file));
}
for (const [label, [file, bytes]] of Object.entries(binaryPassed)) {
  const r = stage(file, bytes);
  ok(`binary: ${label} passes`, r.status === 0, `exit ${r.status}: ${r.stderr.trim()}`);
  rmSync(join(SCRATCH, file));
}
git('reset', '-q');

// The path alone spells the term, split; its content is ordinary.
rmSync(join(SCRATCH, 'case.txt'), { force: true });
git('reset', '-q');
mkdirSync(join(SCRATCH, 'notes'), { recursive: true });
const p = stage('notes/Zor[b]lax.txt', 'an ordinary line');
ok('a staged path with the term in brackets is refused', p.status !== 0 && /notes\/Zor\[b\]lax\.txt: path matches a private term/.test(p.stderr), `exit ${p.status}: ${p.stderr.trim()}`);
rmSync(join(SCRATCH, 'notes'), { recursive: true });
git('reset', '-q');

const msg = join(SCRATCH, 'msg.txt');
writeFileSync(msg, 'Tidy the rules\n\nThe zorb(?:l)ax token moves.\n');
const m = hygiene('msg', msg);
ok('a commit message with the term split is refused', m.status !== 0 && /commit message:3 matches a private term/.test(m.stderr), `exit ${m.status}: ${m.stderr.trim()}`);
writeFileSync(msg, 'Tidy the rules\n\nThe zorb and the lax stay apart.\n');
ok('an ordinary commit message passes', hygiene('msg', msg).status === 0);
rmSync(msg);

// A committed split spelling: every tracked file and every commit are read.
writeFileSync(join(SCRATCH, 'rule.yml'), "tokens:\n  - 'Zor[b]lax'\n");
git('add', 'rule.yml');
git('commit', '-q', '-m', 'a rule');
const all = hygiene('all');
ok('all: a tracked file with the term split is refused', all.status !== 0 && /rule\.yml:2 matches a private term/.test(all.stderr), `exit ${all.status}: ${all.stderr.trim()}`);
const hist = hygiene('history', 'HEAD~1..HEAD');
ok('history: a commit with the term split is refused', hist.status !== 0 && /:rule\.yml:2 matches a private term/.test(hist.stderr), `exit ${hist.status}: ${hist.stderr.trim()}`);
ok('history: a range without it passes', hygiene('history', 'HEAD~1').status === 0);
writeFileSync(join(SCRATCH, 'blob.dat'), Buffer.from('\0\x01\x02 zorblax \xff', 'latin1'));
git('add', 'blob.dat');
git('commit', '-q', '-m', 'a binary file');
const binHist = hygiene('history', 'HEAD~1..HEAD');
ok('history: a committed binary file naming the term is refused', binHist.status !== 0 && /:blob\.dat:1 matches a private term \(binary content\)/.test(binHist.stderr), `exit ${binHist.status}: ${binHist.stderr.trim()}`);
const binAll = hygiene('all');
ok('all: a tracked binary file naming the term is refused', binAll.status !== 0 && /blob\.dat:1 matches a private term/.test(binAll.stderr), `exit ${binAll.status}: ${binAll.stderr.trim()}`);
git('rm', '-q', 'blob.dat');
git('commit', '-q', '-m', 'the binary file goes');

// The committed rule.yml is baselined by its blob id.
const kept = git('rev-parse', 'HEAD:rule.yml').trim();
writeFileSync(BASELINE, `# test baseline\n${kept}  # rule.yml\n`);
const base = hygiene('history', 'HEAD~1..HEAD');
ok('baseline: history skips the listed blob and says so', base.status === 0 && /1 in the baseline skipped/.test(base.stderr), `exit ${base.status}: ${base.stderr.trim()}`);
const tree = hygiene('all');
ok('baseline: all ignores it, so the listed version in the tree is refused', tree.status !== 0 && /rule\.yml:2 matches a private term/.test(tree.stderr), `exit ${tree.status}: ${tree.stderr.trim()}`);
writeFileSync(join(SCRATCH, 'rule.yml'), "tokens:\n  - 'Zor[b]lax'\n  - 'another'\n");
git('commit', '-q', '-am', 'another version');
const other = hygiene('history', 'HEAD~1..HEAD');
ok('baseline: another version of the same file is still refused', other.status !== 0 && /:rule\.yml:2 matches a private term/.test(other.stderr), `exit ${other.status}: ${other.stderr.trim()}`);
writeFileSync(join(SCRATCH, 'rule.yml'), 'tokens:\n');
git('commit', '-q', '-am', 'the line goes');
writeFileSync(join(SCRATCH, 'rule.yml'), "tokens:\n  - 'more'\n  - 'Zor[b]lax'\n");
git('commit', '-q', '-am', 'the line comes back');
const back = hygiene('history', 'HEAD~1..HEAD');
ok('baseline: a new commit bringing the line back is refused', back.status !== 0 && /:rule\.yml:3 matches a private term/.test(back.stderr), `exit ${back.status}: ${back.stderr.trim()}`);
writeFileSync(join(SCRATCH, 'rule.yml'), "tokens:\n  - 'Zor[b]lax'\n");
git('add', 'rule.yml');
const restored = hygiene('staged');
ok('baseline: staged ignores it, so the listed version restored byte for byte is refused at commit time', git('rev-parse', ':rule.yml').trim() === kept && restored.status !== 0 && /rule\.yml:2 matches a private term/.test(restored.stderr), `exit ${restored.status}: ${restored.stderr.trim()}`);
git('reset', '-q');
git('checkout', '--', 'rule.yml');
rmSync(BASELINE);
const none = hygiene('history', 'HEAD~4..HEAD~3');
ok('baseline: without it, the listed blob is refused again', none.status !== 0 && /:rule\.yml:2 matches a private term/.test(none.stderr), `exit ${none.status}: ${none.stderr.trim()}`);

rmSync(SCRATCH, { recursive: true, force: true });
// In a monorepo, with this script at packages/kerckhoffs/scripts as in
// Trimates: only Kerckhoffs is checked, against the terms file beside it. A
// term outside packages/kerckhoffs is another project's, even with a terms
// file at the top, which a scan of the whole repository would read.
{
  const MONO = join(ROOT, 'dist', 'hygiene-test-monorepo');
  rmSync(MONO, { recursive: true, force: true });
  const pkg = join(MONO, 'packages', 'kerckhoffs');
  mkdirSync(join(pkg, 'scripts'), { recursive: true });
  mkdirSync(join(MONO, 'other'), { recursive: true });
  copyFileSync(join(ROOT, 'scripts', 'hygiene.sh'), join(pkg, 'scripts', 'hygiene.sh'));
  for (const d of [MONO, pkg]) writeFileSync(join(d, '.kerckhoffs-private-terms'), '# made-up terms\nsubject zorblax\nquintar\n');
  const mgit = (...a) => execFileSync('git', ['-C', MONO, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=hygiene-test', '-c', 'user.email=hygiene-test@example.invalid', ...a], { encoding: 'utf8' });
  mgit('init', '-q');
  writeFileSync(join(MONO, '.git', 'info', 'exclude'), '.kerckhoffs-private-terms\n');
  writeFileSync(join(pkg, 'README.md'), 'Kerckhoffs\n');
  mgit('add', 'packages/kerckhoffs/README.md');
  mgit('commit', '-q', '-m', 'kerckhoffs joins');
  const run = (cwd, ...a) => spawnSync('bash', [join(pkg, 'scripts', 'hygiene.sh'), ...a], { cwd, encoding: 'utf8', env: { ...process.env, KERCKHOFFS_HYGIENE_BASELINE: BASELINE } });
  const own = (out) => /(^|[\s:])notes\.txt:1 matches a private term/.test(out.stderr);
  writeFileSync(join(MONO, 'other', 'notes.txt'), 'a zorblax here\n');
  mgit('add', 'other/notes.txt');
  let r = run(MONO, 'staged');
  ok('monorepo: a term outside packages/kerckhoffs, staged, passes', r.status === 0, `exit ${r.status}: ${r.stderr.trim()}`);
  mgit('commit', '-q', '-m', 'notes on zorblax elsewhere');
  r = run(MONO, 'all');
  ok('monorepo: and committed, all passes', r.status === 0, `exit ${r.status}: ${r.stderr.trim()}`);
  r = run(join(MONO, 'other'), 'history', 'HEAD');
  ok('monorepo: and committed, history from another folder passes', r.status === 0, `exit ${r.status}: ${r.stderr.trim()}`);
  writeFileSync(join(pkg, 'notes.txt'), 'a zorblax here\n');
  mgit('add', 'packages/kerckhoffs/notes.txt');
  r = run(MONO, 'staged');
  ok('monorepo: a term inside packages/kerckhoffs, staged, is refused under its own path', r.status !== 0 && own(r), `exit ${r.status}: ${r.stderr.trim()}`);
  mgit('commit', '-q', '-m', 'kerckhoffs notes');
  r = run(join(MONO, 'other'), 'all');
  ok('monorepo: and committed, all from another folder is refused', r.status !== 0 && own(r), `exit ${r.status}: ${r.stderr.trim()}`);
  r = run(MONO, 'history', 'HEAD');
  ok('monorepo: and committed, history is refused', r.status !== 0 && own(r), `exit ${r.status}: ${r.stderr.trim()}`);
  writeFileSync(join(MONO, '.git', 'TEST_MSG'), 'about zorblax\n');
  r = run(join(MONO, 'other'), 'msg', '../.git/TEST_MSG');
  ok('monorepo: a message file given relative to where it runs is read', r.status !== 0 && /commit message:1 matches a private term/.test(r.stderr), `exit ${r.status}: ${r.stderr.trim()}`);
  rmSync(MONO, { recursive: true, force: true });
}

if (failed) { console.error(`hygiene-test: ${failed} case(s) failed`); process.exit(1); }
