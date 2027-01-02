// Dependencies (DEP-02 offline half, DEP-03, DEP-04), read from files; no
// registry is ever contacted (docs/decisions.md D3: the offline sign is the
// whole of missing-package). Three
// checks, per project (each package.json outside build output):
//   missing-package   DEP-02  a dependency the manifest declares that the
//                             committed lockfile never resolved: what a name
//                             that does not exist looks like after a failed
//                             install, or a name added by hand and never
//                             installed. Anyone can register a name that
//                             does not exist. A warning: a registry lookup
//                             would confirm it, and is never made. Every
//                             lockfile that covers the manifest is asked:
//                             a leftover beside the one in use says nothing.
//   lockfile-missing  DEP-03  an application with dependencies and no
//                             lockfile (package-lock.json, npm-shrinkwrap.
//                             json, yarn.lock, pnpm-lock.yaml, bun.lock,
//                             bun.lockb) in its directory or a workspace
//                             root above it, or one that .gitignore keeps
//                             out of git
//   sri-missing       DEP-04  a script or stylesheet loaded from a package
//                             CDN (jsDelivr, unpkg, cdnjs, code.jquery.com,
//                             the Bootstrap CDNs, esm.sh, Skypack,
//                             ajax.googleapis.com) with no integrity
//                             attribute. Info: DEP-04 is a MAY. Hosts that
//                             serve versionless, changing files (Stripe.js,
//                             Google Fonts, tag managers) cannot be pinned
//                             and are not judged.
// An application is a package that is private, or publishes nothing (no
// main, module, exports, bin, files or publishConfig). Dependencies counted: dependencies,
// devDependencies and optionalDependencies, except workspace:, file:,
// link:, portal:, git and URL specs, and npm: aliases.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk, within } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { ignoredBy, tracked } from '../lib/git.js';
import { perFile, decode } from '../lib/isolate.js';
import { keepReason } from '../lib/reasons.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { aside, proved } from '../lib/quiet.js';

export const CHECKS = ['missing-package', 'lockfile-missing', 'sri-missing'];
const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'aube-lock.yaml', 'vlt-lock.json'];
const UNREAD = new Set(['bun.lockb', 'vlt-lock.json']);
const LOCAL_SPEC = /^(?:workspace:|file:|link:|portal:|npm:|git\+|git:|github:|gitlab:|bitbucket:|https?:|\.{0,2}\/)|^[\w.-]+\/[\w.-]+(?:#.*)?$/;
const CDN = /^(?:https?:)?\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|code\.jquery\.com|stackpath\.bootstrapcdn\.com|maxcdn\.bootstrapcdn\.com|cdn\.skypack\.dev|esm\.sh|ajax\.googleapis\.com|cdn\.datatables\.net)\//i;
const TRIAL = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|(?:__)?fixtures?(?:__)?|(?:__)?mocks?(?:__)?|examples?|samples?|benchmarks?)(?:\/|$)/i;
const SCAFFOLD = /(?:^|\/)(?:templates?|scaffolds?)(?:\/|$)/i;
const isApp = (pkg) => pkg.private === true || !['main', 'module', 'exports', 'bin', 'files'].some((k) => k in pkg);
const outside = (f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p));

// What a lockfile resolved: has(name), and scope(s), whether it has any
// package of that scope.
function resolvedBy(file, text) {
  const base = posix.basename(file);
  const listed = (names) => ({ has: (name) => names.has(name), scope: (s) => [...names].some((n) => n.startsWith(`${s}/`)) });
  if (base === 'package-lock.json' || base === 'npm-shrinkwrap.json') {
    const lock = JSON.parse(text);
    const names = new Set();
    for (const key of Object.keys(lock.packages ?? {})) {
      const i = key.lastIndexOf('node_modules/');
      if (i >= 0) names.add(key.slice(i + 'node_modules/'.length));
    }
    const visit = (deps) => { for (const [n, v] of Object.entries(deps ?? {})) { names.add(n); visit(v?.dependencies); } };
    visit(lock.dependencies);
    return listed(names);
  }
  if (base === 'yarn.lock') {
    const names = new Set();
    for (const line of text.split('\n')) {
      if (!line || /^\s|^#/.test(line) || !line.trimEnd().endsWith(':')) continue;
      for (let spec of line.trimEnd().slice(0, -1).split(/,\s*/)) {
        spec = spec.replace(/^"|"$/g, '');
        const at = spec.indexOf('@', 1);
        if (at > 0) names.add(spec.slice(0, at));
      }
    }
    return listed(names);
  }
  // pnpm-lock.yaml, aube-lock.yaml, bun.lock: the name as a key or a path segment.
  const quoted = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    has: (name) => new RegExp(`(?:^|[\\s'"/{,])${quoted(name)}(?:@|['"]?:|/\\d)`, 'm').test(text),
    scope: (s) => new RegExp(`(?:^|[\\s'"/{,])${quoted(s)}/[^\\s'"@/]+[@/]\\d`, 'm').test(text),
  };
}

// Whether a lockfile says itself that it installs the package in directory
// rel, as it does for a workspace and for a dependency on file:rel.
function installs(file, text, rel) {
  const base = posix.basename(file);
  if (base === 'package-lock.json' || base === 'npm-shrinkwrap.json') return Object.hasOwn(JSON.parse(text).packages ?? {}, rel);
  const dir = rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:file|link|portal|workspace):(?:\\./)?${dir}(?![\\w./-])`).test(text)
    || /^(?:pnpm|aube)-lock\.yaml$/.test(base) && new RegExp(`^ {2}['"]?${dir}['"]?:\\s*$`, 'm').test(text);
}

// Whether the package at dir is a workspace of the root at top: a glob in
// its package.json workspaces (array, or { packages }), or pnpm-workspace.yaml.
function memberOf(root, top, dir) {
  const rel = top ? dir.slice(top.length + 1) : dir;
  const globs = [];
  const safe = (name) => { const p = join(root, top, name); if (!within(root, p)) throw new Error('not a regular file inside the root'); return readFileSync(p); };
  try {
    const w = JSON.parse(decode(safe('package.json'))).workspaces;
    globs.push(...(Array.isArray(w) ? w : Array.isArray(w?.packages) ? w.packages : []));
  } catch { /* no manifest, or not JSON: no workspaces from it */ }
  try {
    for (const m of decode(safe('pnpm-workspace.yaml')).matchAll(/^\s*-\s*['"]?([^'"#\n]+?)['"]?\s*$/gm)) globs.push(m[1]);
  } catch { /* none */ }
  return globs.some((g) => {
    if (typeof g !== 'string' || g.startsWith('!')) return false;
    const parts = g.replace(/^\.\//, '').replace(/\/$/, '').split('/');
    const segs = rel.split('/');
    if (parts.includes('**')) return segs.slice(0, parts.indexOf('**')).every((s, i) => parts[i] === '*' || parts[i] === s);
    return parts.length === segs.length && parts.every((p, i) => p === '*' || p === segs[i]);
  });
}

const WRITTEN_BY = { npm: ['package-lock.json', 'npm-shrinkwrap.json'], yarn: ['yarn.lock'], pnpm: ['pnpm-lock.yaml'], bun: ['bun.lock', 'bun.lockb'] };
const managerIn = (root, dir) => { try { return /^(npm|yarn|pnpm|bun)@/.exec(JSON.parse(decode(readFileSync(join(root, dir, 'package.json')))).packageManager)?.[1]; } catch { return null; } };
const barredNames = (names) => (names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
// Whether any of them may come in a newer version than the one written.
const ranged = (deps) => deps.some(([, spec]) => !/^(?:npm:.+@)?\d+\.\d+\.\d+[\w.+-]*$/.test(spec.trim()));

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const ignored = ignoredBy(root);
  const index = tracked(root);
  const push = (check, severity, strength, rule, cwe, asvs, top10, key, loc, message, note) => {
    const locations = [{ file: loc.file, line: loc.line, ...(loc.column ? { column: loc.column } : {}) }];
    const f = finding({
      specialist: 'kerckhoffs', check, severity,
      fingerprint: fingerprint(check, ...key),
      message, floor: 'security', detection: ['config'], rules: [rule], where: { locations },
      extension: checked({ strength, cwe, asvs, top10, fix: { kind: 'guided', locations, note } }, loc.file),
    });
    findings.push(f);
    return f;
  };
  const manifests = walk(root, (n) => n === 'package.json').filter(outside);
  // A regular file inside the root with no symlink on the way, as walk() reads.
  const exists = (f) => within(root, join(root, f));
  const readText = (l) => decode(readFileSync(join(root, l)));
  const resolvers = new Map();
  let samples = null;
  // Why a manifest with no lockfile may be one that nobody installs to serve
  // anyone, or null.
  const seldomInstalled = (dir, pkg, deps) => {
    if (!Object.keys(pkg.dependencies ?? {}).length && /(?:^|\/)(?:vendor|vendored|third[-_]?party)(?:\/|$)/i.test(dir)) return 'it stands in a folder of code taken over from elsewhere and names tools for development alone, and whether it is ever installed here was not seen';
    if (deps.every(([name]) => name.startsWith('@types/'))) return 'all it declares is type declarations, which no program runs';
    const inPackage = manifests.some((m) => m !== `${dir}/package.json` && (m === 'package.json' || dir.startsWith(`${posix.dirname(m)}/`)));
    if (dir && inPackage && TRIAL.test(dir)) return 'it stands among the tests, fixtures or examples of another package, and whether it is ever installed to serve anyone is not known';
    if (dir && inPackage && SCAFFOLD.test(dir)) return 'it stands among the templates of another package, and a template is copied into a new project, whose own first install writes the lockfile';
    // One alone may be all that a server is given; samples come in sets.
    samples ??= new Set(manifests.map((m) => posix.dirname(m)).filter((d) => {
      try { const p = JSON.parse(readText(`${d}/package.json`)); return d !== '.' && isApp(p) && !Object.keys(p.scripts ?? {}).length && (p.dependencies || p.devDependencies) && !walk(join(root, d)).some((f) => f !== 'package.json'); } catch { return false; }
    }));
    if (samples.has(dir) && samples.size > 1) return `it has no script and no code beside it, like ${samples.size - 1} more here, so these may be samples that nobody installs`;
    return null;
  };
  for (const file of manifests) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    const pkg = JSON.parse(text);
    const dir = posix.dirname(file) === '.' ? '' : posix.dirname(file);
    const deps = Object.entries({ ...(pkg.optionalDependencies ?? {}), ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) })
      .filter(([, spec]) => typeof spec === 'string' && !LOCAL_SPEC.test(spec.trim()));
    if (!deps.length) return;
    // Its lockfiles: in this directory, and in each root above it that takes
    // it in, by its workspaces or by what the lockfile itself records.
    const inDir = (d) => LOCKFILES.map((l) => (d ? `${d}/${l}` : l)).filter(exists);
    const locks = inDir(dir);
    for (let d = dir; d; ) {
      d = posix.dirname(d) === '.' ? '' : posix.dirname(d);
      const found = inDir(d);
      if (!found.length) continue;
      const member = memberOf(root, d, dir);
      locks.push(...found.filter((l) => member || !UNREAD.has(posix.basename(l)) && perFile(gaps, l, () => installs(l, readText(l), d ? dir.slice(d.length + 1) : dir), false)));
    }
    const keptOut = locks.length && locks.every((l) => !(index.paths?.has(l) ?? false) && ignored(l)) ? locks[0] : null;
    // pnpm-lock.yaml in .gitignore, and none there: whoever runs the install and commits finds nothing to commit.
    // Of those, only what the package manager writes that the project names, where it names one.
    const above = [...new Set([dir, ...dir.split('/').map((_, k, all) => all.slice(0, all.length - 1 - k).join('/'))])];
    const writes = locks.length ? LOCKFILES : WRITTEN_BY[above.map((d) => managerIn(root, d)).find(Boolean)] ?? LOCKFILES;
    const barred = locks.length ? [] : above.flatMap((d) => writes.map((l) => (d ? `${d}/${l}` : l))).filter(ignored);
    const bars = [...new Set(barred.map((l) => posix.basename(l)))];
    if (isApp(pkg) && (!locks.length || keptOut)) {
      const said = push('lockfile-missing', 'warning', 'SHOULD', 'DEP-03', [], ['v5.0.0-15.1.2'], [], [dir || '.'], { file, line: 1 },
        keptOut
          ? `${keptOut} is kept out of git by .gitignore, so ${file}'s ${deps.length === 1 ? 'one dependency installs' : `${deps.length} dependencies install`} at whatever versions the registry serves on the day: each deployment can differ from what was tested, and the dependency checks have no inventory to read. Remove the rule and commit the lockfile.`
          : `${file} declares ${deps.length === 1 ? 'a dependency' : `${deps.length} dependencies`} and no lockfile is committed with it (none here or in a workspace root above)${bars.length ? `: .gitignore keeps ${barredNames(bars)} out of git` : ''}. ${ranged(deps) ? 'Each install takes the newest versions that package.json allows' : 'package.json names exact versions, but each install takes the newest versions that those packages allow for their own'}, so ${Object.keys(pkg.dependencies ?? {}).length ? 'production can run code nobody tested' : 'a build or a check can run code nobody tested'}, and the dependency checks have no inventory to read. Run the package manager's install and commit the lockfile it writes.`,
        keptOut ? `Delete the .gitignore rule that matches ${posix.basename(keptOut)} and commit the file; deploy with npm ci (or the package manager's frozen-lockfile install).` : `${bars.length ? 'Delete the .gitignore rule that matches the lockfile of your package manager. ' : ''}Run npm install (or yarn, pnpm, bun) once, commit the lockfile it writes, and deploy with npm ci (or the frozen-lockfile install) so production gets exactly those versions.`);
      const why = seldomInstalled(dir, pkg, deps);
      if ('publishConfig' in pkg && pkg.private !== true) aside(said, 'its package.json says how it is published, so it may be a library, whose own lockfile nobody who installs it reads');
      else if (why) byHand(said, why);
    }
    if (isApp(pkg) && locks.length && !keptOut) proved({ check: 'lockfile-missing', file, line: 1 }, 'its lockfile is here', { file: locks[0], line: 1 });
    if (!locks.length) return;
    const read = [];
    let unread = 0;
    for (const l of locks) {
      if (UNREAD.has(posix.basename(l))) { unread++; notes.push(`${l}: ${posix.basename(l) === 'bun.lockb' ? 'binary, ' : ''}not read; ${file}'s dependencies are not compared with it`); continue; }
      if (!resolvers.has(l)) resolvers.set(l, perFile(gaps, l, () => resolvedBy(l, readText(l)), null));
      if (resolvers.get(l)) read.push({ file: l, ...resolvers.get(l) }); else unread++;
    }
    if (!read.length) return;
    const named = read.map((l) => l.file).join(' and ');
    for (const l of read) {
      const behind = deps.filter(([name]) => !l.has(name) && read.some((o) => o.has(name)));
      if (behind.length) notes.push(`${l.file}: does not record ${behind.length} of ${file}'s dependencies that another lockfile does, so it is out of date; delete it if nothing installs from it`);
    }
    const lines = text.split('\n');
    for (const [name] of deps) {
      const by = read.find((l) => l.has(name));
      const at = lines.findIndex((l) => l.includes(JSON.stringify(name) + ':') || l.includes(JSON.stringify(name) + ' :'));
      const line = at >= 0 ? at + 1 : 1;
      if (by) { if (by !== read[0]) proved({ check: 'missing-package', file, line }, 'a lockfile that covers the package resolves it', { file: by.file, line: 1 }); continue; }
      const said = push('missing-package', 'warning', 'MUST', 'DEP-02', ['CWE-1357', 'CWE-829'], ['v5.0.0-15.2.4'], ['A03:2025', 'A08:2025'], [file, name], { file, line, ...(at >= 0 ? { column: lines[at].indexOf('"') + 1 } : {}) },
        `${file}:${line} declares ${name}, and ${named} does not record it: the lockfile was not written again after the name was added, or the install did not find the package. npm ci and other frozen installs refuse such a pair. If no package of that name exists, anyone can register it later, and the next install then runs their code. Check the name on the registry and in the code that imports it; remove it, correct it, or install it so the lockfile records it.`,
        `Look ${name} up on the registry yourself: if it does not exist or is not the package the code means, remove it or correct the name; if it is right, run the install so ${posix.basename(read[0].file)} records it, and commit both files.`);
      const scope = name.startsWith('@') ? name.split('/')[0] : null;
      keepReason(said, 'whether a package of that name exists was not looked up, and the lockfile may only be older than package.json');
      if (unread) byHand(said, 'another lockfile covers this manifest and could not be read, and it may record the package');
      else if (scope && read.some((l) => l.scope(scope))) byHand(said, `the lockfile has other packages of ${scope}, so that scope has an owner and nobody else can publish the name; what is certain is only that the lockfile is behind package.json, which npm ci refuses`);
    }
  });
  // Scripts and styles from a package CDN with no integrity.
  for (const file of walk(root, (n) => /\.(?:html?|jsx|tsx|vue|svelte|astro)$/.test(n)).filter(outside)) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    for (const m of text.matchAll(/<(script|link)\b[^>]*>/gi)) {
      const tag = m[0];
      const url = tag.match(/\b(?:src|href)\s*=\s*["']([^"']+)["']/i)?.[1];
      if (!url || !CDN.test(url)) continue;
      if (m[1].toLowerCase() === 'link' && !/\brel\s*=\s*["'](?:stylesheet|modulepreload|preload)["']/i.test(tag)) continue;
      if (/\bintegrity\s*=/i.test(tag)) continue;
      const line = text.slice(0, m.index).split('\n').length;
      const host = url.replace(/^(?:https?:)?\/\//, '').split('/')[0];
      push('sri-missing', 'info', 'MAY', 'DEP-04', ['CWE-829'], ['v5.0.0-3.6.1'], ['A08:2025'], [file, url], { file, line },
        `${file}:${line} loads ${m[1].toLowerCase() === 'script' ? 'a script' : 'a stylesheet'} from ${host} with no integrity hash: if the CDN or the package is compromised, the changed file runs with the page's full authority. Add integrity="sha384-..." with the file's hash, and crossorigin="anonymous".`,
        `Pin an exact version in the URL, add integrity with its sha384 hash (the CDN shows it, or: curl -s <url> | openssl dgst -sha384 -binary | openssl base64 -A) and crossorigin="anonymous"; or install the package and bundle it.`);
    }
  });
  return { findings, run: { manifests: manifests.length, notes }, incomplete: gaps };
}
