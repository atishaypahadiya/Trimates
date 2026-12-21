// The Agent Skill (skills/kerckhoffs): the folder matches the repository, its
// frontmatter follows the specification, and a copy of it, as an install
// leaves it, runs on its own: --version names no other repository's commit
// (the copy sits inside this checkout, as an install sits inside the
// owner's), names the source gh skill install records, and a scan from the
// copy finds a planted defect and writes only the report.
// Exports run(); returns what failed, as sentences.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, frontmatter, SKILL } from './skill.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist', 'skill-test');

export async function run() {
  const fails = [...check()];
  // The validator rejects what the specification forbids.
  const fm = (head) => frontmatter(`---\n${head}\n---\nbody\n`, 'kerckhoffs').errors;
  const bad = [
    ['an uppercase name', 'name: Kerckhoffs\ndescription: x'],
    ['a name with two hyphens in a row', 'name: kerck--hoffs\ndescription: x'],
    ['a name that ends with a hyphen', 'name: kerckhoffs-\ndescription: x'],
    ['a name that is not the folder', 'name: other\ndescription: x'],
    ['no description', 'name: kerckhoffs'],
    ['a description over 1024 characters', `name: kerckhoffs\ndescription: ${'x'.repeat(1025)}`],
    ['a field the specification does not define', 'name: kerckhoffs\ndescription: x\nversion: 1'],
    ['compatibility over 500 characters', `name: kerckhoffs\ndescription: x\ncompatibility: ${'x'.repeat(501)}`],
  ];
  for (const [what, head] of bad) if (!fm(head).length) fails.push(`the frontmatter check accepts ${what}`);
  if (fm('name: kerckhoffs\ndescription: x\nmetadata:\n  version: "1.0"').length) fails.push('the frontmatter check rejects a valid minimal SKILL.md');

  rmSync(OUT, { recursive: true, force: true });
  try {
    // dist/ is inside this checkout and ignored by git: the copy is not its
    // own checkout, as an install inside the owner's repository is not.
    const copy = join(OUT, 'kerckhoffs');
    cpSync(SKILL, copy, { recursive: true, filter: (p) => !/\/(dist|kerckhoffs-report)(\/|$)/.test(p.slice(SKILL.length)) });
    const version = JSON.parse(readFileSync(join(copy, 'package.json'), 'utf8')).version;
    const node = (...a) => spawnSync(process.execPath, [join(copy, 'bin', 'kerckhoffs.js'), ...a], { encoding: 'utf8', timeout: 60000, cwd: OUT });
    const head = spawnSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();

    const v = node('--version');
    if (v.status !== 0 || v.stdout !== `kerckhoffs ${version} commit unknown\n`) fails.push(`the copy's --version printed "${v.stdout.trim()}" (exit ${v.status}), not "kerckhoffs ${version} commit unknown"${head && v.stdout.includes(head) ? ': it named the enclosing checkout\'s commit' : ''}`);

    // What gh skill install writes into the frontmatter (gh 2.103.3): the
    // metadata map, re-indented, with the source repository and ref.
    const md = join(copy, 'SKILL.md');
    writeFileSync(md, readFileSync(md, 'utf8').replace(/^metadata:\n/m, 'metadata:\n    github-path: skills/kerckhoffs\n    github-ref: v9.9.9\n    github-repo: https://github.com/example/kerckhoffs\n'));
    const iv = node('--version');
    const want = `kerckhoffs ${version} v9.9.9 (skill installed from https://github.com/example/kerckhoffs)\n`;
    if (iv.status !== 0 || iv.stdout !== want) fails.push(`the installed copy's --version printed "${iv.stdout.trim()}" (exit ${iv.status}), not "${want.trim()}"`);

    // A planted defect: Firestore open to everyone.
    const app = join(OUT, 'app');
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, 'firebase.json'), '{ "firestore": { "rules": "firestore.rules" } }\n');
    writeFileSync(join(app, 'firestore.rules'), "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /{document=**} {\n      allow read, write: if true;\n    }\n  }\n}\n");
    const at = join(OUT, 'report.json');
    const s = node(app, '--out', at);
    const rep = existsSync(at) ? JSON.parse(readFileSync(at, 'utf8')) : null;
    if (s.status !== 1 || rep?.schema !== 'report/1' || !rep.findings.some((f) => f.check === 'firebase-open-rules' && f.severity === 'error')) fails.push(`a scan from the copy exited ${s.status} and did not report the open Firestore rules as an error: ${(s.stderr || s.stdout).trim().split('\n').at(-1)}`);
    if (existsSync(join(copy, 'dist'))) fails.push('a scan from the copy with --out wrote into the skill folder');
  } finally { rmSync(OUT, { recursive: true, force: true }); }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) { console.error('usage: node scripts/skill-test.js'); process.exit(64); }
  const fails = await run();
  for (const f of fails) console.error(`skill: ${f}`);
  console.log(fails.length ? `${fails.length} failed.` : 'The skill matches the repository and runs from a copy.');
  process.exit(fails.length ? 1 : 0);
}
