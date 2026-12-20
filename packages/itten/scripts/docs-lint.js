// The documentation's linters, in one run:
//
//   node scripts/docs-lint.js
//
// 1. markdownlint-cli2, with .markdownlint-cli2.jsonc, on the README and docs/.
// 2. Vale, with .vale.ini and the style in .vale/styles/Itten/, on every
//    tracked prose file (the full-sentences rule on the hand-written pages
//    only): README.md, ROADMAP.md, CHANGELOG.md, ITTEN.md, docs/
//    (but docs/reference/), reference/, protocol/, library/, research/,
//    patterns/ and skills/itten/SKILL.md. Where
//    the local .itten-private-terms exists, its patterns are written first to
//    .vale/styles/Itten/PrivateTerms.yml (ignored by git), so the names the
//    public style does not carry are checked too; without it that rule is
//    skipped with a warning, as the check's hygiene gate is. Before the pages,
//    a sample of every term is linted on stdin, and a term the rule misses
//    fails the run (scripts/lib/private-terms.js).
// 3. lychee on every link and #fragment in the hand-written pages: README.md,
//    docs/tutorial.md, docs/evidence.md and docs/explanation/. GITHUB_TOKEN, when
//    set, is passed to it for github.com.
// 4. Each page rendered by GitHub's Markdown API (gh api /markdown, as the
//    repository's README is), and every mermaid block parsed by mermaid in
//    Chromium, since GitHub draws mermaid in the browser and the API does not
//    parse it.
// 5. ITTEN.md's table of the Action's inputs against the defaults in action.yml.
//
// The tools are pinned in scripts/docs/ (bash scripts/docs/setup.sh installs
// them). Exit codes: 0, all pass; 1, one fails; 64, bad usage.

import { readFileSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readArgs } from '../inspector/usage.js';
import { readTerms, valeRule, selfCheck } from './lib/private-terms.js';

readArgs(process.argv.slice(2), { name: 'docs-lint.js', usage: 'node scripts/docs-lint.js', flags: {} });
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOOLS = join(ROOT, 'scripts/docs');
const BIN = join(TOOLS, 'bin');
const PINNED = { vale: 'vale version 3.26.0', lychee: 'lychee 0.24.2' };
const HAND = ['README.md', 'docs/tutorial.md', 'docs/evidence.md', ...readdirSync(join(ROOT, 'docs/explanation')).filter((n) => n.endsWith('.md')).sort().map((n) => `docs/explanation/${n}`)];
const PROSE = spawnSync('git', ['ls-files', '-z', '--', 'README.md', 'ROADMAP.md', 'CHANGELOG.md', 'ITTEN.md', 'docs/*.md', 'reference/*.md', 'protocol/*.md', 'library/*.md', 'research/*.md', 'patterns/*.md', 'skills/itten/SKILL.md'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\0').filter((f) => f && !f.startsWith('docs/reference/'));
if (!PROSE.includes('README.md')) { console.error('docs-lint.js: git ls-files did not list the prose files'); process.exit(1); }
const ALL = [...HAND, ...readdirSync(join(ROOT, 'docs/reference')).filter((n) => n.endsWith('.md')).sort().map((n) => `docs/reference/${n}`)];
const failed = [];
const run = (name, cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });
  if (r.error) { failed.push(name); console.error(`${name}: ${r.error.message}`); return r; }
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) { failed.push(name); console.error(`${name}: failed\n${out}`); } else console.log(`${name}: passed. ${out.split('\n').at(-1)}`);
  return r;
};
const tool = (name) => {
  const p = join(BIN, name);
  const v = existsSync(p) ? spawnSync(p, ['--version'], { encoding: 'utf8' }).stdout?.trim() : null;
  if (v !== PINNED[name]) { failed.push(name); console.error(`${name}: ${v ? `${v} found, ${PINNED[name]} expected` : 'not installed'} in scripts/docs/bin; run bash scripts/docs/setup.sh`); return null; }
  return p;
};
const markdownlint = join(TOOLS, 'node_modules/.bin/markdownlint-cli2');

// 1. markdownlint
if (existsSync(markdownlint)) run('markdownlint', markdownlint, []);
else { failed.push('markdownlint'); console.error('markdownlint: not installed; run bash scripts/docs/setup.sh'); }

// 2. Vale, with the local list's patterns when it is there
const TERMS = join(ROOT, '.itten-private-terms');
const PRIVATE_RULE = join(ROOT, '.vale/styles/Itten/PrivateTerms.yml');
const VALE_CONFIG = join(ROOT, '.vale.ini');
rmSync(PRIVATE_RULE, { force: true });
const vale = tool('vale');
if (existsSync(TERMS)) {
  const list = readTerms(ROOT);
  writeFileSync(PRIVATE_RULE, valeRule(list));
  if (vale) {
    const missed = selfCheck({ vale, config: VALE_CONFIG, terms: list.terms });
    if (missed.length) { failed.push('vale private terms'); console.error(`vale private terms: failed\n${missed.join('\n')}`); } else console.log(`vale private terms: passed. The rule catches a sample of each of the ${list.terms.length} terms.`);
  }
} else console.warn('vale: .itten-private-terms is missing, so the private terms rule is skipped; the public rules run.');
// The full-sentences rule holds the hand-written pages only; the reference corpus, the protocol and the library
// use lists and table-like lines that it would flag, so the rest of the prose gets every other rule.
const OTHERS = '--filter=.Name != "Itten.Sentences"';
const REST = PROSE.filter((f) => !HAND.includes(f) && f !== 'skills/itten/SKILL.md');
// Vale reads front matter as prose, and the skill's `name: itten` is an identifier, so its body goes on stdin.
const SKILL_BODY = readFileSync(join(ROOT, 'skills/itten/SKILL.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');
if (vale) {
  run('vale', vale, ['--config', VALE_CONFIG, '--no-wrap', ...HAND]);
  run('vale, the rest of the prose', vale, ['--config', VALE_CONFIG, '--no-wrap', OTHERS, ...REST]);
  run('vale, skills/itten/SKILL.md', vale, ['--config', VALE_CONFIG, '--no-wrap', OTHERS, '--ext=.md'], { input: SKILL_BODY });
}
rmSync(PRIVATE_RULE, { force: true });

// 3. lychee
const lychee = tool('lychee');
if (lychee) run('lychee', lychee, ['--no-progress', '--include-fragments', '--root-dir', ROOT, '--max-concurrency', '8', ...(process.env.GITHUB_TOKEN ? ['--github-token', process.env.GITHUB_TOKEN] : []), ...ALL]);

// 4. GitHub's renderer, and mermaid in Chromium
const blocks = [];
let rendered = 0;
for (const f of ALL) {
  const text = readFileSync(join(ROOT, f), 'utf8');
  const r = spawnSync('gh', ['api', '/markdown', '-f', `text=${text}`, '-f', 'mode=gfm', '-f', 'context=atishaypahadiya/Itten'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.error || r.status !== 0 || !r.stdout.trim()) { failed.push(`render ${f}`); console.error(`render: ${f} did not render: ${(r.error?.message ?? r.stderr).trim()}`); continue; }
  rendered++;
  const fenced = [...text.matchAll(/^```mermaid\n([\s\S]*?)^```$/gm)].map((m) => m[1]);
  if (fenced.length && (r.stdout.match(/lang="mermaid"|data-type="mermaid"|class="language-mermaid"/g) ?? []).length < fenced.length) { failed.push(`render ${f}`); console.error(`render: ${f} has ${fenced.length} mermaid blocks, and GitHub's HTML does not mark them all as mermaid`); }
  for (const src of fenced) blocks.push({ f, src });
}
if (rendered === ALL.length) console.log(`render: passed. ${rendered} pages rendered by GitHub's Markdown API.`);
if (blocks.length) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ path: join(TOOLS, 'node_modules/mermaid/dist/mermaid.min.js') });
    let bad = 0;
    for (const b of blocks) {
      const err = await page.evaluate(async (src) => { try { await window.mermaid.parse(src); return null; } catch (e) { return String(e.message ?? e); } }, b.src);
      if (err) { bad++; console.error(`mermaid: a block in ${b.f} does not parse: ${err.split('\n')[0]}`); }
    }
    if (bad) failed.push('mermaid'); else console.log(`mermaid: passed. ${blocks.length} block(s) parse.`);
  } finally { await browser.close(); }
}

// 5. ITTEN.md's table of the Action's inputs against action.yml: a default written in the table is the
// default the Action has. 0.5.0 to 0.5.3 gave fail-on as errors there while the Action used warnings.
{
  const yml = readFileSync(join(ROOT, 'action.yml'), 'utf8');
  const inputs = yml.split(/^inputs:/m)[1].split(/^[a-z]+:/m)[0];
  const defaults = Object.fromEntries([...inputs.matchAll(/^ {2}([a-z-]+):\n((?: {4}.*\n)+)/gm)].map(([, k, body]) => [k, /^ {4}default: ?(.*)$/m.exec(body)?.[1].trim().replace(/^['"]|['"]$/g, '') ?? '']));
  const rows = [...readFileSync(join(ROOT, 'ITTEN.md'), 'utf8').matchAll(/^\| `([a-z-]+)` \| `([^`|]*)` \|/gm)].filter(([, k]) => k in defaults);
  const wrong = rows.filter(([, k, v]) => defaults[k] !== '' && defaults[k] !== v);
  for (const [, k, v] of wrong) console.error(`ITTEN.md: the Action input ${k} defaults to ${defaults[k]} in action.yml, not ${v}`);
  if (wrong.length || !rows.length) failed.push('action inputs');
  else console.log(`Action inputs: passed. ${rows.length} defaults in ITTEN.md match action.yml.`);
}

console.log(failed.length ? `Documentation lint: ${failed.length} failed (${failed.join(', ')}).` : 'Documentation lint: all passed.');
process.exit(failed.length ? 1 : 0);
