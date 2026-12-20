// A repository's history read from the files in .git, so the scan starts no
// processes (CONTRACT.md, Network): git itself is never run. The formats are
// git's documented ones [S82]: loose objects (zlib-deflated "type size\0"
// and the content), pack index version 2, and packs of version 2 or 3 with
// both delta kinds (OBJ_OFS_DELTA, OBJ_REF_DELTA).
//
// open(root) gives { reason } when the history cannot be read (no .git, a
// SHA-256 repository), with gap set when it should have been readable (a
// .git file naming a directory that is not here), or a reader:
//   refs()        the commit ids the branches, tags and remote branches
//                 name (packed-refs included), and HEAD;
//   remoteRefs()  the commit ids refs/remotes names: what was pushed, as far
//                 as this clone last heard;
//   read(id, max) { type, data } for an object, or null when it is not
//                 here (a shallow clone's missing parents, what a partial
//                 clone never fetched); { type, data: null, size } when it
//                 is over max bytes (default 64 MB);
//   resolve(hex)  the full ids that start with hex (an abbreviated id);
//   shallow       the commits .git/shallow lists (a shallow clone's
//                 boundary, whose parents were never fetched), or null;
//   partial       why this is a partial clone (a .promisor pack, or
//                 extensions.partialClone), or null;
//   missing       object stores this repository names that are not here
//                 (an alternate), each a sentence;
//   close()       releases the open pack files.
// A .git file (a worktree or a submodule) is followed to the directory its
// gitdir line names, and from there to commondir, where a worktree's
// objects and refs are; objects/info/alternates is followed, chains
// included, to the other object stores it names.
// Packs are read by position, never whole, so a large pack costs memory in
// proportion to the objects read. A scanned repository may be hostile, so no
// object is inflated past the size its header declares, and one that
// declares more than max is not inflated at all.

import { readFileSync, readdirSync, openSync, readSync, closeSync, fstatSync, lstatSync, existsSync } from 'node:fs';
import { join, resolve as resolvePath, isAbsolute } from 'node:path';
import { inflateSync, constants } from 'node:zlib';

const TYPES = { 1: 'commit', 2: 'tree', 3: 'blob', 4: 'tag' };
const ID = /^[0-9a-f]{40}$/;
// Delta bases kept decoded, so a chain is not decoded again for every
// object that rests on it.
const CACHE_BYTES = 64 * 1024 * 1024;
export const MAX_OBJECT = 64 * 1024 * 1024;

// zlib's output capped at the size declared: more is an error, not memory.
function inflate(buf, size) {
  let out;
  try { out = inflateSync(buf, { maxOutputLength: Math.max(1, size) }); } catch (e) { if (e.code === 'ERR_BUFFER_TOO_LARGE') throw new Error('an object larger than its header says'); throw e; }
  if (out.length !== size) throw new Error('an object that is not the size its header names');
  return out;
}

function readAt(fd, position, length) {
  const buf = Buffer.alloc(length);
  const n = readSync(fd, buf, 0, length, position);
  return n === length ? buf : buf.subarray(0, n);
}

// A pack index of version 2: sorted ids, and each object's offset.
function readIndex(path) {
  const b = readFileSync(path);
  if (b.readUInt32BE(0) !== 0xff744f63 || b.readUInt32BE(4) !== 2) return null;
  const n = b.readUInt32BE(8 + 255 * 4);
  const ids = 8 + 256 * 4;
  const offsets = ids + n * 20 + n * 4;
  const large = offsets + n * 4;
  const byId = new Map();
  for (let i = 0; i < n; i++) {
    const id = b.toString('hex', ids + i * 20, ids + i * 20 + 20);
    let off = b.readUInt32BE(offsets + i * 4);
    if (off & 0x80000000) off = Number(b.readBigUInt64BE(large + (off & 0x7fffffff) * 8));
    byId.set(id, off);
  }
  return byId;
}

// The size of what a delta builds: the second number in its header.
function resultSize(delta) {
  let p = 0;
  const size = () => { let v = 0; let s = 0; let c; do { c = delta[p++]; v += (c & 0x7f) * 2 ** s; s += 7; } while (c & 0x80 && p < delta.length); return v; };
  size();
  return size();
}

// Applies a git delta to its base; a result over max bytes is refused
// before it is built.
export function applyDelta(base, delta, max = MAX_OBJECT) {
  let p = 0;
  const size = () => { let v = 0; let s = 0; let c; do { c = delta[p++]; v += (c & 0x7f) * 2 ** s; s += 7; } while (c & 0x80); return v; };
  if (size() !== base.length) throw new Error('a delta whose base is not the size it names');
  const length = size();
  if (length > max) return null;
  const out = Buffer.alloc(length);
  let o = 0;
  while (p < delta.length) {
    const cmd = delta[p++];
    if (cmd & 0x80) {
      let off = 0;
      let len = 0;
      for (let i = 0; i < 4; i++) if (cmd & (1 << i)) off += delta[p++] * 2 ** (8 * i);
      for (let i = 0; i < 3; i++) if (cmd & (0x10 << i)) len += delta[p++] * 2 ** (8 * i);
      if (len === 0) len = 0x10000;
      if (off + len > base.length || o + len > out.length) throw new Error('a delta that copies past its base');
      base.copy(out, o, off, off + len);
      o += len;
    } else if (cmd) {
      if (o + cmd > out.length || p + cmd > delta.length) throw new Error('a delta that inserts past its end');
      delta.copy(out, o, p, p + cmd);
      o += cmd;
      p += cmd;
    } else throw new Error('a delta with a reserved instruction');
  }
  if (o !== out.length) throw new Error('a delta shorter than the size it names');
  return out;
}

class Pack {
  constructor(path, index) {
    this.fd = openSync(path, 'r');
    this.size = fstatSync(this.fd).size;
    const head = readAt(this.fd, 0, 12);
    if (head.toString('latin1', 0, 4) !== 'PACK' || ![2, 3].includes(head.readUInt32BE(4))) { closeSync(this.fd); throw new Error(`${path}: not a pack of version 2 or 3`); }
    this.index = index;
    // Where each object ends: the next object's start, or the pack's
    // trailing checksum.
    const starts = [...index.values()].sort((a, b) => a - b);
    this.end = new Map(starts.map((s, i) => [s, i + 1 < starts.length ? starts[i + 1] : this.size - 20]));
  }

  // { type, data } at an offset; base(id, max) reads a REF_DELTA's base.
  // max bounds the object asked for; a delta's base, which may be larger
  // than the object built from it, is read under MAX_OBJECT.
  at(offset, base, cache, max) {
    const hit = cache.get(this, offset);
    if (hit) return hit.data.length > max ? { type: hit.type, data: null, size: hit.data.length } : hit;
    const end = this.end.get(offset);
    if (end === undefined) throw new Error('an offset that starts no object');
    const head = readAt(this.fd, offset, Math.min(32, end - offset));
    let p = 0;
    let c = head[p++];
    const type = (c >> 4) & 7;
    let size = c & 15;
    let shift = 4;
    while (c & 0x80) { c = head[p++]; size += (c & 0x7f) * 2 ** shift; shift += 7; }
    let baseObject = null;
    if (type === 6) {
      c = head[p++];
      let rel = c & 0x7f;
      while (c & 0x80) { c = head[p++]; rel = (rel + 1) * 128 + (c & 0x7f); }
      baseObject = this.at(offset - rel, base, cache, MAX_OBJECT);
    } else if (type === 7) {
      baseObject = base(head.toString('hex', p, p + 20), MAX_OBJECT);
      p += 20;
      if (!baseObject) return null;
    }
    // A base over MAX_OBJECT: what is built on it is not read, and its size
    // is not known.
    if (baseObject && !baseObject.data) return { type: baseObject.type, data: null, size: null };
    if (!baseObject && !TYPES[type]) throw new Error(`an object of unknown type ${type}`);
    if (size > (baseObject ? MAX_OBJECT : max)) return { type: baseObject?.type ?? TYPES[type], data: null, size: baseObject ? null : size };
    const data = inflate(readAt(this.fd, offset + p, end - offset - p), size);
    if (baseObject) {
      const result = resultSize(data);
      if (result > max) return { type: baseObject.type, data: null, size: result };
    }
    const out = { type: baseObject ? baseObject.type : TYPES[type], data: baseObject ? applyDelta(baseObject.data, data, max) : data };
    cache.put(this, offset, out);
    return out;
  }
}

function makeCache() {
  const map = new Map();
  let bytes = 0;
  return {
    get: (pack, off) => { const k = `${pack.fd}:${off}`; const v = map.get(k); if (v) { map.delete(k); map.set(k, v); } return v; },
    put: (pack, off, v) => {
      const k = `${pack.fd}:${off}`;
      if (v.data.length > CACHE_BYTES / 4 || map.has(k)) return;
      map.set(k, v);
      bytes += v.data.length;
      for (const [key, old] of map) { if (bytes <= CACHE_BYTES) break; map.delete(key); bytes -= old.data.length; }
    },
  };
}

// Where a repository's own files (HEAD) and its shared ones (objects, refs,
// config) are: { gitdir, common }, or { reason, gap }.
function locate(root) {
  const dot = join(root, '.git');
  let st;
  try { st = lstatSync(dot); } catch { return { reason: 'no .git at the scan root' }; }
  let gitdir = dot;
  if (!st.isDirectory()) {
    let line = '';
    try { line = readFileSync(dot, 'latin1'); } catch { return { reason: '.git cannot be read', gap: true }; }
    const m = line.match(/^gitdir:\s*(.+?)\s*$/m);
    if (!m) return { reason: '.git is a file with no gitdir line', gap: true };
    gitdir = isAbsolute(m[1]) ? m[1] : resolvePath(root, m[1]);
    if (!existsSync(gitdir)) return { reason: `.git names ${m[1]} as its git directory, which is not here`, gap: true };
  }
  let common = gitdir;
  try {
    const c = readFileSync(join(gitdir, 'commondir'), 'latin1').trim();
    common = isAbsolute(c) ? c : resolvePath(gitdir, c);
    if (!existsSync(common)) return { reason: `${gitdir === dot ? '.git' : 'the git directory'}'s commondir names ${c}, which is not here`, gap: true };
  } catch { /* no commondir: one directory holds everything */ }
  return { gitdir, common };
}

// Every object store: the repository's own, then each alternate it names,
// chains included. { dirs, missing }.
function objectStores(objects) {
  const dirs = [];
  const missing = [];
  const visit = (dir, depth) => {
    if (dirs.includes(dir) || depth > 5) return;
    dirs.push(dir);
    let list = '';
    try { list = readFileSync(join(dir, 'info', 'alternates'), 'latin1'); } catch { return; }
    for (const raw of list.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const alt = isAbsolute(line) ? line : resolvePath(dir, line);
      if (existsSync(alt)) visit(alt, depth + 1);
      else missing.push(`objects/info/alternates names ${line}, which is not here`);
    }
  };
  visit(objects, 0);
  return { dirs, missing };
}

export function open(root) {
  const where = locate(root);
  if (where.reason) return where;
  const { gitdir, common } = where;
  let config = '';
  try { config = readFileSync(join(common, 'config'), 'latin1'); } catch { /* no config: the defaults hold */ }
  if (/objectformat\s*=\s*sha256/i.test(config)) return { reason: 'a SHA-256 repository, whose objects this reader does not read' };
  const notes = [];
  const { dirs, missing } = objectStores(join(common, 'objects'));
  const packs = [];
  let promisor = false;
  for (const objects of dirs) {
    let names = [];
    try { names = readdirSync(join(objects, 'pack')).sort(); } catch { /* no packs */ }
    if (names.some((n) => n.endsWith('.promisor'))) promisor = true;
    for (const n of names.filter((x) => x.endsWith('.idx'))) {
      const index = readIndex(join(objects, 'pack', n));
      if (!index) { notes.push(`objects/pack/${n}: not a pack index of version 2, so its pack is not read`); continue; }
      try { packs.push(new Pack(join(objects, 'pack', n.replace(/\.idx$/, '.pack')), index)); } catch (e) { notes.push(`objects/pack/${n}: ${e.message}`); }
    }
  }
  const partial = /^\s*partialclone\s*=/im.test(config) ? 'extensions.partialClone is set in .git/config'
    : promisor || /^\s*promisor\s*=\s*true/im.test(config) ? 'a pack in .git/objects/pack is marked .promisor' : null;
  const dir = common;
  const cache = makeCache();
  const read = (id, max = MAX_OBJECT) => {
    if (!ID.test(id)) return null;
    for (const pack of packs) {
      const off = pack.index.get(id);
      if (off !== undefined) return pack.at(off, read, cache, max);
    }
    let file;
    for (const objects of dirs) {
      try { file = readFileSync(join(objects, id.slice(0, 2), id.slice(2))); break; } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    if (!file) return null;
    // The header first, inflated from the first 1 KB of the file, which
    // cannot grow past about 1 MB; then the whole object, only if the size
    // the header declares is within max.
    const head = inflateSync(file.subarray(0, 1024), { finishFlush: constants.Z_SYNC_FLUSH });
    const nul = head.indexOf(0);
    const [type, declared] = head.toString('latin1', 0, nul < 0 ? head.length : nul).split(' ');
    const size = Number(declared);
    if (nul < 0 || !Number.isSafeInteger(size)) throw new Error(`object ${id.slice(0, 12)}: a header that cannot be read`);
    if (size > max) return { type, data: null, size };
    return { type, data: inflate(file, nul + 1 + size).subarray(nul + 1) };
  };
  const refs = () => {
    const ids = new Set();
    const add = (v) => { const s = v.trim(); if (ID.test(s)) ids.add(s); };
    try {
      const head = readFileSync(join(gitdir, 'HEAD'), 'latin1').trim();
      if (head.startsWith('ref: ')) { try { add(readFileSync(join(dir, head.slice(5)), 'latin1')); } catch { /* the branch may be packed, or have no commits yet */ } } else add(head);
    } catch { /* no HEAD */ }
    const visit = (rel) => {
      let entries;
      try { entries = readdirSync(join(dir, rel), { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.isDirectory()) visit(`${rel}/${e.name}`);
        else if (e.isFile()) { try { add(readFileSync(join(dir, rel, e.name), 'latin1')); } catch { /* a ref removed while read */ } }
      }
    };
    for (const kind of ['heads', 'tags', 'remotes']) visit(`refs/${kind}`);
    try {
      for (const line of readFileSync(join(dir, 'packed-refs'), 'latin1').split('\n')) {
        const m = line.match(/^([0-9a-f]{40}) refs\/(?:heads|tags|remotes)\//);
        if (m) add(m[1]);
      }
    } catch { /* no packed refs */ }
    return [...ids].sort();
  };
  const remoteRefs = () => {
    const ids = new Set();
    const visit = (rel) => {
      let entries;
      try { entries = readdirSync(join(dir, rel), { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.isDirectory()) visit(`${rel}/${e.name}`);
        else if (e.isFile()) { try { const v = readFileSync(join(dir, rel, e.name), 'latin1').trim(); if (ID.test(v)) ids.add(v); } catch { /* removed while read */ } }
      }
    };
    visit('refs/remotes');
    try {
      for (const line of readFileSync(join(dir, 'packed-refs'), 'latin1').split('\n')) {
        const m = line.match(/^([0-9a-f]{40}) refs\/remotes\//);
        if (m) ids.add(m[1]);
      }
    } catch { /* no packed refs */ }
    return [...ids].sort();
  };
  const resolve = (hex) => {
    const found = new Set();
    if (!/^[0-9a-f]{4,40}$/.test(hex)) return [];
    for (const pack of packs) for (const id of pack.index.keys()) if (id.startsWith(hex)) found.add(id);
    for (const objects of dirs) {
      let names = [];
      try { names = readdirSync(join(objects, hex.slice(0, 2))); } catch { continue; }
      for (const n of names) if (`${hex.slice(0, 2)}${n}`.startsWith(hex) && ID.test(`${hex.slice(0, 2)}${n}`)) found.add(`${hex.slice(0, 2)}${n}`);
    }
    return [...found].sort();
  };
  let shallow = null;
  try { shallow = readFileSync(join(common, 'shallow'), 'latin1').split('\n').map((l) => l.trim()).filter((l) => ID.test(l)); } catch { /* not a shallow clone */ }
  return { read, refs, remoteRefs, resolve, notes, shallow, partial, missing, close: () => { for (const p of packs) closeSync(p.fd); } };
}

// A commit's tree, parents and committer time (seconds).
export function parseCommit(data) {
  const text = data.toString('utf8', 0, Math.min(data.length, 64 * 1024));
  const head = text.slice(0, text.indexOf('\n\n') < 0 ? text.length : text.indexOf('\n\n'));
  const tree = head.match(/^tree ([0-9a-f]{40})/m)?.[1] ?? null;
  const parents = [...head.matchAll(/^parent ([0-9a-f]{40})/gm)].map((m) => m[1]);
  const time = Number(head.match(/^committer .*> (\d+) [+-]\d{4}$/m)?.[1] ?? 0);
  return { tree, parents, time };
}

// A tree's entries: [{ mode, name, id }].
export function parseTree(data) {
  const out = [];
  let p = 0;
  while (p < data.length) {
    const sp = data.indexOf(0x20, p);
    const nul = data.indexOf(0, sp);
    if (sp < 0 || nul < 0 || nul + 21 > data.length) throw new Error('a tree entry cut short');
    out.push({ mode: data.toString('latin1', p, sp), name: data.toString('utf8', sp + 1, nul), id: data.toString('hex', nul + 1, nul + 21) });
    p = nul + 21;
  }
  return out;
}

// An annotated tag's target.
export const tagTarget = (data) => data.toString('latin1', 0, Math.min(data.length, 200)).match(/^object ([0-9a-f]{40})/)?.[1] ?? null;
