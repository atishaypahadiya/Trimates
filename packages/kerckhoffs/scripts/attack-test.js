// Small apps written to beat this reader: a real problem dressed so that it
// stays silent, or safe code dressed so that it raises an alarm. Each one
// here once worked. fixtures/attacks/*.txt holds them whole:
//
//   @@ shared <id>                 a file several apps use
//   @@ app <name> | <expected>
//   @@ file <path> [= <id>]        its text follows, or is the shared one
//
// <expected> is the check that must report it; "<check>, not judged" when
// the most that can truly be said is that the route was not judged; "silent"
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
import { scan } from '../bin/kerckhoffs.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FROM = join(ROOT, 'fixtures', 'attacks');
const OUT = join(ROOT, 'dist', 'attacks');
const ONLY = ['auth-rate-limit', 'client-derived-value', 'costly-unlimited', 'csrf', 'deny-by-default', 'error-detail', 'flow-order', 'input-bounds', 'limiter-spoofable-key', 'limiter-unmounted', 'mass-assignment', 'object-ownership', 'ssrf', 'unauthenticated-write'];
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

let failed = 0;
let ran = 0;
let known = 0;
rmSync(OUT, { recursive: true, force: true });
for (const file of readdirSync(FROM).filter((f) => f.endsWith('.txt')).sort()) {
  const missed = [];
  const held = [];
  const apps = read(file).filter((a) => !asked || a.name === asked);
  for (const { name, want, files } of apps) {
    const dir = join(OUT, file.slice(0, -4), name);
    for (const [path, lines] of files) {
      const to = normalize(join(dir, path));
      if (!to.startsWith(dir)) throw new Error(`${file}: ${name} writes outside its folder`);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, lines.join('\n'));
    }
    const { findings, reason = '' } = scan(dir, { only: ONLY });
    const real = new Set(findings.filter((f) => !f.kerckhoffs?.notJudged).map((f) => f.check));
    const open = new Set(findings.filter((f) => f.kerckhoffs?.notJudged).map((f) => f.check));
    const [check, more] = want.split(', ');
    const holds = check === 'silent' ? more === 'read' ? !real.size && !open.size : !(more ? real.has(more) : real.size) : more ? real.has(check) || open.has(check) : real.has(check);
    const [stopped] = reason.match(/[\w+-]+: stopped by an error.*/) ?? [];
    if (stopped) missed.push(`${name}: ${stopped}`);
    else if (!holds) missed.push(`${name}: expected ${want}, got ${[...real].join(', ') || 'nothing'}${open.has(check) ? ', not judged' : ''}`);
    else held.push(name);
    if (file !== MISSES) ran++;
  }
  if (file === MISSES) {
    if (apps.length) console.log(`KNOWN attacks: ${missed.length} of ${apps.length} known misses still beat it${missed.map((m) => `\n      ${m}`).join('')}${held.length ? `\n      now held, so move to a file that must hold: ${held.join(', ')}` : ''}`);
    known += apps.length;
    continue;
  }
  failed += missed.length;
  if (apps.length) console.log(`${missed.length ? 'FAIL' : 'PASS'}  attacks: ${file}, ${apps.length} apps${missed.map((m) => `\n      ${m}`).join('')}`);
}
rmSync(OUT, { recursive: true, force: true });
console.log(failed ? `\n${failed} of ${ran} failed` : `\nall ${ran} held`);
process.exit(failed || !(ran || asked && known) ? 1 : 0);
