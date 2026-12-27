// The known fix of a wall, on a copy of the app, and what it did.

import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scan } from '../erlang.js';
import { apply } from '../fix.js';
import { readSchema } from '../schema.js';
import { migrationFor } from './migration.js';
import { FEW } from './plan.js';
import { rehearse } from './run.js';

// What each check's fix gives back. One for something else may stand on the
// same line, and would leave the wall where it is.
const ABOUT = {
  'event loop': ['blocking-work', 'oversized-payload', 'unbounded-query'],
  pool: ['pool-exhaustion', 'n-plus-one', 'per-row-writes'],
  database: ['missing-index', 'unbounded-query', 'n-plus-one', 'per-row-writes', 'no-cache', 'rls-cost'],
  memory: ['memory-growth', 'unbounded-query', 'oversized-payload'],
};

// The index the database's own plan lacks. The need was measured and not read
// from the code, and is said to be.
function measuredIndex(root, plan) {
  const lacking = (plan?.read ?? []).filter((r) => r.index && r.rows >= FEW);
  if (lacking.length !== 1) return null;
  const [{ table, rows, index }] = lacking;
  const gaps = [];
  const edit = migrationFor(readSchema(root, gaps).sqlFiles, index);
  return { check: 'missing-index', measured: { table, rows, sql: index.sql, file: edit?.create ?? null }, fix: { kind: 'auto', edits: edit ? [edit] : [], seed: index.sql } };
}

// The finding whose own fix can be applied as it stands and that is about the
// line the load named. A fix that takes judgement is a person's to make.
export function knownFix(root, wall, plan = null) {
  if (!wall?.line) return { fix: null, why: 'no line was named, so there is nothing to fix' };
  const at = [wall.line, wall.through].filter(Boolean);
  const there = scan(root).findings.filter((f) => ABOUT[wall.resource]?.includes(f.check) && f.where.locations.some((l) => at.includes(`${l.file}:${l.line}`)));
  const auto = there.filter((f) => f.erlang.fix.kind === 'auto');
  if (auto.length > 1) return { fix: null, why: `${auto.length} fixes are about this line (${auto.map((f) => f.check).join(', ')}), and which one is it was not told` };
  if (auto.length) return { fix: auto[0].erlang.fix, check: auto[0].check };
  const measured = wall.resource === 'database' ? measuredIndex(root, plan) : null;
  if (measured?.fix) return measured;
  const guided = there.find((f) => f.erlang.fix.kind === 'guided');
  return { fix: null, why: guided ? `the fix takes judgement: ${guided.erlang.fix.note}` : 'Erlang has no fix of its own for this line' };
}

// A copy of the app with the fix in it; the installed packages are shared.
export function fixedCopy(root, fix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'erlang-fixed-')));
  cpSync(root, dir, { recursive: true, filter: (p) => p !== join(root, 'node_modules') });
  // Node looks in every folder above the app, and the copy has others above it.
  let at = root;
  while (!existsSync(join(at, 'node_modules')) && dirname(at) !== at) at = dirname(at);
  if (existsSync(join(at, 'node_modules'))) symlinkSync(realpathSync(join(at, 'node_modules')), join(dir, 'node_modules'));
  apply(dir, [fix]);
  // A new migration has to reach the database the rehearsal makes.
  const { seed } = JSON.parse(readFileSync(join(dir, 'rehearse.json'), 'utf8'));
  for (const sql of fix.seed ? [fix.seed] : fix.edits.filter((e) => e.create?.endsWith('.sql')).map((e) => e.content)) if (seed) appendFileSync(join(dir, seed), `\n${sql}\n`);
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

// Each climb knows its wall only to within a step: from the rate that held to
// the one that bent. Where the two ranges touch, the runs do not tell the
// fix from chance.
export function compare(before, after) {
  const [a, b] = [before, after].map((r) => ({ holds: r.overTime ? 0 : r.holds, bendsAt: r.overTime ? r.holds : r.bendsAt ?? Infinity }));
  const verdict = b.holds >= a.bendsAt ? 'better' : a.holds >= b.bendsAt ? 'worse' : 'no difference measured';
  return { before: before.holds, after: after.holds, capped: after.bendsAt === null, verdict, times: verdict === 'better' && before.holds ? Number((after.holds / before.holds).toFixed(1)) : null, next: after.wall };
}

// Whether the table is still read from end to end with the index there.
const usedIn = (plan, { table }) => (plan?.read ? !plan.read.some((r) => r.table === table) : null);

// fixed: a folder with the app as somebody fixed it, where there is one.
export async function improve(root, before, { fixed = null, ...limits } = {}) {
  if (!before.wall) return { applied: null, why: 'nothing ran out' };
  const known = fixed ? null : knownFix(root, before.wall, before.plan);
  if (known && !known.fix) return { applied: null, why: known.why };
  let copy = null;
  try {
    copy = fixed ? null : fixedCopy(root, known.fix);
    const after = await rehearse(fixed ?? copy.dir, limits);
    const measured = known?.measured ? { ...known.measured, used: usedIn(after.plan, known.measured) } : null;
    return { applied: fixed ? 'the folder given' : known.check, ...compare(before, after), measured, run: after };
  } catch (e) {
    // The wall was found without it, and stands.
    return { applied: null, tried: fixed ? 'the folder given' : known.check, why: `the run with the fix stopped: ${e.message}` };
  } finally { copy?.remove(); }
}
