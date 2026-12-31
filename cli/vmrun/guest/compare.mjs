// What a copy of the app holds that the commit does not, for a recipe a model had a hand in. As root, except apply:
//   node compare.mjs take <copy> <state>              the commit's files, git ls-tree -z on stdin, before any project code
//   node compare.mjs apply <copy> <recipe>            the files the recipe changes, as the app's user
//   node compare.mjs mark <copy> <state>              the whole copy as it stands, before a command
//   node compare.mjs since <copy> <state>             what changed since the mark, kept with what did before
//   node compare.mjs look <copy> <recipe> <state>     what differs from the commit, on standard output
//   node compare.mjs running                          the processes of the app's user, on standard output
// Git is not asked: its index and settings in the copy are the app's to write. A time of change is the kernel's own, so
// a file changed and put back is seen too.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { weakens } from './start.mjs';

const MOST_CHANGED = 200;
const MOST_MADE = 2000;
const MOST_PACKAGES = 500;
const MAX_PATH = 400;

const stat = (path) => {
  try {
    return lstatSync(path, { bigint: true });
  } catch {
    return undefined;
  }
};
// Never through a link, nor waiting on a pipe.
function textOf(path, max = Infinity) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > max) return undefined;
    const buf = Buffer.alloc(st.size);
    let at = 0;
    for (let got; at < st.size && (got = readSync(fd, buf, at, st.size - at, at)) > 0; ) at += got;
    return buf.subarray(0, at);
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
const sum = (buf) => createHash('sha256').update(buf).digest('hex');
// A folder on the way that is now a link leads to other files under the same names.
const throughLink = (work, path) => {
  const parts = path.split('/').slice(0, -1);
  return parts.some((_, i) => !stat(join(work, ...parts.slice(0, i + 1)))?.isDirectory());
};

export function take(work, list) {
  return list.flatMap(({ path, mode }) => {
    if (mode === '160000') return [];
    const at = join(work, path);
    const st = stat(at);
    if (!st) return [];
    const same = { path, ctime: String(st.ctimeNs) };
    if (st.isSymbolicLink()) return [{ ...same, to: readlinkSync(at) }];
    return [{ ...same, exec: (st.mode & 0o111n) !== 0n, size: Number(st.size), sum: sum(textOf(at) ?? Buffer.alloc(0)) }];
  });
}

const listTree = (text) => text.split('\0').flatMap((e) => {
  const m = /^(\d{6}) \w+ [0-9a-f]+\t([\s\S]+)$/.exec(e);
  return m ? [{ mode: m[1], path: m[2] }] : [];
});

// Every file and link of the copy, by what only the kernel writes of it.
export function mark(work) {
  const out = new Map();
  const left = [''];
  while (left.length) {
    const dir = left.pop();
    let inside;
    try {
      inside = readdirSync(join(work, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of inside) {
      const path = dir ? `${dir}/${e.name}` : e.name;
      if (path === '.git') continue;
      if (e.isDirectory()) {
        left.push(path);
        continue;
      }
      const st = stat(join(work, path));
      if (st) out.set(path, `${st.ino} ${st.ctimeNs} ${st.size} ${st.mode}`);
    }
  }
  return out;
}
export function since(work, before) {
  const now = mark(work);
  return [...[...now].filter(([p, s]) => before.get(p) !== s).map(([p]) => p), ...[...before.keys()].filter((p) => !now.has(p))];
}

// Code that can reach past its own importers: what it sets for the whole program or on a module others share, or a
// server of its own.
const WIDE = /\bglobalThis\b|\bglobal\s*[.[]|\.prototype\b|__proto__|\bprocess\.env(?:\.\w+|\[[^\]\n]{1,80}\])\s*=(?!=)|\bprocess\.(?:on|binding|mainModule)\b|\bObject\.definePropert|\beval\s*\(|\bFunction\s*\(|\brequire\.(?:cache|extensions)\b|\bModule\._|\bObject\.assign\s*\(|\.listen\s*\(|\bcreateServer\b|(?<!\bmodule)(?<!\bexports)(?<!\bthis)(?:\.\w+|\[[^\]\n]{1,80}\])\s*=(?![=>])/;
const packageIn = (path) => {
  const at = path.lastIndexOf('node_modules/');
  if (at !== 0 && path[at - 1] !== '/') return undefined;
  const [a, b] = path.slice(at + 'node_modules/'.length).split('/');
  return a.startsWith('@') && b ? `${a}/${b}` : a;
};

function changeOf(work, was, touched) {
  const at = join(work, was.path);
  const st = throughLink(work, was.path) ? undefined : stat(at);
  if (!st) return 'gone';
  if (was.to !== undefined) return st.isSymbolicLink() && readlinkSync(at) === was.to ? (touched ? 'touched' : undefined) : 'changed';
  if (st.isSymbolicLink()) return 'link';
  if (!st.isFile()) return 'changed';
  const text = Number(st.size) === was.size ? textOf(at) : undefined;
  if (!text || sum(text) !== was.sum) return 'changed';
  if (((st.mode & 0o111n) !== 0n) !== was.exec) return 'mode';
  return touched ? 'touched' : undefined;
}

// touched: what the commands that are not the project's changed. named: the files the recipe itself wrote.
export function look(work, commit, touched, named) {
  const by = new Set(touched);
  const its = new Set(commit.map((c) => c.path));
  const wrote = new Set([...touched, ...named]);
  const changed = commit.flatMap((c) => {
    const how = changeOf(work, c, by.has(c.path));
    if (!how) return [];
    const text = how === 'changed' ? textOf(join(work, c.path), 1 << 20) : undefined;
    return [{ path: c.path, how, ...(how === 'changed' && (!text || WIDE.test(text.toString('utf8'))) ? { wide: true } : {}), ...(wrote.has(c.path) ? {} : { itself: true }) }];
  });
  const packages = new Set();
  const made = new Set();
  for (const p of [...named, ...by]) {
    if (its.has(p)) continue;
    const name = packageIn(p);
    if (name) packages.add(name);
    else made.add(p);
  }
  const plain = (p) => p.length <= MAX_PATH;
  const [madeAll, packagesAll] = [[...made].sort(), [...packages].sort()];
  const wide = [...made].slice(0, MOST_CHANGED).filter((p) => { const t = textOf(join(work, p), 1 << 20); return !t || WIDE.test(t.toString('utf8')); });
  return {
    format: 'trimates-compared/1',
    changed: changed.filter((c) => plain(c.path)).slice(0, MOST_CHANGED),
    more: changed.length - Math.min(changed.filter((c) => plain(c.path)).length, MOST_CHANGED),
    made: madeAll.filter(plain).slice(0, MOST_MADE),
    madeMore: madeAll.length - Math.min(madeAll.filter(plain).length, MOST_MADE),
    packages: packagesAll.slice(0, MOST_PACKAGES),
    ...(packagesAll.length > MOST_PACKAGES ? { packagesMore: true } : {}),
    ...(wide.length || made.size > MOST_CHANGED ? { madeWide: true } : {}),
  };
}

// The changes a recipe names, each file written whole or not at all; the first that cannot be made is said.
export function applyTo(work, files) {
  for (const f of files) {
    const at = join(work, f.path);
    const no = `the change to ${f.path} could not be made in the copy`;
    try {
      const parts = dirname(f.path) === '.' ? [] : dirname(f.path).split('/');
      for (let i = 1; i <= parts.length; i++) {
        const dir = join(work, ...parts.slice(0, i));
        const st = stat(dir);
        if (!st) mkdirSync(dir);
        else if (!st.isDirectory()) return no;
      }
      let text = f.content;
      if (text === undefined) {
        const was = textOf(at)?.toString('utf8');
        const from = was?.indexOf(f.find) ?? -1;
        if (from < 0 || was.indexOf(f.find, from + 1) >= 0) return no;
        text = was.slice(0, from) + f.replace + was.slice(from + f.find.length);
      }
      const fd = openSync(at, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644);
      try {
        writeFileSync(fd, text);
      } finally {
        closeSync(fd);
      }
    } catch {
      return no;
    }
  }
  return undefined;
}

// The settings that turn a protection off in the env files among these, by name and never by value.
const ENV_FILE = /(?:^|\/)(?:\.env(?:\.[\w.-]+)?|\.dev\.vars(?:\.[\w-]+)?|[\w-]+\.env)$/;
export function offIn(work, paths) {
  return paths.filter((p) => ENV_FILE.test(p) && !p.includes('node_modules/')).slice(0, 50).flatMap((p) =>
    (textOf(join(work, p), 1 << 20)?.toString('utf8') ?? '').split('\n').flatMap((l) => {
      const m = /^\s*(?:export\s+)?([A-Za-z_]\w{0,127})\s*=\s*(["']?)(.*?)\2\s*(?:#.*)?$/.exec(l);
      return m && weakens(m[1], m[3]) ? [`${m[1]} in ${p.replace(/[^\w./@-]/g, '?').slice(0, 120)}`] : [];
    }));
}

const inProc = (pid, name) => {
  try {
    return readFileSync(`/proc/${pid}/${name}`);
  } catch {
    return undefined;
  }
};
const MOST_RUNNING = 64;
function running() {
  const uid = /^app:[^:]*:(\d+):/m.exec(readFileSync('/etc/passwd', 'utf8'))?.[1];
  const all = readdirSync('/proc').filter((n) => /^\d+$/.test(n)).flatMap((pid) => {
    const status = inProc(pid, 'status')?.toString('utf8') ?? '';
    if (/^Uid:\s+(\d+)/m.exec(status)?.[1] !== uid) return [];
    return [{ pid: Number(pid), ppid: Number(/^PPid:\s+(\d+)/m.exec(status)?.[1] ?? 0), cwd: '', argv: (inProc(pid, 'cmdline') ?? Buffer.alloc(0)).subarray(0, 4096).toString('base64') }];
  });
  return { procs: all.slice(0, MOST_RUNNING), ...(all.length > MOST_RUNNING ? { more: true } : {}) };
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const secret = { mode: 0o600 };
// What the marks found so far, one path to a line of JSON, so a path with a line break in it stays one.
export const touchedIn = (state) => (textOf(`${state}.touched`)?.toString('utf8') ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
export function keepMark(work, state) {
  writeFileSync(`${state}.mark`, JSON.stringify([...mark(work)]), secret);
}
export function keepSince(work, state) {
  const found = since(work, new Map(readJson(`${state}.mark`)));
  if (found.length) writeFileSync(`${state}.touched`, found.map((p) => `${JSON.stringify(p)}\n`).join(''), { ...secret, flag: 'a' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, work, a, b] = process.argv.slice(2);
  if (mode === 'take') writeFileSync(a, JSON.stringify(take(work, listTree(readFileSync(0, 'utf8')))), secret);
  else if (mode === 'mark') keepMark(work, a);
  else if (mode === 'since') keepSince(work, a);
  else if (mode === 'look') process.stdout.write(JSON.stringify(look(work, readJson(b), touchedIn(b), (readJson(a).model?.files ?? []).map((f) => f.path))));
  else if (mode === 'running') process.stdout.write(JSON.stringify(running()));
  else if (mode === 'apply') {
    const wrong = applyTo(work, readJson(a).model?.files ?? []);
    if (wrong) {
      console.error(`guest: ${wrong}`);
      process.exit(1);
    }
  } else process.exit(2);
}
