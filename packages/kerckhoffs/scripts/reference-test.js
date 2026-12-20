// The generated reference holds on a working tree with edits, which is when
// people run the tests: a copy of the tracked files is committed in a scratch
// repository, one tracked file is edited, and reference.js --check runs there.
//
// Usage: node scripts/reference-test.js     exit 0 when every case holds
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = join(ROOT, 'dist', 'reference-test');
let failed = 0;
const ok = (name, cond, detail = '') => { if (!cond) failed++; console.log(`${cond ? 'PASS' : 'FAIL'}  reference-test: ${name}${detail && !cond ? `  (${detail})` : ''}`); };

rmSync(SCRATCH, { recursive: true, force: true });
mkdirSync(SCRATCH, { recursive: true });
// The copy is of the files on disk, not of HEAD, so the test covers edits to
// reference.js itself before they are committed.
const tracked = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter((f) => f && existsSync(join(ROOT, f)));
for (const f of tracked) cpSync(join(ROOT, f), join(SCRATCH, f), { recursive: true });
// Hooks off and a fixed identity: the scratch commit is never pushed, and the
// owner's hooks would read files this copy does not have.
const git = (...a) => execFileSync('git', ['-C', SCRATCH, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=reference-test', '-c', 'user.email=reference-test@example.invalid', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
git('init', '-q');
git('add', '-A');
git('commit', '-q', '-m', 'scratch');
appendFileSync(join(SCRATCH, 'README.md'), '\n');

const node = (...a) => spawnSync(process.execPath, a, { cwd: SCRATCH, encoding: 'utf8' });
const version = node('bin/kerckhoffs.js', '--version');
ok('the copy reports uncommitted changes, so the case below is a real edited tree', / \(uncommitted changes\)$/.test(version.stdout.trim()), version.stdout.trim());
const check = node('scripts/reference.js', '--check');
ok('reference.js --check passes with a tracked file edited', check.status === 0, (check.stdout + check.stderr).trim().split('\n').filter((l) => l.startsWith('FAIL')).join('; '));

rmSync(SCRATCH, { recursive: true, force: true });

// The pages on disk, not the scratch copy, so a row dropped by hand fails
// here even though the generator would put it back.
const page = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const { OPTIONS, parseArgs } = await import(pathToFileURL(join(ROOT, 'lib', 'options.js')).href);
const usageLine = spawnSync(process.execPath, [join(ROOT, 'bin', 'kerckhoffs.js')], { encoding: 'utf8' }).stderr;
const accepted = [...new Set([...OPTIONS.map((o) => o.flag), ...usageLine.matchAll(/--[a-z][a-z-]*/g).map((m) => m[0])])];
const refused = accepted.filter((f) => parseArgs(['dir', f, 'value']).unknown && !OPTIONS.find((o) => o.flag === f)?.alone);
ok('the parser accepts every flag the usage line names', !refused.length, refused.join(' '));
const flagsTable = /^## Flags\n([\s\S]*?)(?=^## )/m.exec(page('docs/reference/command.md'))?.[1] ?? '';
const rowless = accepted.filter((f) => !flagsTable.split('\n').some((l) => l.startsWith(`| \`${f}\``) || l.startsWith(`| \`${f} `)));
ok('every flag the parser accepts has a row in command.md\'s Flags table', accepted.length > 0 && !rowless.length, rowless.join(' '));
// The flags that reach outside the files: the claim that a scan needs no
// URL, credentials or environment variables must be scoped to exclude each.
const reaching = ['--live', '--live-db'];
const claims = page('docs/CONTRACT.md').split(/(?<=\.)\s+/).filter((x) => /needs no URL|no environment variables/.test(x));
const unscoped = claims.filter((x) => reaching.some((f) => !new RegExp(`\`${f}\``).test(x)));
ok('CONTRACT\'s "no URL, credentials or environment variables" claim excludes --live and --live-db', claims.length > 0 && !unscoped.length, unscoped.join(' | ') || 'no such claim found');

if (failed) { console.error(`reference-test: ${failed} case(s) failed`); process.exit(1); }
