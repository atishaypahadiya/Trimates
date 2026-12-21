// secret-in-bundle (SEC-01, with SEC-03): a secret key in build output that
// is served to browsers. Also source-map-sources (ERR-02): a served source
// map that embeds the original source.
//
// Only client-served output is read, never server output (lib/bundle.js).
//
// For each key lib/keys.js recognises in a served file:
//   - a key its issuer documents as public (a publishable key, an anon JWT)
//     is not reported;
//   - any other is an error. Its first location is the place in the built
//     file (line and column; minified output is one line). When the file
//     names a source map that can be read, the second location is the
//     original source position the map leads back to.
// Values are never written: a key is described by issuer, kind, prefix or
// role, and length, and core/finding.js refuses a finding that contains any
// value read from the file.

import { readFileSync, existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { findKeys, keyPhrase, issuerOf } from '../lib/keys.js';
import { resolver } from '../lib/issuers.js';
import { served, unhashed, lineColumn, mapFor, sourcePath } from '../lib/bundle.js';
import * as sourcemap from '../lib/sourcemap.js';
import { place, isOutput } from '../lib/fix.js';
import { within, isEnvFile, read as readEnv } from '../lib/env.js';
import { projectFiles, references, occurrences, envReads, uniqueLines } from '../lib/refs.js';
import { perFile, unread } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'secret-in-bundle';
export const SOURCES_CHECK = 'source-map-sources';
export const CHECKS = [CHECK, SOURCES_CHECK];

const describe = (k) => `${keyPhrase(k)} (${k.role ? 'by its role claim' : `${k.prefix}…`}, ${k.length} characters)`;

const SECRET_BASE = { strength: 'MUST', cwe: ['CWE-798', 'CWE-540'], top10: ['A07:2025', 'A01:2025'], asvs: ['v5.0.0-13.3.1'] };
const SOURCES_BASE = { strength: 'SHOULD', cwe: ['CWE-489'], top10: ['A02:2025'], asvs: ['v5.0.0-13.4.2'] };

export function run(root) {
  const findings = [];
  const notes = [];
  // What could not be read. Any entry makes the report partial: a skipped
  // output folder or file may hold exactly what this check looks for.
  const gaps = [];
  const out = served(root);
  notes.push(...out.notes);
  gaps.push(...out.gaps);
  for (const { file, framework, project } of out.files) findings.push(...perFile(gaps, file, () => scanFile(root, file, framework, project, notes, gaps), []));
  const scanned = out.scanned;
  return { findings: dedupe(findings), run: { scanned, notes, gaps }, incomplete: [...new Set(gaps)] };
}

// The same file can sit under two frameworks' roots (a SvelteKit project also
// lists vite); keep one finding per fingerprint, with the frameworks merged.
function dedupe(findings) {
  const by = new Map();
  for (const f of findings) {
    const seen = by.get(f.fingerprint);
    if (!seen) { by.set(f.fingerprint, f); continue; }
    seen.kerckhoffs.frameworks = [...new Set([...seen.kerckhoffs.frameworks, ...f.kerckhoffs.frameworks])];
  }
  return [...by.values()];
}

function scanFile(root, file, framework, project, notes, gaps) {
  const out = [];
  let text;
  try { text = readFileSync(join(root, file), 'utf8'); } catch (e) { gaps.push(unread(file, e)); return out; }
  const resolve = resolver(root);
  const hits = findKeys(text).map((h) => ({ ...h, key: resolve(h.key, { file, text }) }));
  const forbidden = hits.map((h) => h.value);
  const isMap = file.endsWith('.map');
  let mapped = isMap ? null : mapFor(root, file, text);
  // A map that is there and cannot be read: the keys in this file are still
  // reported, without the line they come from, and the map is a gap.
  if (mapped?.error) { gaps.push(unread(mapped.mapFile, mapped.error)); mapped = null; }

  if (isMap) {
    let parsed = null;
    // Unreadable as a map: whether it embeds the source is unknown.
    try { parsed = sourcemap.parse(text); } catch (e) { gaps.push(unread(file, e)); }
    const embedded = parsed ? sourcemap.embeddedSources(parsed) : 0;
    if (embedded) {
      out.push(finding({
        specialist: 'kerckhoffs',
        check: SOURCES_CHECK,
        severity: 'warning',
        fingerprint: fingerprint(SOURCES_CHECK, unhashed(file)),
        message: `${file} is served with the original source embedded: its sourcesContent holds ${embedded} file(s), so anyone can read the app's source as written. Build without sourcesContent, keep the map off the server, or upload it to an error tracker instead.`,
        floor: null,
        detection: ['static'],
        rules: ['ERR-02'],
        where: { locations: [{ file }] },
        extension: checked({ ...SOURCES_BASE, frameworks: [framework], sourcesContent: embedded, fix: sourcemapFix(root, project) }, file),
      }, { forbidden }));
    }
  }

  const ordinal = new Map();
  for (const h of hits) {
    if (h.key.public) continue;
    const pos = lineColumn(text, h.index);
    const locations = [{ file, line: pos.line, column: pos.column }];
    let original = null;
    if (mapped) {
      const o = sourcemap.originalPosition(mapped.map, pos.line - 1, pos.column - 1);
      if (o) {
        original = { file: sourcePath(mapped.mapFile, o.source), line: o.line + 1, column: o.column + 1 };
        locations.push(original);
      }
    }
    const kind = `${h.key.issuer} ${h.key.kind}`;
    const trace = traceKey(root, project, h.value, original);
    // Identity: the variables that carry the key, which survive a rebuild
    // with or without a source map; else the original line; else an ordinal.
    let id;
    if (trace.names.length) id = `$${trace.names.join('+')}`;
    else if (original) id = `${original.file}:${original.line}`;
    else {
      const n = (ordinal.get(kind) ?? 0) + 1;
      ordinal.set(kind, n);
      id = `#${n}`;
    }
    const k = h.key;
    out.push(finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'error',
      fingerprint: fingerprint(CHECK, unhashed(file), id, kind),
      message: `${describe(k).replace(/^a/, 'A')} is in client-served build output, ${file} at line ${pos.line}, column ${pos.column}; every visitor downloads it.${original ? ` The source map leads back to ${original.file}:${original.line}.` : ''} Read the key only in server code, rotate it, and rebuild.`,
      floor: 'security',
      detection: ['static'],
      rules: ['SEC-01', 'SEC-03'],
      where: { locations },
      extension: checked({
        ...SECRET_BASE,
        frameworks: [framework],
        basis: 'value',
        original: !!original,
        secret: { issuer: issuerOf(k), kind: k.kind, ...(k.test !== undefined ? { test: k.test } : {}), ...(k.prefix ? { prefix: k.prefix } : {}), ...(k.role ? { role: k.role } : {}), length: k.length },
        // Guided: moving a call to the server takes judgement. Without any
        // place in the source to point at, there is no fix to suggest.
        ...(trace.locations.length ? { fix: {
          kind: 'guided',
          locations: trace.locations,
          ...(trace.names.length ? { symbols: trace.names } : {}),
          note: `Move the code that needs this key to the server (a route handler, server action or API endpoint) and call that from the client${trace.names.length ? `; remove the public prefix from ${trace.names.join(', ')} so the build stops inlining it` : ''}; rebuild; and rotate the key, since it has been served. The locations are every place the source reads, defines or holds it.`,
        } } : {}),
      }, file),
    }, { forbidden }));
  }
  return out;
}

// Where a key in client output comes from in the source of truth: the
// variables that carry it (read on the original line the source map leads
// to, or defined with this value in the project's env files), every
// reference to them, and every literal copy of the value outside build
// output. { names, locations }; the value is compared in memory only.
function traceKey(root, project, value, original) {
  const names = new Set();
  const locs = [];
  if (original && !isOutput(original.file) && within(root, join(root, original.file))) {
    locs.push({ file: original.file, line: original.line, column: original.column });
    const line = readFileSync(join(root, original.file), 'utf8').split('\n')[original.line - 1] ?? '';
    for (const n of envReads(line)) names.add(n);
  }
  for (const f of projectFiles(root, project)) {
    if (!isEnvFile(posix.basename(f))) continue;
    for (const v of readEnv(root, f)) if (v.value === value) names.add(v.name);
  }
  const sorted = [...names].sort();
  locs.push(...references(root, project, sorted));
  locs.push(...occurrences(root, project, value));
  return { names: sorted, locations: uniqueLines(locs) };
}

// source-map-sources: an auto edit of the build config when it sets source
// maps with exactly one literal (Vite build.sourcemap, Next.js
// productionBrowserSourceMaps); otherwise guided, at the config or the
// manifest. The served map stays until the next build (rebuild).
const SOURCEMAP_SETTINGS = [
  { files: ['vite.config.js', 'vite.config.mjs', 'vite.config.cjs', 'vite.config.ts', 'vite.config.mts'], re: /\bsourcemap\s*:\s*(true|'inline'|"inline"|'hidden'|"hidden")/g, name: 'build.sourcemap' },
  { files: ['next.config.js', 'next.config.mjs', 'next.config.ts'], re: /\bproductionBrowserSourceMaps\s*:\s*(true)/g, name: 'productionBrowserSourceMaps' },
];
function sourcemapFix(root, project) {
  const at = (f) => (project === '.' ? f : `${project}/${f}`);
  const hits = [];
  let config = null;
  for (const s of SOURCEMAP_SETTINGS) {
    for (const f of s.files) {
      const p = at(f);
      if (!existsSync(join(root, p)) || !within(root, join(root, p))) continue;
      config ??= p;
      const text = readFileSync(join(root, p), 'utf8');
      for (const m of text.matchAll(s.re)) hits.push({ file: p, setting: s.name, ...place(text, m.index + m[0].length - m[1].length), length: m[1].length });
    }
  }
  if (hits.length === 1) {
    const h = hits[0];
    return { kind: 'auto', edits: [{ file: h.file, line: h.line, column: h.column, length: h.length, replace: 'false' }], rebuild: true, note: `Sets ${h.setting} to false, so the build stops writing source maps; rebuild and redeploy, and the served map is gone. To keep maps for an error tracker, upload them there and keep them off the server.` };
  }
  return {
    kind: 'guided',
    locations: [{ file: config ?? at('package.json') }],
    note: `${hits.length > 1 ? 'Source maps are set in more than one place. ' : ''}Turn off source maps for the client build, or their sourcesContent (Vite: build.sourcemap false, or rollupOptions.output.sourcemapExcludeSources; webpack: devtool nosources-source-map), then rebuild and redeploy.`,
  };
}
