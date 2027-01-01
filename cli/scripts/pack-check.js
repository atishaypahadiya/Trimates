// Packs trimates as npm would publish it, checks what the tarball holds, then installs the
// tarball into a scratch prefix and runs the installed bin and each bundled inspector. Exits 1 on any problem.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INSPECTORS } from './bundle-inspectors-spec.js';

const cli = new URL('..', import.meta.url).pathname;
const { version } = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8'));
const npm = (args, cwd = cli) => execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const problems = [];
const ENTRIES = { kerckhoffs: 'bin/kerckhoffs.js', erlang: 'bin/erlang.js', itten: 'inspector/inspect.js' };

const scratch = mkdtempSync(join(tmpdir(), 'trimates-pack-'));
try {
  const [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', scratch]));
  const tarball = join(scratch, packed.filename);
  // What the archive itself holds, not what npm says it packed.
  const files = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .filter((f) => f && !f.endsWith('/'))
    .map((f) => f.replace(/^package\//, ''))
    .sort();
  const fromTarball = (f) => execFileSync('tar', ['-xzOf', tarball, `package/${f}`], { encoding: 'utf8' });

  const required = ['LICENSE', 'README.md', 'package.json', 'dist/cli.js', 'vmrun/host/launch.sh', 'vmrun/host/mac-wall.sh', 'vmrun/host/lima.yaml', 'vmrun/host/shared-machine.sh', 'vmrun/guest/guest.sh', 'vmrun/guest/control.mjs', 'vmrun/guest/named.mjs', 'vmrun/guest/carry.mjs', 'vmrun/guest/accounts.mjs', 'vmrun/guest/count.mjs', 'vmrun/guest/writes.mjs', 'vmrun/guest/plan.mjs', 'vmrun/guest/restart.mjs', 'vmrun/guest/files.mjs', 'vmrun/guest/forms.mjs', 'vmrun/guest/lasts.mjs', 'vmrun/guest/hashes.mjs', 'vmrun/guest/socket.mjs', 'vmrun/guest/mail.mjs', 'vmrun/guest/mongo.mjs', 'vmrun/guest/fonts.mjs', 'vmrun/guest/reasons.mjs', 'vmrun/guest/store.mjs', 'vmrun/guest/hide.mjs'];
  for (const [name, spec] of Object.entries(INSPECTORS)) {
    required.push(`inspectors/${name}/bundled.json`, `inspectors/${name}/${ENTRIES[name]}`);
    for (const dep of Object.keys(spec.pinned)) required.push(`inspectors/${name}/node_modules/${dep}/package.json`);
  }
  for (const f of required) if (!files.includes(f)) problems.push(`missing from the tarball: ${f}`);
  for (const [name, spec] of Object.entries(INSPECTORS)) {
    for (const [dep, want] of Object.entries(spec.pinned)) {
      const f = `inspectors/${name}/node_modules/${dep}/package.json`;
      if (!files.includes(f)) continue;
      const got = JSON.parse(fromTarball(f)).version;
      if (got !== want) problems.push(`${name} has ${dep} ${got} in the tarball, not ${want}`);
    }
  }

  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: cli, encoding: 'utf8' }).trim();
  const runtime = (f) => {
    const m = /^inspectors\/(\w+)\/(.+)$/.exec(f);
    if (!m || !INSPECTORS[m[1]]) return false;
    const [, name, rest] = m;
    if (rest === 'bundled.json') return true;
    if (rest.startsWith('node_modules/')) return Object.keys(INSPECTORS[name].pinned).length > 0;
    return INSPECTORS[name].files.some((p) => p !== 'package-lock.json' && (rest === p || rest.startsWith(`${p}/`)));
  };
  for (const f of files) {
    const allowed = ['LICENSE', 'README.md', 'package.json'].includes(f) || /^dist\/[\w/-]+\.js$/.test(f) || /^vmrun\/(host|guest)\/[\w-]+\.(sh|yaml|mjs)$/.test(f) || runtime(f);
    if (!allowed) problems.push(`not meant to be published: ${f}`);
    // An inspector's dependencies are as their authors publish them; Trimates' own files and the inspectors' code
    // carry no test files or folders, fixtures or history. A check named for tests, as live-key-in-tests is, is code.
    const own = f.replace(/^inspectors\/\w+\/node_modules\/.*$/, '');
    if (/(^|\/)(tests?|__tests__|fixtures|scripts\/(?!lib\/schema\.js$)|\.git)(\/|$)|[.-](test|spec)\.[cm]?js$|\.snap$/.test(own)) problems.push(`test code or history in the tarball: ${f}`);
  }
  const shebang = readFileSync(join(cli, 'dist/cli.js'), 'utf8').split('\n')[0];
  if (shebang !== '#!/usr/bin/env node') problems.push(`dist/cli.js starts with ${JSON.stringify(shebang)}, not the node shebang`);

  const prefix = join(scratch, 'prefix');
  npm(['install', '--global', '--prefix', prefix, '--no-audit', '--no-fund', tarball], scratch);
  const printed = execFileSync(join(prefix, 'bin', 'trimates'), ['--version'], { encoding: 'utf8' });
  if (printed !== `trimates ${version}\n`) problems.push(`the installed trimates --version printed ${JSON.stringify(printed)}`);

  // Each installed inspector, run as Trimates runs it, by node with no PATH to find anything else on: it loads,
  // Erlang with its TypeScript, and names the commit it was bundled from.
  const installed = join(prefix, 'lib', 'node_modules', 'trimates', 'inspectors');
  const versions = [];
  for (const name of Object.keys(INSPECTORS)) {
    let line;
    try {
      line = execFileSync(process.execPath, [join(installed, name, ENTRIES[name]), '--version'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: scratch } }).trim();
    } catch (e) {
      problems.push(`the installed ${name} --version failed: ${String(e.stderr ?? e.message).trim().split('\n')[0]}`);
      continue;
    }
    versions.push(line);
    const bundled = JSON.parse(readFileSync(join(installed, name, 'bundled.json'), 'utf8')).commit;
    if (!line.includes(bundled) || !line.includes('bundled from')) problems.push(`the installed ${name} --version does not name the commit it was bundled from: ${line}`);
    if (bundled !== head) problems.push(`${name} was bundled from ${bundled.slice(0, 7)}, and the checkout is at ${head.slice(0, 7)}`);
  }
  const playwright = realpathSync(createRequire(join(installed, 'itten', 'inspector', 'inspect.js')).resolve('playwright'));
  if (!playwright.startsWith(realpathSync(join(installed, 'itten', 'node_modules')))) problems.push(`the installed Itten resolves playwright from ${playwright}, not its own copy`);

  const dependencies = files.filter((f) => /^inspectors\/\w+\/node_modules\//.test(f));
  const byPackage = {};
  for (const f of dependencies) {
    const [, name, pkg] = /^inspectors\/(\w+)\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(f) ?? [];
    if (pkg) byPackage[`${name}: ${pkg}`] = (byPackage[`${name}: ${pkg}`] ?? 0) + 1;
  }
  console.log(`${packed.filename}: ${files.length} files, ${packed.size} bytes packed, ${packed.unpackedSize} unpacked`);
  for (const f of files) if (!dependencies.includes(f)) console.log(`  ${f}`);
  for (const [pkg, n] of Object.entries(byPackage)) console.log(`  inspectors/${pkg.replace(': ', '/node_modules/')}/: ${n} files`);
  console.log(`installed bin: ${printed.trim()}`);
  for (const v of versions) console.log(`installed inspector: ${v}`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

for (const p of problems) console.error(`pack check: ${p}`);
console.log(problems.length ? `pack check: ${problems.length} problem(s)` : 'pack check: passed');
process.exit(problems.length ? 1 : 0);
