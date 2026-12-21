// When the self-test workflow runs (docs/CONTRACT.md, "Continuous
// integration"). The shared rule is "at least every non-Markdown change" to
// the specialist. In the monorepo that is every branch push and every pull
// request that touches packages/itten (or the workflow itself), and every
// itten-v* tag: a bare v* tag is Trimates' own. No filter may narrow that
// further: no branch, paths-ignore or tags-ignore filter, and no other tag.
// Usage: node scripts/ci-test.js
// Exports run() for scripts/check.js; it returns the failures.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readArgs } from '../inspector/usage.js';
import { workflow } from './lib/workflows.js';


// The `on:` block of a workflow: its lines up to the next top-level key.
export function triggers(text) {
  const lines = text.split('\n');
  const from = lines.findIndex((l) => /^on:\s*$/.test(l));
  if (from < 0) return null;
  const to = lines.findIndex((l, i) => i > from && /^\S/.test(l));
  return lines.slice(from + 1, to < 0 ? undefined : to).filter((l) => l.trim() && !l.trim().startsWith('#'));
}

const PACKAGE = 'packages/itten/**';

export function problems(text) {
  const t = triggers(text);
  if (!t) return ['no "on:" block'];
  const out = [];
  const body = (key) => { const i = t.findIndex((l) => new RegExp(`^  ${key}:`).test(l)); if (i < 0) return null; const rest = t.slice(i + 1); const end = rest.findIndex((l) => /^  \S/.test(l)); return rest.slice(0, end < 0 ? undefined : end); };
  const filter = (b, f) => b.find((l) => new RegExp(`^\\s+${f}:`).test(l));
  for (const key of ['push', 'pull_request']) {
    const b = body(key);
    if (b === null) { out.push(`does not run on ${key}`); continue; }
    if (!filter(b, 'paths')?.includes(`'${PACKAGE}'`)) out.push(`${key} is not filtered to ${PACKAGE}`);
    for (const f of ['paths-ignore', 'branches-ignore', 'tags-ignore']) if (filter(b, f)) out.push(`${key} is filtered by ${f}, so a change to Itten may never be checked`);
  }
  const push = body('push');
  if (push) {
    if (!/^\s+branches:\s*\['\*\*'\]\s*$/.test(filter(push, 'branches') ?? '')) out.push("push does not run on every branch (branches: ['**'])");
    if (!/^\s+tags:\s*\['itten-v\*'\]\s*$/.test(filter(push, 'tags') ?? '')) out.push("push does not run on itten-v* tags alone (tags: ['itten-v*'])");
  }
  const pr = body('pull_request');
  if (pr && filter(pr, 'branches')) out.push('pull_request is filtered by branches, so a change to Itten may never be checked');
  return out;
}

export function run() {
  const fails = problems(readFileSync(workflow('self-test'), 'utf8')).map((p) => `itten-self-test.yml ${p}`);
  // The controls: each way the rule can break must be caught.
  const paths = `    paths: ['${PACKAGE}']\n`;
  const on = (push, pr) => `on:\n  push:\n${push}${pr === null ? '' : `  pull_request:\n${pr}`}\njobs:\n`;
  const ok = on(`    branches: ['**']\n    tags: ['itten-v*']\n${paths}`, paths);
  if (problems(ok).length) fails.push(`ci-test: the rule's own shape is reported: ${problems(ok).join('; ')}`);
  const caught = (label, text, re) => { if (!problems(text).some((p) => re.test(p))) fails.push(`ci-test: ${label} is not caught`); };
  caught('an unfiltered push', on('', paths), /push is not filtered/);
  caught('an unfiltered pull request', on(`    branches: ['**']\n    tags: ['itten-v*']\n${paths}`, ''), /pull_request is not filtered/);
  caught('paths-ignore on push', on(`    branches: ['**']\n    tags: ['itten-v*']\n${paths}    paths-ignore: ['**/*.md']\n`, paths), /paths-ignore/);
  caught('a branch filter on push', on(`    branches: [main]\n    tags: ['itten-v*']\n${paths}`, paths), /every branch/);
  caught("Trimates' bare v* tags", on(`    branches: ['**']\n    tags: ['v*']\n${paths}`, paths), /itten-v\* tags/);
  caught('no tag at all', on(`    branches: ['**']\n${paths}`, paths), /itten-v\* tags/);
  caught('a workflow without pull_request', on(`    branches: ['**']\n    tags: ['itten-v*']\n${paths}`, null), /pull_request/);
  return fails;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  readArgs(process.argv.slice(2), { name: 'ci-test.js', usage: 'node scripts/ci-test.js' });
  const fails = run();
  for (const f of fails) console.log(`FAIL  ${f}`);
  console.log(fails.length ? `${fails.length} failure(s).` : 'The self-test runs on every branch push and pull request that changes Itten, and on every itten-v* tag.');
  process.exit(fails.length ? 1 : 0);
}
