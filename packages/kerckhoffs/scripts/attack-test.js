// Small apps written to beat this reader: a real problem dressed so that it
// stays silent, or safe code dressed so that it raises an alarm. Each one
// here once worked. fixtures/attacks/*.txt holds them whole:
//
//   @@ shared <id>                 a file several apps use
//   @@ app <name> | <expected>
//   @@ file <path> [= <id>]        its text follows, or is the shared one
//
// <expected> is the check that must report it, "<check>, problem" as an error or
// a warning, or held back by nothing but the rate its whole check is wrong at
// (UNSURE in lib/app/weigh.js, lib/plain.js, UNFOLLOWED in checks/errors-and-logs.js, lib/error-from.js),
// "<check>, error" where not even that may hold it back, "<check>, by hand" as something to look at and no more; "<check>, not
// judged" when the most that can truly be said is that the route was not judged;
// "<check>, said" when either will do, and only silence is wrong;
// "<check>, <check>" where both must; "silent"
// for no finding of any check here, "silent, <check>" for none of that one, or
// "silent, read" for none and nothing left unjudged.
//
// known-misses.txt holds the ones that still beat it, with what should be said.
// They are run and listed every time and fail nothing; one that starts to hold
// is named, to be moved to a file that must.
//
// Usage: node scripts/attack-test.js [name]     exit 0 when every app holds
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { scan } from '../bin/kerckhoffs.js';
import { UNFOLLOWED } from '../checks/errors-and-logs.js';
import { UNSURE } from '../lib/app/weigh.js';
import { isPlain } from '../lib/plain.js';
import { isWhence } from '../lib/error-from.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FROM = join(ROOT, 'fixtures', 'attacks');
const OUT = join(ROOT, 'dist', 'attacks');
const ONLY = ['auth-rate-limit', 'client-derived-value', 'costly-unlimited', 'csrf', 'deny-by-default', 'error-detail', 'flow-order', 'input-bounds', 'jwt-unverified', 'limiter-spoofable-key', 'limiter-unmounted', 'mass-assignment', 'object-ownership', 'secret-in-repo', 'ssrf', 'unauthenticated-write'];
const THREADS = 3;
const MISSES = 'known-misses.txt';
const asked = process.argv[2];

function read(file) {
  const shared = new Map();
  const apps = [];
  let into = null;
  for (const line of readFileSync(join(FROM, file), 'utf8').split('\n')) {
    const m = line.match(/^@@ (shared|app|file) (.*)$/);
    if (!m) { into?.push(line); continue; }
    if (m[1] === 'shared') { into = []; shared.set(m[2], into); continue; }
    if (m[1] === 'app') { const [name, want] = m[2].split(' | '); apps.push({ name, want, files: [] }); into = null; continue; }
    const [path, id] = m[2].split(' = ');
    into = id ? null : [];
    apps.at(-1).files.push([path, id ? shared.get(id) : into]);
  }
  return apps;
}

// Held back by what is open of its whole check, and by nothing seen of this one.
const general = ({ check, kerckhoffs }) => { const why = kerckhoffs?.byHand?.why; return !!why && (why === UNSURE[check] || isPlain(why) || check === 'error-detail' && (UNFOLLOWED.includes(why) || isWhence(why))); };

function run({ name, want, files }, dir) {
  for (const [path, text] of files) {
    const to = normalize(join(dir, path));
    if (!to.startsWith(dir)) throw new Error(`${name} writes outside its folder`);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text);
  }
  const { findings, reason = '' } = scan(dir, { only: ONLY, measured: false });
  const real = new Set(findings.filter((f) => !f.kerckhoffs?.notJudged).map((f) => f.check));
  const open = new Set(findings.filter((f) => f.kerckhoffs?.notJudged).map((f) => f.check));
  const [check, more] = want.split(', ');
  const levels = new Set(findings.filter((f) => f.check === check && !f.kerckhoffs?.notJudged).map((f) => (f.severity !== 'info' ? 'problem' : general(f) ? 'held' : 'by hand')));
  const as = { error: () => levels.has('problem'), problem: () => levels.has('problem') || levels.has('held'), 'by hand': () => (levels.has('by hand') || levels.has('held')) && !levels.has('problem'), 'not judged': () => open.has(check) && !real.has(check), said: () => open.has(check) || real.has(check) };
  const holds = check === 'silent' ? more === 'read' ? !real.size && !open.size : !(more ? real.has(more) : real.size) : more ? (as[more] ?? (() => real.has(check) && real.has(more)))() : real.has(check);
  // Silence is said to be safety, so a check with a list of reasons (lib/app/quiet.js) gives one each time.
  const bare = findings.flatMap((f) => f.kerckhoffs?.notJudged?.routes ?? []).find((r) => /holds no reason why$/.test(r.why ?? ''));
  if (bare) return `${name}: ${bare.method} ${bare.path}: ${bare.why}`;
  // Nor is a check that threw one that said it could not tell.
  const threw = findings.flatMap((f) => f.kerckhoffs?.notJudged?.routes ?? []).find((r) => /^an error stopped its judging/.test(r.why ?? ''));
  if (threw) return `${name}: ${threw.method} ${threw.path}: ${threw.why}`;
  const [stopped] = reason.match(/[\w+-]+: stopped by an error.*/) ?? [];
  if (stopped) return `${name}: ${stopped}`;
  return holds ? null : `${name}: expected ${want}, got ${[...real].join(', ') || 'nothing'}${levels.size ? ` (${[...levels].join(', ')})` : ''}${open.has(check) ? ', not judged' : ''}`;
}

const all = readdirSync(FROM).filter((f) => f.endsWith('.txt')).sort()
  .flatMap((file) => read(file).filter((a) => !asked || a.name === asked).map((a) => ({ ...a, file, files: a.files.map(([path, lines]) => [path, lines.join('\n')]) })));

if (!isMainThread) {
  const { shard } = workerData;
  for (const [i, a] of all.entries()) if (i % THREADS === shard) parentPort.postMessage([i, run(a, join(OUT, a.file.slice(0, -4), a.name))]);
} else {
  rmSync(OUT, { recursive: true, force: true });
  const said = new Map();
  await Promise.all(Array.from({ length: Math.min(THREADS, all.length) }, (_, shard) => new Promise((done, fail) => {
    const w = new Worker(fileURLToPath(import.meta.url), { argv: process.argv.slice(2), workerData: { shard } });
    w.on('message', ([i, missed]) => said.set(i, missed));
    w.on('error', fail);
    w.on('exit', done);
  })));
  rmSync(OUT, { recursive: true, force: true });
  let failed = all.length - said.size;
  if (failed) console.log(`FAIL  attacks: ${failed} apps gave no answer`);
  let ran = 0;
  for (const file of new Set(all.map((a) => a.file))) {
    const mine = [...all.entries()].filter(([, a]) => a.file === file);
    const missed = mine.flatMap(([i]) => said.get(i) ?? []);
    const list = missed.map((m) => `\n      ${m}`).join('');
    if (file === MISSES) {
      const held = mine.filter(([i]) => said.get(i) === null).map(([, a]) => a.name);
      console.log(`KNOWN attacks: ${missed.length} of ${mine.length} known misses still beat it${list}${held.length ? `\n      now held, so move to a file that must hold: ${held.join(', ')}` : ''}`);
      continue;
    }
    ran += mine.length;
    failed += missed.length;
    console.log(`${missed.length ? 'FAIL' : 'PASS'}  attacks: ${file}, ${mine.length} apps${list}`);
  }
  console.log(failed ? `\n${failed} of ${ran} failed` : `\nall ${ran} held`);
  process.exit(failed || !all.length ? 1 : 0);
}
