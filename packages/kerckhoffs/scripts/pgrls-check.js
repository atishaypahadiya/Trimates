// A cross-check of the migration reader against pgrls, an independent RLS
// analyser (MIT, Python), in its offline mode, which parses SQL without a
// database (pgrls lint --sql-file, "sound but partial"). Development only:
// it runs in npm test when pgrls is installed and is skipped, with a note,
// when it is not. Kerckhoffs never runs pgrls for a user.
//
// Compared, for every fixture twin with Supabase migrations: the public
// tables with row-level security off at the end of the migrations. pgrls
// reports them as SEC001 (no policies) or SEC032 (dormant policies), in the
// JSON shape its README calls the stable CI contract: { violations: [{
// rule_id, location }] }, location being schema.table. Kerckhoffs's set is
// read straight from lib/migrations.js, before any question of grants or
// exposure, which pgrls's offline mode does not model.
//
// Usage: node scripts/pgrls-check.js      exit 0 when it agrees or is skipped

import { readdirSync, existsSync, cpSync, rmSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { projects } from '../lib/supabase.js';
import { read, qualified } from '../lib/migrations.js';
import { realNames } from '../fixtures/make.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const probe = spawnSync('pgrls', ['--version'], { encoding: 'utf8' });
if (probe.error || probe.status !== 0) {
  console.log('SKIP  pgrls is not installed; the cross-check against it did not run (pip install pgrls to run it)');
  process.exit(0);
}

let failed = 0;
// Each twin is copied to dist/pgrls/ and given its real names (supabase/).
const OUT = join(ROOT, 'dist', 'pgrls');
rmSync(OUT, { recursive: true, force: true });
const twins = readdirSync(join(ROOT, 'fixtures'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .flatMap((e) => ['vulnerable', 'clean'].map((t) => [join(ROOT, 'fixtures', e.name, t), join(OUT, e.name, t)]))
  .filter(([from]) => existsSync(from))
  .map(([from, to]) => { cpSync(from, to, { recursive: true }); realNames(to); return to; });
let compared = 0;
for (const twin of twins) {
  for (const p of projects(twin)) {
    if (!p.migrations.length) continue;
    const ours = new Set([...read(twin, p).tables.values()].filter((t) => t.schema === 'public' && !t.rls.on).map(qualified));
    const args = ['lint', '--rule', 'SEC001', '--rule', 'SEC032', '--format', 'json', ...p.migrations.flatMap((m) => ['--sql-file', join(twin, m)])];
    const r = spawnSync('pgrls', args, { encoding: 'utf8' });
    let theirs;
    try {
      theirs = new Set(JSON.parse(r.stdout).violations.filter((v) => ['SEC001', 'SEC032'].includes(v.rule_id)).map((v) => v.location.replaceAll('"', '')).filter((l) => l.startsWith('public.')));
    } catch (e) {
      failed++;
      console.log(`FAIL  ${relative(ROOT, twin)}/${p.dir}: pgrls output could not be read (${e.message}); stderr: ${r.stderr.slice(0, 200)}`);
      continue;
    }
    const onlyOurs = [...ours].filter((x) => !theirs.has(x));
    const onlyTheirs = [...theirs].filter((x) => !ours.has(x));
    const same = !onlyOurs.length && !onlyTheirs.length;
    if (!same) failed++;
    compared++;
    console.log(`${same ? 'PASS' : 'FAIL'}  ${relative(ROOT, twin)}/${p.dir}: RLS-off public tables agree with pgrls${same ? ` (${ours.size})` : `: only Kerckhoffs ${onlyOurs.join(', ') || '-'}; only pgrls ${onlyTheirs.join(', ') || '-'}`}`);
  }
}
console.log(failed ? `\n${failed} disagreement(s) with pgrls` : `\nagrees with pgrls on ${compared} migration set(s)`);
process.exit(failed ? 1 : 0);
