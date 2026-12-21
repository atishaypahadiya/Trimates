// Runs every fenced bash or sh block in README.md and in docs/tutorial.md,
// in order, as one bash script per file, each in a project that stands in for
// the reader's:
//
//   node scripts/readme-blocks.js [file.md ...] [--list]
//
// The stand-in is dist/readme-blocks/<file>/project/, made fresh for each
// file: itten/ is a copy of this repository's files (tracked, and new ones not
// ignored), as the submodule would be once added, with node_modules/ linked
// from here as if installed; dist/ is a copy of fixtures/, so the test print
// is the built site served at its root. itten/ is a copy, not a link, because
// scripts/serve.js started through a linked folder exits at once (ROADMAP.md,
// 0.5.x).
//
// The line before a block's fence may mark it:
// - <!-- blocks: network --> skips it (it downloads: adding the submodule,
//   npm ci, the browsers), and <!-- blocks: docker --> likewise;
// - <!-- blocks: repeated --> skips it because it shows a command a later
//   block runs: each of its lines must be a line of a block that runs, or
//   the start of one followed by more flags, or the test fails.
// Any other marker fails.
//
// Each script runs with set -euo pipefail, so the first command that fails
// stops it, and the block and its line are named. Background jobs it starts
// are stopped when it ends. After it, itten-report/report.json must be
// complete and hold at least one finding, the promise both pages make.
// The pages' server uses port 4173; the test fails at once if the port is
// taken. --list prints the blocks and whether each runs.
// Exit codes: 0, every block ran; 1, one failed; 64, bad usage.

import { readFileSync, rmSync, mkdirSync, symlinkSync, cpSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { readArgs } from '../inspector/usage.js';

const args = readArgs(process.argv.slice(2), { name: 'readme-blocks.js', usage: 'node scripts/readme-blocks.js [file.md ...] [--list]', flags: { list: 'flag' }, positional: [0, 10] });
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = args._?.length ? args._ : ['README.md', 'docs/tutorial.md'];
const SKIP = new Set(['network', 'docker', 'repeated']);
const PORT = 4173;

const parse = (file) => {
  const lines = readFileSync(join(ROOT, file), 'utf8').split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^```(\S*)\s*$/.exec(lines[i]);
    if (!open) continue;
    let j = i + 1;
    while (j < lines.length && !/^```\s*$/.test(lines[j])) j++;
    if (open[1] === 'bash' || open[1] === 'sh') {
      let k = i - 1;
      while (k >= 0 && lines[k].trim() === '') k--;
      const mark = /^<!-- blocks: ([a-z]+) -->$/.exec(lines[k]?.trim() ?? '');
      if (mark && !SKIP.has(mark[1])) { console.error(`${file}:${k + 1}: unknown block marker "${mark[1]}"; the markers are ${[...SKIP].join(', ')}`); process.exit(1); }
      blocks.push({ file, line: i + 1, skip: mark?.[1] ?? null, body: lines.slice(i + 1, j).join('\n') });
    }
    i = j;
  }
  return blocks;
};

const parsed = FILES.map((f) => ({ file: f, blocks: parse(f) }));
if (args.list) {
  for (const { blocks } of parsed) for (const b of blocks) console.log(`${b.file}:${b.line} ${b.skip ? `skipped (${b.skip})` : 'runs'}\n${b.body.replace(/^/gm, '  ')}`);
  process.exit(0);
}

// A repeated block must show only what a block that runs runs.
for (const { file, blocks } of parsed) {
  const ran = blocks.filter((b) => !b.skip).flatMap((b) => b.body.split('\n').map((l) => l.trim()));
  for (const b of blocks.filter((x) => x.skip === 'repeated')) {
    for (const line of b.body.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (!ran.some((r) => r === line || r.startsWith(`${line} `))) { console.error(`${file}:${b.line}: the repeated block's line "${line}" is in no block that runs`); process.exit(1); }
    }
  }
}

const free = () => new Promise((ok) => { const s = createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true))).listen(PORT, '127.0.0.1'); });
const files = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\0').filter(Boolean);
rmSync(join(ROOT, 'dist/readme-blocks'), { recursive: true, force: true });

const summary = [];
for (const { file, blocks } of parsed) {
  const runs = blocks.filter((b) => !b.skip);
  if (!runs.length) { console.error(`${file} has no bash block to run`); process.exit(1); }
  if (!(await free())) { console.error(`Port ${PORT}, which the pages' server uses, is taken; stop what holds it and run again.`); process.exit(1); }

  const BASE = join(ROOT, 'dist/readme-blocks', file.replace(/[/.]/g, '-'));
  const PROJECT = join(BASE, 'project');
  mkdirSync(PROJECT, { recursive: true });
  for (const f of files) if (existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(PROJECT, 'itten', f), { verbatimSymlinks: true });
  symlinkSync(join(ROOT, 'node_modules'), join(PROJECT, 'itten/node_modules'), 'dir');
  cpSync(join(ROOT, 'fixtures'), join(PROJECT, 'dist'), { recursive: true });

  // Each block is announced, and the failing one is named by a trap on ERR.
  const script = [
    'set -euo pipefail',
    "trap 'jobs -p | xargs kill 2>/dev/null || true' EXIT",
    'BLOCK=0',
    `trap 'echo "readme-blocks: the block at ${file}:$BLOCK failed (exit $?)" >&2' ERR`,
    ...runs.flatMap((b) => [`BLOCK=${b.line}`, `echo "== ${file}:${b.line}"`, b.body]),
    '',
  ].join('\n');
  writeFileSync(join(BASE, 'blocks.sh'), script);
  const started = Date.now();
  const r = spawnSync('bash', [join(BASE, 'blocks.sh')], { cwd: PROJECT, stdio: 'inherit', timeout: 20 * 60000 });
  const secs = Math.round((Date.now() - started) / 1000);
  const rel = BASE.slice(ROOT.length + 1);
  if (r.status !== 0) { console.error(`${file} blocks: failed after ${secs} s${r.signal ? ` (${r.signal})` : ''}. The script is ${rel}/blocks.sh, run in ${rel}/project/.`); process.exit(1); }

  const reportPath = join(PROJECT, 'itten-report/report.json');
  if (!existsSync(reportPath)) { console.error(`${file} blocks: they ran, but itten-report/report.json was not written`); process.exit(1); }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  if (report.status !== 'complete' || !report.findings.length) { console.error(`${file} blocks: the last report is ${report.status} with ${report.findings.length} findings; the page promises a complete run with findings`); process.exit(1); }
  const skipped = blocks.filter((b) => b.skip);
  summary.push(`${file}: ${runs.length} of ${blocks.length} ran in ${secs} s (${skipped.length} skipped: ${skipped.map((b) => `line ${b.line} ${b.skip}`).join(', ')}); the last report is complete with ${report.findings.length} findings.`);
}
console.log(`README blocks:\n${summary.map((s) => `  ${s}`).join('\n')}`);
