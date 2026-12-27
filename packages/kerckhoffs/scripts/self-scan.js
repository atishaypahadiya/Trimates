// Kerckhoffs on its own repository, through the CLI: the report must be
// complete with no problem, and one known place to check by hand. kerckhoffs.config.json excludes fixtures/ (the
// planted defects) and dist/ (copies of them and generated reports), and the
// report must say so. Its history must be read too, in Kerckhoffs's own
// checkout; at packages/kerckhoffs in the Trimates monorepo there is no .git
// at the scan root, so none is, and a SKIP line says so: the scan reads only
// <dir>/.git, and the monorepo's history holds other projects' planted
// defects under paths the config's excludes do not name.
//
// Usage: node scripts/self-scan.js            exit 0 when the repository is clean

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const at = join(ROOT, 'dist', 'self', 'report.json');
const r = spawnSync(process.execPath, [join(ROOT, 'bin', 'kerckhoffs.js'), ROOT, '--out', at], { cwd: ROOT, encoding: 'utf8' });
let rep = null;
try { rep = JSON.parse(readFileSync(at, 'utf8')); } catch { /* reported below */ }
const scope = rep?.kerckhoffs?.scope;
// lib/keys.js reads the role in a token it found, to say which kind of key it
// is. That no claim of it is trusted takes a person to see, so it stays in the
// report to check by hand. Nothing else may be there.
const known = rep?.findings.length === 1 && rep.findings[0].check === 'jwt-unverified' && !!rep.findings[0].kerckhoffs.byHand
  && rep.findings[0].where.locations.every((l) => /^(?:skills\/kerckhoffs\/)?lib\/keys\.js$/.test(l.file));
const good = r.status === 0 && rep?.status === 'complete' && known
  && scope?.config === 'kerckhoffs.config.json' && ['fixtures', 'dist'].every((p) => scope.exclude.includes(p));
console.log(`${good ? 'PASS' : 'FAIL'}  self-scan: complete, no problem, the one place known to be looked at by hand, fixtures/ and dist/ excluded  (exit ${r.status}; ${r.stdout.trim().split('\n').at(-1) ?? ''})`);
const history = rep?.kerckhoffs?.checks?.['secret-in-history'];
const top = spawnSync('git', ['-C', ROOT, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
const own = realpathSync(ROOT);
const checkout = top.status === 0 ? realpathSync(top.stdout.trim()) : null;
const why = history?.notes?.join('; ') || 'no reason given';
let historyRead = true;
if (!(history?.commits > 0)) {
  if (checkout === own) {
    historyRead = false;
    console.log(`FAIL  self-scan: history read in this checkout  (${history?.commits ?? 'no'} commits; ${why})`);
  } else {
    console.log(`SKIP  self-scan: history not scanned for secrets: ${checkout ? `Kerckhoffs is at ${relative(checkout, own)} inside a larger repository` : 'not a git checkout'}  (${why})`);
  }
}
if (!good) for (const f of rep?.findings ?? []) console.log(`      ${f.check} ${f.where.locations?.[0]?.file}:${f.where.locations?.[0]?.line ?? ''}`);
process.exit(good && historyRead ? 0 : 1);
