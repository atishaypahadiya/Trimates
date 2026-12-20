// Client-served build output: which files a browser downloads, per
// framework, and how to read a place in them. Shared by secret-in-bundle
// and public-key-open-table.
//
// Only client-served output is read, never server output (lib/frameworks.js
// gives a project's frameworks; CLIENT_OUTPUT gives where each serves from).
// Files: .js, .mjs, .css, .html and .map.

import { readFileSync, existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk, within } from './env.js';
import { isProject, frameworksOf } from './frameworks.js';
import * as sourcemap from './sourcemap.js';

const has = (root, p) => existsSync(join(root, p));

// Where each framework's client-served output is, relative to the project:
// { roots, skip }, skip being paths under a root that are not served.
// Citations in reference/SOURCES.md.
export const CLIENT_OUTPUT = {
  // build.outDir, default dist; assets under build.assetsDir [S46]. The SSR
  // guide builds the client to dist/client and the server to dist/server and
  // serves static files from dist/client [S47]; then only dist/client is read.
  vite: (p) => (has(p, 'dist/client') ? { roots: ['dist/client'] } : { roots: ['dist'], skip: ['dist/server'] }),
  // "The only folder you need to host on your CDN is the contents of
  // .next/static/ ... Do not upload the rest of your .next/ folder" [S48]; a
  // static export writes everything it serves to out/ [S49].
  next: (p) => ({ roots: ['.next/static', ...(has(p, 'out') ? ['out'] : [])] }),
  // "The build folder with static assets is the only output produced by
  // Create React App"; %REACT_APP_*% values are filled into index.html
  // [S50][S38].
  'create-react-app': () => ({ roots: ['build'] }),
  // outDir, default dist; with server-rendered pages, client files go to
  // build.client (./client/) and server code to build.server (./server/),
  // both relative to outDir [S51].
  astro: (p) => (has(p, 'dist/client') ? { roots: ['dist/client'] } : { roots: ['dist'], skip: ['dist/server'] }),
  // SvelteKit writes client output to .svelte-kit/output/client and server
  // code to .svelte-kit/output/server; adapter-node copies them to
  // build/client and build/server; adapter-static writes pages and client
  // assets to build. The docs name the client directory without its path;
  // the paths are from SvelteKit's source [S52].
  sveltekit: (p) => ({
    roots: ['.svelte-kit/output/client', ...(has(p, 'build/client') ? ['build/client'] : has(p, 'build') ? ['build'] : [])],
    skip: ['build/server'],
  }),
};

export const SERVED = /\.(m?js|css|html|map)$/;

// A built file name with its content hash replaced by *, so a fingerprint
// survives a rebuild: app-3f9a1c2e.js -> app-*.js, main.4d5e6f7a.js ->
// main.*.js. A hash is 8 or more characters with at least one digit.
export const unhashed = (path) => path.replace(/([.-])(?=[A-Za-z0-9_]*\d)[A-Za-z0-9_]{8,}(?=(\.(?:m?js|css|html))(\.map)?$)/, '$1*');

// 1-based line and column of an index in a text.
export function lineColumn(text, index) {
  let line = 1;
  let start = 0;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) { line++; start = i + 1; }
  return { line, column: index - start + 1 };
}

// The source map a built file names (sourceMappingURL, a relative path or a
// base64 data URL), or the sibling <file>.map. Returns { map, mapFile };
// null when there is no map to read; { error, mapFile } when there is one and
// it cannot be read as a source map (the caller records a gap). Never throws. The file chooses the path, so it is read
// only when it is a regular file inside the scan root with no symlink on the
// way.
export function mapFor(root, file, text) {
  const m = text.match(/[#@] sourceMappingURL=([^\s*'"]+)\s*(?:\*\/)?\s*$/);
  const url = m?.[1];
  if (url?.startsWith('data:')) {
    const b64 = url.match(/^data:application\/json[^,]*;base64,(.*)$/);
    if (!b64) return null;
    try { return { map: sourcemap.parse(Buffer.from(b64[1], 'base64').toString('utf8')), mapFile: file }; } catch (error) { return { error, mapFile: file }; }
  }
  let rel;
  try { rel = url && !/^[a-z]+:/i.test(url) ? posix.join(posix.dirname(file), decodeURIComponent(url)) : `${file}.map`; } catch { return null; }
  if (rel.startsWith('..') || !within(root, join(root, rel))) return null;
  try { return { map: sourcemap.parse(readFileSync(join(root, rel), 'utf8')), mapFile: rel }; } catch (error) { return { error, mapFile: rel }; }
}

// A map's source name as a path relative to the scan root, where it can be:
// relative names resolve against the map's own directory; webpack://ns/./x
// becomes x. Anything else is returned as the map gives it.
export function sourcePath(mapFile, source) {
  const w = source.match(/^webpack:\/\/[^/]*\/(?:\.\/)?(.*)$/);
  if (w) return posix.normalize(w[1]);
  if (/^[a-z]+:/i.test(source) || source.startsWith('/')) return source;
  const p = posix.normalize(posix.join(posix.dirname(mapFile), source));
  return p.startsWith('..') ? source : p;
}

// Every client-served file under root: { files: [{ file, framework,
// project }], scanned, notes, gaps }. A file under two frameworks' roots (a
// SvelteKit project also lists vite) is listed once per framework. gaps are
// what could not be read: a client root reached through a symlink, or not a
// folder; the caller makes its report partial on any.
export function served(root) {
  const files = [];
  const scanned = [];
  const notes = [];
  const gaps = [];
  const projects = walk(root, (name) => name === 'package.json').map((f) => posix.dirname(f));
  for (const proj of projects) {
    const dir = join(root, proj);
    if (!isProject(dir)) continue;
    const { frameworks, notes: n, gaps: g } = frameworksOf(dir, proj);
    notes.push(...n);
    gaps.push(...g);
    const rel = (p) => posix.join(proj === '.' ? '' : proj, p);
    for (const fw of frameworks) {
      const out = CLIENT_OUTPUT[fw.id]?.(dir);
      if (!out) continue;
      for (const r of out.roots) {
        const base = join(dir, r);
        // A client root reached through a symlink below the scan root is not
        // read (it could lead outside the tree being checked).
        if (!within(root, base, 'dir')) {
          if (existsSync(base)) gaps.push(`${rel(r)}: client output not read: a symlink on the way, or not a folder`);
          continue;
        }
        const list = walk(base, (name) => SERVED.test(name)).map((f) => posix.join(rel(r), f))
          .filter((f) => !(out.skip ?? []).some((s) => f.startsWith(rel(s) + '/')));
        scanned.push({ project: proj, framework: fw.id, root: rel(r), files: list.length });
        for (const file of list) files.push({ file, framework: fw.id, project: proj });
      }
    }
  }
  return { files, scanned, notes, gaps: [...new Set(gaps)] };
}
