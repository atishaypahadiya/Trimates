// Bad input files (docs/CONTRACT.md, "Exit codes"). Every file or folder a
// command reads because a flag or argument named it is given missing,
// unreadable, as JSON of another kind, as text that is not JSON and as
// binary; every --out is given a path that cannot be written. Each exits 64
// before any work starts, with one line on stderr that names the file and no
// stack trace, and writes nothing. A readable file that is not valid stays
// the answer (1) of the commands that exist to say so: --validate, and
// overrides.js validate and check.
// Usage: node scripts/input-test.js [--json <file>] [--itten <checkout>]
//   --json writes every case with its exit code and stderr; --itten runs the
//   commands of another checkout (to record an older version), and then the
//   exit codes are recorded, not judged.
// Exports cases() and run() for scripts/check.js; run() returns the failures.

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, existsSync, readdirSync, lstatSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { readArgs } from '../inspector/usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Nothing answers here; a command that got past its checks would fail to load it, not hang.
const URL = 'http://127.0.0.1:9/';
const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;

// The bad forms of a file, each made at path p.
const FILE = {
  missing: () => {},
  unreadable: (p) => { writeFileSync(p, '{}\n'); chmodSync(p, 0o000); },
  'JSON of another kind': (p) => writeFileSync(p, '{ "note": "a JSON file of another kind" }\n'),
  'not JSON': (p) => writeFileSync(p, 'this is not JSON\n'),
  binary: (p) => writeFileSync(p, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52])),
};
const TEXT = { missing: FILE.missing, unreadable: FILE.unreadable, binary: FILE.binary };
const FOLDER = { missing: () => {}, 'a file, not a folder': (p) => writeFileSync(p, 'x\n') };
const OUT_FOLDER = {
  'a file, not a folder': (p) => writeFileSync(p, 'x\n'),
  'under a file': (p) => { writeFileSync(dirname(p), 'x\n'); },
  'not writable': (p) => { mkdirSync(p); chmodSync(p, 0o500); },
};
const OUT_FILE = {
  'a folder, not a file': (p) => mkdirSync(p),
  'under a file': (p) => { writeFileSync(dirname(p), 'x\n'); },
};

// [command and flag, forms, argv for the bad path p and a fresh --out o, exit code by form (default 64), path p under a folder]
export function cases(tmp) {
  const good = (name, text) => { const f = join(tmp, name); writeFileSync(f, text); return f; };
  const system = good('good.system.json', '{ "name": "input test" }\n');
  const report = good('good.report.json', '{ "status": "complete", "findings": [] }\n');
  const overrides = good('good.overrides.json', '{ "overrides": [] }\n');
  const shardDir = (kind) => (p) => { mkdirSync(p); FILE[kind](join(p, 'shard.json')); };
  const verdict = { 'JSON of another kind': 1 };
  return [
    ['inspect.js --system', FILE, (p, o) => ['inspector/inspect.js', URL, '--out', o, '--system', p]],
    ['inspect.js --validate', FILE, (p) => ['inspector/inspect.js', '--validate', p], verdict],
    ['inspect.js --baseline', FILE, (p, o) => ['inspector/inspect.js', URL, '--out', o, '--baseline', p]],
    ['inspect.js --write-baseline', { ...FILE, missing: undefined, 'under a file': OUT_FILE['under a file'] }, (p, o) => ['inspector/inspect.js', URL, '--out', o, '--write-baseline', p], {}, true],
    ['inspect.js --merge', { ...FOLDER, 'no shard.json in it': (p) => mkdirSync(p), ...Object.fromEntries(['unreadable', 'JSON of another kind', 'not JSON', 'binary'].map((k) => [`shard.json ${k}`, shardDir(k)])) }, (p, o) => ['inspector/inspect.js', URL, '--out', o, '--merge', p]],
    ['inspect.js --out', OUT_FOLDER, (p) => ['inspector/inspect.js', URL, '--out', p], {}, true],
    ['fix.js --root', FOLDER, (p, o) => ['inspector/fix.js', URL, '--out', o, '--root', p]],
    ['fix.js --system', FILE, (p, o) => ['inspector/fix.js', URL, '--root', tmp, '--out', o, '--system', p]],
    ['fix.js --apply', FILE, (p, o) => ['inspector/fix.js', URL, '--root', tmp, '--out', o, '--apply', p]],
    ['fix.js --out', OUT_FOLDER, (p) => ['inspector/fix.js', URL, '--root', tmp, '--out', p], {}, true],
    ['packets.js --root', FOLDER, (p, o) => ['inspector/packets.js', URL, '--report', report, '--out', o, '--root', p]],
    ['packets.js --report', FILE, (p, o) => ['inspector/packets.js', URL, '--root', tmp, '--out', o, '--report', p]],
    ['packets.js --system', FILE, (p, o) => ['inspector/packets.js', URL, '--root', tmp, '--report', report, '--out', o, '--system', p]],
    ['packets.js --codeowners', TEXT, (p, o) => ['inspector/packets.js', URL, '--root', tmp, '--report', report, '--out', o, '--codeowners', p]],
    ['packets.js --out', OUT_FOLDER, (p) => ['inspector/packets.js', URL, '--root', tmp, '--report', report, '--out', p], {}, true],
    ['overrides.js render --in', FILE, (p, o) => ['scripts/overrides.js', 'render', '--in', p, '--out', join(o, 'o.md')]],
    ['overrides.js validate --in', FILE, (p) => ['scripts/overrides.js', 'validate', '--in', p], verdict],
    ['overrides.js check --in', FILE, (p, o) => ['scripts/overrides.js', 'check', '--in', p, '--out', join(o, 'o.md')], verdict],
    ['overrides.js render --out', OUT_FILE, (p) => ['scripts/overrides.js', 'render', '--in', overrides, '--out', p], {}, true],
    ['overrides.js check --out', { unreadable: FILE.unreadable, binary: FILE.binary }, (p) => ['scripts/overrides.js', 'check', '--in', overrides, '--out', p]],
    ['telemetry.js --from', FOLDER, (p, o) => ['scripts/telemetry.js', '--from', p, '--out', join(o, 't.md')]],
    ['telemetry.js --out', OUT_FILE, (p) => ['scripts/telemetry.js', '--from', tmp, '--out', p], {}, true],
    ['telemetry.js --json', OUT_FILE, (p, o) => ['scripts/telemetry.js', '--from', tmp, '--out', join(o, 't.md'), '--json', p], {}, true],
    ['compare-versions.mjs <dir>', { ...FOLDER, 'a folder without the runs': (p) => mkdirSync(p) }, (p, o) => ['scripts/compare-versions.mjs', p, '--a', 'x', '--b', 'y', '--out', join(o, 'c.md')]],
    ['serve.js [dir]', FOLDER, (p) => ['scripts/serve.js', '0', p]],
  ].flatMap(([input, forms, argv, codes = {}, nested = false]) => Object.entries(forms).filter(([, make]) => make).map(([form, make]) => ({ input, form, make, argv, expect: codes[form] ?? 64, nested })));
}

const exec = (itten, argv, cwd) => new Promise((done) => {
  const c = spawn(process.execPath, [join(itten, argv[0]), ...argv.slice(1)], { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  c.stderr.on('data', (d) => { err += d; });
  // A command that ignored a bad path and went on to run (an old version, or a regression) is stopped here.
  const kill = setTimeout(() => c.kill('SIGKILL'), 60000);
  // 'close', not 'exit': at 'exit' the child's stderr may not all have arrived.
  c.on('close', (code, signal) => { clearTimeout(kill); done({ code: code ?? signal, stderr: err.trim() }); });
});

export async function run({ itten = ROOT, json = null } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'itten-input-'));
  const fails = [];
  const rows = [];
  try {
    const all = cases(tmp).filter((c) => !(asRoot && /unreadable|not writable/.test(c.form)));
    let n = 0;
    const one = async (c) => {
      const i = n++;
      const box = join(tmp, `case-${i}`);
      mkdirSync(box);
      const p = c.nested ? join(box, 'parent', 'bad') : join(box, 'bad');
      if (c.nested && c.form !== 'under a file') mkdirSync(join(box, 'parent'));
      c.make(p);
      const o = join(box, 'out');
      const r = await exec(itten, c.argv(p, o), box);
      const lines = r.stderr ? r.stderr.split('\n') : [];
      rows.push({ input: c.input, form: c.form, code: r.code, lines: lines.length, stack: /\n\s+at /.test(r.stderr), stderr: lines.slice(0, 3).join(' / ').slice(0, 300) });
      if (itten !== ROOT) return;
      const what = `${c.input} ${c.form}`;
      if (r.code !== c.expect) fails.push(`${what}: exits ${r.code}, not ${c.expect} (${lines[0] ?? 'nothing on stderr'})`);
      if (c.expect === 64) {
        if (lines.length !== 1) fails.push(`${what}: ${lines.length} lines on stderr, not 1`);
        else if (!lines[0].includes(p)) fails.push(`${what}: stderr does not name the file: ${lines[0]}`);
        if (existsSync(o)) fails.push(`${what}: wrote ${o}`);
      }
      if (/\n\s+at /.test(r.stderr)) fails.push(`${what}: prints a stack trace`);
    };
    const queue = [...all];
    await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) await one(queue.shift()); }));
    rows.sort((a, b) => a.input.localeCompare(b.input) || a.form.localeCompare(b.form));
    if (json) writeFileSync(json, JSON.stringify(rows, null, 1) + '\n');
    if (asRoot) console.log('Running as root, so the unreadable and not-writable cases are skipped.');
    console.log(`${rows.length} cases.`);
  } finally {
    // Undo the modes the cases set, so the folder can be removed.
    chmodRecursive(tmp);
    rmSync(tmp, { recursive: true, force: true });
  }
  return fails;
}

function chmodRecursive(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    try { chmodSync(p, 0o700); } catch { /* not ours */ }
    if (lstatSync(p).isDirectory()) chmodRecursive(p);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = readArgs(process.argv.slice(2), { name: 'input-test.js', usage: 'node scripts/input-test.js [--json <file>] [--itten <checkout>]', flags: { json: 'value', itten: 'value' } });
  const fails = await run({ itten: args.itten ?? ROOT, json: args.json ?? null });
  for (const f of fails) console.error(`FAIL ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'Every bad input file and every --out that cannot be written exits 64 in one line, before any work and writing nothing.');
  process.exit(fails.length ? 1 : 0);
}
