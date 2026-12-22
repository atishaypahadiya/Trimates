// Bundles Kerckhoffs, Erlang and Itten from packages/ into inspectors/, which npm packs beside dist/. Each is
// exported with git archive from the commit checked out, so bundled.json names exactly the commit its files
// came from and nothing untracked or uncommitted gets in, then given its own dependencies from its own
// lockfile: Erlang's TypeScript, Itten's Playwright. Run by npm pack and npm publish (prepack), whose --json
// output is stdout: everything here goes to stderr.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { INSPECTORS } from './bundle-inspectors-spec.js';

const cli = new URL('..', import.meta.url).pathname;
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: cli, encoding: 'utf8' }).trim();
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const repo = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8')).repository.url.replace(/^git\+/, '').replace(/\.git$/, '');

const fail = (message) => {
  console.error(`bundle: ${message}`);
  process.exit(1);
};

const staging = join(cli, `.inspectors-${process.pid}`);
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging);
try {
  for (const [name, spec] of Object.entries(INSPECTORS)) {
    const from = `packages/${name}`;
    const paths = spec.files.map((f) => `${from}/${f}`);
    const changed = execFileSync('git', ['status', '--porcelain', '--', ...paths], { cwd: root, encoding: 'utf8' }).trim();
    if (changed) console.warn(`bundle: ${name} is bundled from ${commit.slice(0, 7)}; the uncommitted changes under ${from} are left out`);
    const archive = spawnSync('git', ['archive', '--format=tar', commit, '--', ...paths], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
    if (archive.status !== 0) fail(`git archive of ${from} failed: ${archive.stderr}`);
    const out = join(staging, '.archive');
    mkdirSync(out, { recursive: true });
    const untar = spawnSync('tar', ['-x', '-C', out], { input: archive.stdout });
    if (untar.status !== 0) fail(`unpacking ${from} failed: ${untar.stderr}`);
    const dir = join(staging, name);
    renameSync(join(out, from), dir);
    rmSync(out, { recursive: true, force: true });
    for (const f of spec.files) if (!existsSync(join(dir, f))) fail(`${from}/${f} is not in commit ${commit.slice(0, 7)}`);

    if (spec.install) {
      const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8'));
      for (const [dep, version] of Object.entries(spec.pinned)) {
        const locked = lock.packages?.[`node_modules/${dep}`]?.version;
        if (locked !== version) fail(`${name}'s lockfile has ${dep} ${locked}, and Trimates bundles ${version}`);
      }
      const r = spawnSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...spec.install], { cwd: dir, encoding: 'utf8' });
      if (r.status !== 0) fail(`npm ci for ${name} failed:\n${r.stderr}`);
      for (const [dep, version] of Object.entries(spec.pinned)) {
        const installed = JSON.parse(readFileSync(join(dir, 'node_modules', dep, 'package.json'), 'utf8')).version;
        if (installed !== version) fail(`npm installed ${dep} ${installed} for ${name}, not ${version}`);
      }
      rmSync(join(dir, 'package-lock.json'));
      rmSync(join(dir, 'node_modules', '.package-lock.json'), { force: true });
    }
    writeFileSync(join(dir, 'bundled.json'), `${JSON.stringify({ repo, path: from, commit }, null, 2)}\n`);
    console.error(`bundle: ${name} from ${from} at ${commit.slice(0, 7)}${Object.keys(spec.pinned).length ? `, with ${Object.entries(spec.pinned).map(([d, v]) => `${d} ${v}`).join(', ')}` : ''}`);
  }
  // TypeScript's own scanner, from the copy just installed for Erlang, reads imports as the language does: a
  // pattern would take a string an inspector looks for in someone's code for an import of its own.
  const ts = createRequire(join(staging, 'erlang', 'package.json'))('typescript');
  for (const name of Object.keys(INSPECTORS)) {
    const unresolved = unresolvedImports(join(staging, name), ts);
    if (unresolved.length) fail(`${name} imports what its bundled copy does not have:\n${unresolved.map((u) => `  ${u}`).join('\n')}`);
  }
  rmSync(join(cli, 'inspectors'), { recursive: true, force: true });
  renameSync(staging, join(cli, 'inspectors'));
} finally {
  rmSync(staging, { recursive: true, force: true });
}

// Every import and require in the copy's own code that names a file: each must be there, inside the copy, and
// each package must resolve from the copy's own node_modules. Built-in modules are always there.
function unresolvedImports(dir, ts) {
  const out = [];
  const builtins = new Set(builtinModules);
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(m?js|cjs)$/.test(e.name)) check(p);
    }
  };
  const check = (file) => {
    const specs = ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles.map((f) => f.fileName);
    for (const s of specs) {
      const where = `${relative(dir, file)}: ${s}`;
      if (s.startsWith('node:') || builtins.has(s) || builtins.has(s.split('/')[0])) continue;
      if (s.startsWith('.') || s.startsWith('/')) {
        const target = resolve(dirname(file), s);
        if (!target.startsWith(dir + sep)) out.push(`${where} (outside the copy)`);
        else if (!existsSync(target) || !statSync(target).isFile()) out.push(`${where} (not there)`);
        continue;
      }
      try {
        const found = createRequire(file).resolve(s);
        if (!found.startsWith(join(dir, 'node_modules') + sep)) out.push(`${where} (resolves outside the copy, to ${found})`);
      } catch {
        out.push(`${where} (no such package in its node_modules)`);
      }
    }
  };
  walk(dir);
  return out;
}
