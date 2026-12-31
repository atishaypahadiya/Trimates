// Two trees of one project in one VM, the code before a change and after it, so that both can be asked on one
// database: a copy that makes up ids as it starts then says the same to both.
//
//   node carry.mjs take <checkout> <recipe> <kept>            root, while the history is there: the files that differ
//   node carry.mjs put <kept> <tree>                          the app's user: the tree as it was before the change
//   node carry.mjs which <kept> <tree>                        root, before each start: whose code stands there
//   node carry.mjs list <tree>                                what is in a tree, to tell later what was written
//   node carry.mjs read <recipe> <tree> <out>                 root, once nothing moves: what is written so far
//   node carry.mjs wrote <before> <after> <tree> <listed before the builds> <listed before the start>
//   node carry.mjs over <old> <new> <listed before the builds> <listed before the start> <kept>
//   node carry.mjs say <old answers> <comparison> <which>     what the Mac reads
//
// take, wrote and over print why nothing can be shown, a word the Mac knows, or nothing. A false "the same" costs far more
// than an answer not given, so whatever could make both trees run the same code ends it.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, constants, copyFileSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { writes } from './mongo.mjs';

const MAX_FILES = 200_000;
const SETTINGS = /^\.env(?:\..*)?$|.\.env$|^\.envrc$|^\.dev\.vars/i;
const MANIFEST = /^(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|deno\.(?:jsonc?|lock)|\.npmrc|\.yarnrc(?:\.yml)?|bunfig\.toml|\.pnpmfile\.cjs|\.puppeteerrc\.cjs)$/;
// The database is set up once, from one of the two trees.
const SCHEMA = /(?:^|[/_.-])(?:migrat(?:e|ions?)|seed(?:s|ers?|ing)?|fixtures?|schemas?|drizzle|supabase)(?=[/_.-]|$)|\.(?:prisma|sql)$/i;
const LIFECYCLE = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'];
const HARMLESS = /^(?:(?:npx|bunx|yarn|pnpm(?: exec| dlx)?)(?: --?[\w-]+)* )?(?:husky(?: install)?(?: [\w./-]+)?|is-ci|patch-package|prisma generate(?: --[\w=./-]+)*|lefthook install|simple-git-hooks|nuxi? prepare|svelte-kit sync|playwright install[\w -]*|only-allow \w+|true|exit 0|:|echo [\w .'"-]*)$/;
const CODE = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.vue', '.svelte', '.astro', '.map', '.css', '.node', '.wasm', '.tsbuildinfo']);
const CACHES = new Set(['node_modules', '.git', '.next', '.nuxt', '.output', '.svelte-kit', '.turbo', '.cache', 'cache', '.parcel-cache', '.vite', '.angular', '.astro', '.nx']);
const SQLITE = Buffer.from('SQLite format 3\0');

const git = (dir, args) => {
  const r = spawnSync('git', ['--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd: dir, timeout: 60_000, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  if (r.status !== 0) throw new Error(`git ${args[0]}`);
  return r.stdout;
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
const plan = (kept) => JSON.parse(readFileSync(join(kept, 'plan.json'), 'utf8'));

export function whyNot(recipe, files, scriptsOf) {
  if (!files.length) return 'nothing';
  if (files.some((f) => SETTINGS.test(basename(f.path)))) return 'settings';
  if (files.some((f) => MANIFEST.test(basename(f.path)) || /(?:^|\/)patches\//.test(f.path))) return 'manifest';
  const setup = [...(recipe.migrate ?? []), ...(recipe.seed ?? [])];
  if (files.some((f) => SCHEMA.test(f.path) || setup.some((c) => c.includes(basename(f.path))))) return 'schema';
  if (files.some((f) => [f.was, f.now].some((m) => m !== '000000' && !/^100/.test(m)))) return 'link';
  // What the old code kept there as an answer, the new code would give again.
  if ((recipe.services ?? []).includes('redis')) return 'kept-answers';
  if ((recipe.folders ?? []).length && (recipe.build || (recipe.steps ?? []).length || (recipe.siblings ?? []).length)) return 'outside';
  // Made once, from the files after the change, for both trees.
  const made = scriptsOf().flatMap((s) => LIFECYCLE.flatMap((name) => (typeof s?.[name] === 'string' ? s[name].split(/&&|\|\||;/) : [])));
  return made.every((c) => HARMLESS.test(c.trim())) ? undefined : 'install-builds';
}

function take(dir, recipeFile, kept) {
  const recipe = JSON.parse(readFileSync(recipeFile, 'utf8'));
  try {
    git(dir, ['cat-file', '-e', `${recipe.carry.sha}^{commit}`]);
  } catch {
    return 'no-commit';
  }
  const raw = git(dir, ['diff', '--raw', '--no-renames', '--no-abbrev', '-z', recipe.carry.sha, recipe.sha]).toString('utf8').split('\0');
  const files = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [was, now, before, after] = raw[i].slice(1).split(' ');
    files.push({ path: raw[i + 1], was, now, before, after });
  }
  const scriptsOf = () => git(dir, ['ls-files', '-z', '--', 'package.json', '**/package.json']).toString('utf8').split('\0').filter(Boolean).map((f) => JSON.parse(git(dir, ['cat-file', 'blob', `${recipe.sha}:${f}`]).toString('utf8')).scripts);
  const why = whyNot(recipe, files, scriptsOf);
  if (why) return why;
  const blob = (mode, id) => (mode === '000000' ? undefined : git(dir, ['cat-file', 'blob', id]));
  const put = files.map((f, i) => {
    const [old, now] = [blob(f.was, f.before), blob(f.now, f.after)];
    return { path: f.path, ...(old ? { blob: String(i), run: f.was === '100755', old: sha(old), bytes: old } : {}), ...(now ? { new: sha(now) } : {}) };
  });
  mkdirSync(join(kept, 'was'), { recursive: true, mode: 0o755 });
  for (const f of put) if (f.bytes) writeFileSync(join(kept, 'was', f.blob), f.bytes, { mode: 0o644 });
  writeFileSync(join(kept, 'plan.json'), JSON.stringify(put.map(({ bytes: _, ...f }) => f)), { mode: 0o644 });
  return undefined;
}

const kind = (path) => {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
};
// The folders down to a file, made where they are missing; false when one of them is a link or a file.
function realFolder(root, path) {
  let at = root;
  for (const part of dirname(path).split('/').filter((p) => p !== '.')) {
    at = join(at, part);
    const k = kind(at);
    if (!k) mkdirSync(at);
    else if (!k.isDirectory()) return false;
  }
  return true;
}
const mayWrite = (root, path) => realFolder(root, path) && (kind(join(root, path))?.isFile() ?? true);

function put(kept, tree) {
  for (const f of plan(kept)) {
    if (!mayWrite(tree, f.path)) throw new Error('a link stands where a file of the change was');
    const to = join(tree, f.path);
    rmSync(to, { force: true });
    if (f.old === undefined) continue;
    copyFileSync(join(kept, 'was', f.blob), to);
    chmodSync(to, f.run ? 0o755 : 0o644);
  }
}

function digestOf(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    return e.code === 'ENOENT' ? undefined : 'unread';
  }
  try {
    return fstatSync(fd).isFile() ? sha(readFileSync(fd)) : 'unread';
  } finally {
    closeSync(fd);
  }
}
function which(kept, tree) {
  const files = plan(kept).map((f) => ({ ...f, is: digestOf(join(tree, f.path)) }));
  // Two sides alike in every file would each pass for the other.
  if (!files.some((f) => f.old !== f.new)) return 'neither';
  return files.every((f) => f.is === f.old) ? 'old' : files.every((f) => f.is === f.new) ? 'new' : 'neither';
}

function list(tree) {
  const files = {};
  const dirs = [];
  let n = 0;
  const queue = [''];
  while (queue.length) {
    const d = queue.pop();
    for (const e of readdirSync(join(tree, d), { withFileTypes: true })) {
      const path = d ? `${d}/${e.name}` : e.name;
      if (++n > MAX_FILES) throw new Error('too many files');
      if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') {
        dirs.push(path);
        queue.push(path);
      } else if (e.isFile()) {
        const s = lstatSync(join(tree, path));
        files[path] = `${s.size} ${s.mtimeMs} ${s.ctimeMs}`;
      }
    }
  }
  return { files, dirs };
}

const isSqlite = (tree, path) => {
  const main = path.replace(/-(?:wal|shm|journal)$/, '');
  try {
    const fd = openSync(join(tree, main), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const head = Buffer.alloc(SQLITE.length);
      readSync(fd, head, 0, head.length, 0);
      return head.equals(SQLITE);
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
};

const listOf = (f) => JSON.parse(readFileSync(f, 'utf8'));
// A build's output and a cache are each tree's own, code above all: the new tree must run what was built from it.
function staysIn(tree, unbuilt, start) {
  const known = new Set(unbuilt.dirs);
  const built = new Set(start.dirs.filter((d) => !known.has(d)));
  const parents = (path) => path.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'));
  return (path) => CODE.has(extname(path).toLowerCase()) || SETTINGS.test(basename(path)) || path.split('/').some((p) => CACHES.has(p)) || /(?:^|\/)\.wrangler\/tmp\//.test(path) || (parents(path).some((d) => built.has(d)) && !isSqlite(tree, path));
}

const said = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 ? r.stdout.trim() : '';
};
const told = (text, form) => {
  if (!form.test(text)) throw new Error('not told');
  return text;
};
// Each server's own reading that every write moves and no read does. Postgres numbers a transaction once it writes, and
// one still open is asked for apart; its row counts come seconds late. MySQL's log holds what is committed in any table.
const COUNTS = {
  postgres: () => told(said('runuser', ['-u', 'postgres', '--', 'psql', '-XAtqc', "select pg_snapshot_xmax(pg_current_snapshot())::text || ' ' || coalesce((select string_agg(backend_xid::text, ',' order by backend_xid::text) from pg_stat_activity where backend_xid is not null), '')"]), /^\d+(?: [\d,]+)?$/),
  mysql: () => told(said('mysql', ['-NBre', "select concat((select group_concat(variable_value order by variable_name) from performance_schema.global_status where variable_name in ('Innodb_rows_inserted', 'Innodb_rows_updated', 'Innodb_rows_deleted')), ' ', (select json_extract(`LOCAL`, '$.binary_log_file', '$.binary_log_position') from performance_schema.log_status))"]), /^\d+,\d+,\d+ \["[^"]+", \d+\]$/),
  mongodb: () => writes(),
};
const storeWrites = async (port) => told((await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(5000) })).headers.get('x-trimates-writes') ?? '', /^\d+$/);
// Where else the app's user may write that the next app finds. Its package managers' own folders hold their logs.
const ELSEWHERE = ['/home/app', '/srv/given'];
const TOOLS = /^\.(?:cache|npm|yarn|bun)\//;

async function reading(recipe, tree) {
  const out = { tree: list(tree).files, elsewhere: {}, counts: {} };
  for (const root of [...ELSEWHERE, ...(recipe.folders ?? [])]) {
    if (!kind(root)?.isDirectory()) continue;
    const { files } = list(root);
    for (const f of Object.keys(files)) if (!isShared(root, f, files[f]) && !(root === ELSEWHERE[0] && TOOLS.test(f))) out.elsewhere[join(root, f)] = files[f];
  }
  for (const f of Object.keys(out.tree)) if (isShared(tree, f, out.tree[f])) delete out.tree[f];
  for (const s of recipe.services ?? []) {
    if (!COUNTS[s]) throw new Error('not told');
    out.counts[s] = await COUNTS[s]();
  }
  if (recipe.store) out.counts.store = await storeWrites(recipe.store.port);
  return out;
}
// Beside a SQLite database, its readers leave an index with no content of its own, and an empty log.
const isShared = (root, path, is) => (path.endsWith('-shm') || (path.endsWith('-wal') && is.startsWith('0 '))) && isSqlite(root, path);

// The tests shorten this; nothing can lengthen it.
const SETTLE_MS = Math.min(1000, Number(process.env.TRIMATES_SETTLE_MS) || 1000);
async function read(recipeFile, tree, out) {
  const recipe = JSON.parse(readFileSync(recipeFile, 'utf8'));
  let is = { unsettled: true };
  try {
    let last;
    for (let i = 0; i < 10; i++) {
      const now = await reading(recipe, tree);
      const text = JSON.stringify(now);
      if (text === last) {
        is = now;
        break;
      }
      last = text;
      await new Promise((r) => setTimeout(r, SETTLE_MS));
    }
  } catch {
    is = { unread: true };
  }
  writeFileSync(out, JSON.stringify(is), { mode: 0o600 });
}

function wrote(beforeFile, afterFile, tree, beforeBuilds, beforeStart) {
  let was, is;
  try {
    [was, is] = [listOf(beforeFile), listOf(afterFile)];
  } catch {
    return 'unread';
  }
  if (was.unread || is.unread) return 'unread';
  if (was.unsettled || is.unsettled) return 'writes';
  const stays = staysIn(tree, listOf(beforeBuilds), listOf(beforeStart));
  const moved = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
  return moved(was.counts, is.counts).length || moved(was.elsewhere, is.elsewhere).length || moved(was.tree, is.tree).some((f) => !stays(f)) ? 'writes' : undefined;
}

function over(old, now, beforeBuilds, beforeStart, kept) {
  const [unbuilt, start] = [beforeBuilds, beforeStart].map(listOf);
  const after = list(old);
  const its = new Set(plan(kept).map((f) => f.path));
  const stays = staysIn(old, unbuilt, start);
  let why;
  for (const path of new Set([...Object.keys(after.files), ...Object.keys(start.files)])) {
    if (after.files[path] === start.files[path]) continue;
    if (its.has(path)) why = 'own-code';
    else if (!stays(path)) {
      if (!mayWrite(now, path)) why ??= 'not-carried-over';
      else if (path in after.files) copyFileSync(join(old, path), join(now, path));
      else rmSync(join(now, path), { force: true });
    }
  }
  return why;
}

// ready says that both were asked. An account made on the old code and asked for again on the new one goes beside
// answers, once there is one.
function say(oldFile, newFile, whichFile) {
  const [was, now] = [oldFile, newFile].map((f) => JSON.parse(readFileSync(f, 'utf8')).answers);
  const answers = Object.fromEntries(Object.entries(now).map(([k, v]) => [k, { ...v, ...(was[k]?.rows !== undefined ? { rows: was[k].rows } : {}) }]));
  return { ready: true, code: readFileSync(whichFile, 'utf8').trim().split(/\s+/), answers };
}

const [mode, ...args] = process.argv.slice(2);
const does = { take, which, read, wrote, over, put, list: (tree) => JSON.stringify(list(tree)), say: (...a) => JSON.stringify(say(...a)) }[mode];
if (!does) process.exit(2);
const says = await does(...args);
if (says) process.stdout.write(`${says}\n`);
