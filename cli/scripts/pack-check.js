// Packs trimates as npm would publish it, checks what the tarball holds, then installs the
// tarball into a scratch prefix and runs the installed bin. Exits 1 on any problem.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cli = new URL('..', import.meta.url).pathname;
const { version } = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8'));
const npm = (args, cwd = cli) => execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const problems = [];

const scratch = mkdtempSync(join(tmpdir(), 'trimates-pack-'));
try {
  const [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', scratch]));
  const files = packed.files.map((f) => f.path).sort();

  const required = ['LICENSE', 'README.md', 'package.json', 'dist/cli.js', 'vmrun/host/launch.sh', 'vmrun/host/lima.yaml', 'vmrun/host/shared-machine.sh', 'vmrun/guest/guest.sh'];
  for (const f of required) if (!files.includes(f)) problems.push(`missing from the tarball: ${f}`);
  for (const f of files) {
    const allowed = ['LICENSE', 'README.md', 'package.json'].includes(f) || /^dist\/[\w/-]+\.js$/.test(f) || /^vmrun\/(host|guest)\/[\w-]+\.(sh|yaml)$/.test(f);
    if (!allowed) problems.push(`not meant to be published: ${f}`);
    if (/test|snap/.test(f)) problems.push(`test code in the tarball: ${f}`);
  }
  const shebang = readFileSync(join(cli, 'dist/cli.js'), 'utf8').split('\n')[0];
  if (shebang !== '#!/usr/bin/env node') problems.push(`dist/cli.js starts with ${JSON.stringify(shebang)}, not the node shebang`);

  const prefix = join(scratch, 'prefix');
  npm(['install', '--global', '--prefix', prefix, '--no-audit', '--no-fund', join(scratch, packed.filename)], scratch);
  const printed = execFileSync(join(prefix, 'bin', 'trimates'), ['--version'], { encoding: 'utf8' });
  if (printed !== `trimates ${version}\n`) problems.push(`the installed trimates --version printed ${JSON.stringify(printed)}`);

  console.log(`${packed.filename}: ${files.length} files, ${packed.size} bytes packed`);
  for (const f of files) console.log(`  ${f}`);
  console.log(`installed bin: ${printed.trim()}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

for (const p of problems) console.error(`pack check: ${p}`);
console.log(problems.length ? `pack check: ${problems.length} problem(s)` : 'pack check: passed');
process.exit(problems.length ? 1 : 0);
