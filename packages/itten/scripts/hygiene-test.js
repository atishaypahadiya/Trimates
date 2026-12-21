// The hygiene check's subject test, held to made-up names split up several ways. Exits 1 on any miss.
// Usage: node scripts/hygiene-test.js

import { ere, unsplit, namesSubject } from './lib/private-terms.js';
import { readArgs } from '../inspector/usage.js';

readArgs(process.argv.slice(2), { name: 'hygiene-test.js', usage: 'node scripts/hygiene-test.js', flags: {} });

// As lines of the shared list: "subject " and an extended regular expression.
const list = ['subject zelq[o]rbin', 'subject [v]antrimox'];
const names = namesSubject(list.map((l) => ere(l.replace(/^subject /, ''))), []);

const caught = [
  'zelqorbin',
  'Zelqorbin wrote this',
  'zelq[o]rbin',
  'see zel[q]orbin here',
  '[Zz][Ee][Ll][Qq][Oo][Rr][Bb][Ii][Nn]',
  '\\bZELQ(?:O)RBIN\\b',
  'zel(q)orbin',
  'ze(l|x)qorbin',
  '(zelq|ab)orbin',
  'zelqo?rbin',
  'zel\\qorbin',
  'zelq|orbin',
  'zelqor{1}bin',
  'zelq+orbin',
  '^zelqorbin$',
  "'\\b[Zz][Ee]lqorbin(?:\\.local)?\\.md\\b'",
  'van[t]rim(o)x',
  '[Vv][Aa]ntrimox\\.md',
];
const passed = [
  'A plain line with [a link](https://example.com) in it.',
  'zelq orbin',
  '(zel) and (qorbin)',
  'vantri-mox',
  "const re = /^(?:[a-z]+)\\d{2,3}$/;",
  '[[:space:][:punct:]]*(made|built) (with|by)',
];

const misses = caught.filter((t) => !names(t)).map((t) => `missed: ${t}`);
const falseHits = passed.filter((t) => names(t)).map((t) => `false hit: ${t}`);

// A repository that allows the subject allows it however it is spelled.
const allowing = namesSubject([ere('zelq[o]rbin')], [new RegExp(ere('zelqorbin tools').source, 'giu')]);
const allow = ['zelqorbin tools', 'zelq[o]rbin tools'].filter((t) => allowing(t)).map((t) => `allowed text failed: ${t}`);
if (!allowing('zelq[o]rbin alone')) allow.push('a split name outside the allowed span passed');

const same = unsplit('nothing to read back').length ? ['unsplit returned a reading of text with no metacharacters'] : [];

const failures = [...misses, ...falseHits, ...allow, ...same];
for (const f of failures) console.error(f);
console.log(failures.length
  ? `hygiene test: ${failures.length} failure(s).`
  : `hygiene test: passed. ${caught.length} split spellings caught, ${passed.length} lines passed, the allow list holds.`);
process.exit(failures.length ? 1 : 0);
