// Rehearses one of Erlang's own test apps (research/rehearse.md).
//
// Usage: node scripts/rehearse.js <app folder> [--out file] [--fix] [--fixed folder]
//   --fix     apply Erlang's own fix for the line on a copy and run again
//   --fixed   run the same app as fixed in this folder and compare
// Exit 0 when it ran.
import { realpathSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { improve } from '../lib/rehearse/improve.js';
import { rehearse } from '../lib/rehearse/run.js';

let args;
try { args = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, fix: { type: 'boolean' }, fixed: { type: 'string' } } }); } catch (e) { args = { error: e.message }; }
if (args.error || args.positionals.length !== 1) { console.error(`${args.error ? `${args.error}\n` : ''}usage: node scripts/rehearse.js <app folder> [--out file] [--fix] [--fixed folder]`); process.exit(64); }
const { values: o, positionals: [dir] } = args;
const onStep = (rate, s) => console.log(`  ${rate} a second: ${s.frozen ? 'the run itself was stopped for a while, so again' : s.died ? 'it died' : `p95 ${Math.round(s.p95Ms)} ms, ${s.errors} errors, ${s.unsent} not sent`}`);
const what = (w) => `${w.resource ? `What ran out first: ${w.resource}, at ${w.line ?? `a line not told (${w.why})`}` : 'What ran out could not be told'}: ${w.because}.`;
const many = (n) => n.toLocaleString('en');
// How many rows there were belongs to every answer: a query that is fast on a
// small seed says nothing of the table it will meet.
const readOf = (p) => { if (!p) return ''; if (!p.read) return `How the database reads the query at ${p.at} was not told: ${p.why}.`; if (!p.read.length) return `The database reads no table from end to end for the query at ${p.at}.`; return `For the query at ${p.at} the database reads ${p.read.map((t) => `${t.table} (${many(t.rows)} rows here)`).join(' and ')} from end to end.${p.read.some((t) => t.index) ? ` With many more rows than that it gets slower: ${p.read.filter((t) => t.index).map((t) => t.index.sql).join(' ')}` : ''}`; };
const root = realpathSync(dir);
const r = await rehearse(root, { onStep });
const held = r.lasts ? `It lasts about ${r.lasts.toLocaleString('en')} requests and then dies, however fast they come.` : `It holds ${r.holds} a second${r.overTime ? `, for ${r.heldFor} s` : ''}.`;
const near = r.fullest ? ` The fullest thing then was ${r.fullest.resource === 'pool' ? 'the pool' : r.fullest.resource === 'memory' ? 'memory' : 'the main thread'}, ${Math.round(100 * r.fullest.share)}% in use${r.fullest.line ? `, most of it at ${r.fullest.line}` : ''}.` : '';
console.log(r.wall ? `${held} ${what(r.wall)}` : `No wall up to ${r.holds} a second. ${r.sender ? `At ${r.sender} the sender itself could not keep up` : 'That is the most this rehearsal sends'}.${near}`);
if (r.holdUnsure) console.log('Whether it holds that for longer could not be told: this machine kept breaking the run off.');
if (r.plan) console.log(readOf(r.plan));
if (r.ranBeside.length) console.log(`It also ran ${r.ranBeside.join(', ')}: the fence let nothing of theirs out, and what they tried was not seen.`);
let better = null;
const save = () => { if (o.out) writeFileSync(o.out, `${JSON.stringify({ ...r, fix: better }, null, 1)}\n`); };
save();
if (r.wall && (o.fix || o.fixed)) {
  better = await improve(root, r, { fixed: o.fixed ? realpathSync(o.fixed) : null, onStep });
  console.log(better.applied ? `With the fix (${better.applied}): ${better.verdict}, ${better.before} a second before and ${better.capped ? 'at least ' : ''}${better.after} after.${better.next ? ` Next: ${what(better.next)}` : ''}` : `Not fixed: ${better.why}.`);
  const m = better.measured;
  if (m) console.log(`This index was measured to be missing on ${m.table} (${many(m.rows)} rows here), and not found in the code: ${m.sql} ${m.file ? `It would go in ${m.file}.` : 'No numbered migrations were found to put it with.'}${m.used === false ? ' The database does not use it: it still reads the table from end to end.' : ''}`);
}
save();
console.log(`${r.machine.quiet ? 'Quiet' : 'Busy'} machine, load ${r.machine.load} of ${r.machine.cpus}: ${r.machine.note}.`);
