import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readCarried } from './control.js';
import { answerOther } from './unasked.js';

const GUEST = join(import.meta.dirname, '..', '..', 'vmrun', 'guest');
const CARRY = join(GUEST, 'carry.mjs');
const guest = readFileSync(join(GUEST, 'guest.sh'), 'utf8');
const made: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'trimates-carry-'));
  made.push(d);
  return d;
};
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

type Tree = Record<string, string | null>;
const put = (dir: string, files: Tree) => {
  for (const [f, text] of Object.entries(files)) {
    if (text === null) rmSync(join(dir, f));
    else {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), text);
    }
  }
};
const git = (dir: string, ...args: string[]) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};
const carry = (...args: string[]) => spawnSync(process.execPath, [CARRY, ...args], { encoding: 'utf8' });

const BASE: Tree = { 'package.json': '{"name":"shop"}', 'server.js': 'old\n', 'lib/list.js': 'old list\n', 'gone.js': 'only before\n' };
// A checkout at the change, with the commit before it in its history, as clone() has it.
function repo(before: Tree, change: Tree | ((dir: string) => void), recipe: Record<string, unknown> = {}) {
  const dir = temp();
  git(dir, 'init', '-q');
  put(dir, before);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'before');
  const old = git(dir, 'rev-parse', 'HEAD');
  if (typeof change === 'function') change(dir);
  else put(dir, change);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'after', '--allow-empty');
  const at = temp();
  const recipeFile = join(at, 'recipe.json');
  writeFileSync(recipeFile, JSON.stringify({ sha: git(dir, 'rev-parse', 'HEAD'), carry: { sha: old, routes: ['GET /api/items'] }, ...recipe }));
  const kept = join(at, 'kept');
  const take = carry('take', dir, recipeFile, kept);
  return { dir, old, kept, take, why: take.stdout.trim() };
}

describe('the files of before a change, taken out of the history while it is there', () => {
  it('puts back what differs and nothing else, and tells the two trees apart by those files alone', () => {
    const r = repo(BASE, { 'server.js': 'new\n', 'lib/new.js': 'only after\n', 'gone.js': null });
    expect([r.take.status, r.why]).toEqual([0, '']);
    expect(carry('which', r.kept, r.dir).stdout.trim()).toBe('new');
    writeFileSync(join(r.dir, 'data.txt'), 'the app\'s');
    expect(carry('put', r.kept, r.dir).status).toBe(0);
    expect(readFileSync(join(r.dir, 'server.js'), 'utf8')).toBe('old\n');
    expect([existsSync(join(r.dir, 'lib/new.js')), existsSync(join(r.dir, 'gone.js')), existsSync(join(r.dir, 'data.txt'))]).toEqual([false, true, true]);
    expect(carry('which', r.kept, r.dir).stdout.trim()).toBe('old');
    // One file of the other tree is neither.
    writeFileSync(join(r.dir, 'server.js'), 'new\n');
    expect(carry('which', r.kept, r.dir).stdout.trim()).toBe('neither');
  });

  it.each([
    ['manifest', { 'package.json': '{"name":"shop","version":"2.0.0"}' }],
    ['manifest', { 'packages/a/package.json': '{}' }],
    ['manifest', { 'pnpm-lock.yaml': 'x' }],
    ['schema', { 'prisma/schema.prisma': 'model A {}' }],
    ['schema', { 'db/migrations/002_index.js': 'x' }],
    ['schema', { 'sql/add-index.sql': 'x' }],
    ['schema', { 'scripts/seed.ts': 'x' }],
    ['settings', { '.env': 'KEY=other' }],
    ['settings', { '.env.example': 'KEY=' }],
    ['settings', { 'app/.dev.vars': 'KEY=' }],
    ['nothing', {}],
  ])('does not carry over a change of %s: %j', (why, change) => {
    const r = repo(BASE, { ...(why === 'nothing' ? {} : { 'server.js': 'new\n' }), ...(change as Tree) });
    expect([r.take.status, r.why, existsSync(join(r.kept, 'plan.json'))]).toEqual([0, why, false]);
  });

  it('does not carry over what runs in the database\'s setup, a link, or what an answer or a build may outlive', () => {
    const change = { 'server.js': 'new\n' };
    expect(repo({ ...BASE, 'tools/fill.js': 'x' }, { 'tools/fill.js': 'y' }, { seed: ['node tools/fill.js'] }).why).toBe('schema');
    expect(repo(BASE, (dir) => symlinkSync('server.js', join(dir, 'a.js'))).why).toBe('link');
    // An answer the old code kept there would be given by the new code too.
    expect(repo(BASE, change, { services: ['postgres', 'redis'] }).why).toBe('kept-answers');
    // A build there writes over the one of the other tree.
    expect(repo(BASE, change, { folders: ['/data'], build: 'npm run build' }).why).toBe('outside');
    expect(repo(BASE, change, { folders: ['/data'] }).why).toBe('');
  });

  // Built on install from the new files, the old tree would run the new code and always say the same.
  it('does not carry over a project whose install makes something of its own code, unless that is known to be harmless', () => {
    const go = (scripts: Record<string, string>, at = 'package.json') => repo({ ...BASE, [at]: JSON.stringify({ scripts }) }, { 'server.js': 'new\n' }).why;
    expect(go({ prepare: 'npm run build' })).toBe('install-builds');
    expect(go({ postinstall: 'prisma generate && tsc -p .' })).toBe('install-builds');
    expect(go({ prepare: 'tsc' }, 'packages/db/package.json')).toBe('install-builds');
    expect(go({ prepare: 'husky install || true', postinstall: 'npx prisma generate', build: 'tsc' })).toBe('');
  });

  it('gives a reason and not a plan when the commit before is not there', () => {
    const r = repo(BASE, { 'server.js': 'new\n' });
    const at = join(temp(), 'recipe.json');
    writeFileSync(at, JSON.stringify({ sha: git(r.dir, 'rev-parse', 'HEAD'), carry: { sha: 'a'.repeat(40), routes: [] } }));
    const kept = join(temp(), 'kept');
    expect([carry('take', r.dir, at, kept).stdout.trim(), existsSync(kept)]).toEqual(['no-commit', false]);
  });
});

describe('what the old code wrote as it ran, carried over to the new tree', () => {
  function trees() {
    const r = repo(BASE, { 'server.js': 'new\n' });
    const now = r.dir;
    const old = temp();
    spawnSync('cp', ['-R', `${now}/.`, old]);
    rmSync(join(old, '.git'), { recursive: true });
    carry('put', r.kept, old);
    const listed = (dir: string) => {
      const f = join(temp(), 'list.json');
      writeFileSync(f, carry('list', dir).stdout);
      return f;
    };
    const beforeBuild = listed(old);
    put(old, { 'dist/server.js': 'built of old', 'dist/state.txt': 'x', 'dist/data.db': 'SQLite format 3\0a', 'node_modules/a/i.js': 'x' });
    put(now, { 'dist/server.js': 'built of new', 'dist/state.txt': 'x', 'dist/data.db': 'SQLite format 3\0n', 'stale.txt': 'x' });
    put(old, { 'stale.txt': 'x' });
    const atStart = listed(old);
    return { r, old, now, go: () => carry('over', old, now, beforeBuild, atStart, r.kept) };
  }

  it('takes a database file, its journal and an upload, and no code, build, cache, setting or package', () => {
    const { old, now, go } = trees();
    put(old, {
      'prisma/dev.db': 'SQLite format 3\0rows', 'prisma/dev.db-wal': 'wal', 'uploads/a/b.png': 'png', 'db.json': '{"rows":2}',
      'dist/data.db': 'SQLite format 3\0a longer', 'dist/state.txt': 'written by old', 'dist/server.js': 'rebuilt of old', 'gen/x.js': 'code of old',
      '.next/server/page.html': 'page of old', 'cache/items.json': 'an answer of old', '.dev.vars': 'K=1', 'node_modules/a/i.js': 'changed', '.wrangler/state/d1.sqlite': 'SQLite format 3\0', '.wrangler/tmp/x.txt': 'x', 'stale.txt': null,
    });
    const done = go();
    expect([done.status, done.stdout.trim()]).toEqual([0, '']);
    const at = (f: string) => (existsSync(join(now, f)) ? readFileSync(join(now, f), 'utf8') : undefined);
    expect(['prisma/dev.db', 'prisma/dev.db-wal', 'uploads/a/b.png', 'db.json', 'dist/data.db', '.wrangler/state/d1.sqlite'].map(at)).toEqual(['SQLite format 3\0rows', 'wal', 'png', '{"rows":2}', 'SQLite format 3\0a longer', 'SQLite format 3\0']);
    expect([at('dist/server.js'), at('dist/state.txt'), at('server.js')]).toEqual(['built of new', 'x', 'new\n']);
    expect(['gen/x.js', '.next/server/page.html', 'cache/items.json', '.dev.vars', 'node_modules/a/i.js', '.wrangler/tmp/x.txt', 'stale.txt'].map(at)).toEqual(Array(7).fill(undefined));
  });

  it('follows no link, in the old tree or in the new one, and says when the app wrote what the change is in', () => {
    const { old, now, go } = trees();
    const outside = temp();
    writeFileSync(join(outside, 'secret'), 'of the VM');
    symlinkSync(outside, join(old, 'linked'));
    symlinkSync(join(outside, 'secret'), join(old, 'one'));
    mkdirSync(join(old, 'up'));
    writeFileSync(join(old, 'up/x.txt'), 'x');
    symlinkSync(outside, join(now, 'up'));
    expect(go().stdout.trim()).toBe('not-carried-over');
    expect([existsSync(join(now, 'linked')), existsSync(join(now, 'one')), readdirSync(outside)]).toEqual([false, false, ['secret']]);
    const own = trees();
    writeFileSync(join(own.old, 'server.js'), 'written by the app');
    expect(own.go().stdout.trim()).toBe('own-code');
    expect(readFileSync(join(own.now, 'server.js'), 'utf8')).toBe('new\n');
  });
});

describe('what asking wrote', () => {
  // Each database's own count of writes, as its server in the VM would print it.
  const read = (o: { recipe?: object; says?: Record<string, string>; tree?: string } = {}) => {
    const d = temp();
    put(d, { 'recipe.json': JSON.stringify(o.recipe ?? {}), ...Object.fromEntries(Object.entries({ runuser: 'exit 1', mysql: 'exit 1', ...o.says }).map(([f, line]) => [`bin/${f}`, `#!/bin/bash\n${line}\n`])) });
    for (const f of readdirSync(join(d, 'bin'))) chmodSync(join(d, 'bin', f), 0o755);
    const tree = o.tree ?? temp();
    const out = join(d, 'out.json');
    const done = spawnSync(process.execPath, [CARRY, 'read', join(d, 'recipe.json'), tree, out], { encoding: 'utf8', env: { PATH: `${join(d, 'bin')}:/usr/bin:/bin`, TRIMATES_SETTLE_MS: '20' } });
    expect(done.status, done.stderr).toBe(0);
    return out;
  };
  const none = () => (temp(), writeFileSync(join(made.at(-1)!, 'l'), '{"files":{},"dirs":[]}'), join(made.at(-1)!, 'l'));
  const wrote = (a: string, b: string, tree = temp()) => carry('wrote', a, b, tree, none(), none()).stdout.trim();

  it.each([
    ['postgres', 'runuser', '740 ', '741 ', 'ERROR'],
    ['mysql', 'mysql', '4,1,0 ["binlog.000002", 157]', '4,1,0 ["binlog.000002", 390]', '4,1,0 ["", 0]'],
  ])('is told by %s itself, and counts as written when it does not say', (service, program, before, after, unread) => {
    const at = (said: string) => read({ recipe: { services: [service] }, says: { [program]: `echo '${said}'` } });
    expect([wrote(at(before), at(before)), wrote(at(before), at(after)), wrote(at(before), at(unread)), wrote(at(unread), at(before))]).toEqual(['', 'writes', 'unread', 'unread']);
    // It never settles: something writes on its own, so nothing tells what the asking wrote.
    const n = join(temp(), 'n');
    const line = before.replace(/^(\d)/, '$1$(wc -l < ' + n + " | tr -d ' ')").replaceAll('"', '\\"');
    expect(wrote(at(before), read({ recipe: { services: [service] }, says: { [program]: `echo x >> ${n}; echo "${line}"` } }))).toBe('writes');
  });

  it('is told by the files too, without what a SQLite reader leaves beside its database', () => {
    const tree = temp();
    const db = 'SQLite format 3\0x';
    put(tree, { 'shop.db': db, 'a.txt': 'x' });
    const a = read({ tree });
    put(tree, { 'shop.db-shm': 'index', 'shop.db-wal': '' });
    expect(wrote(a, read({ tree }), tree)).toBe('');
    put(tree, { 'shop.db-wal': 'rows' });
    expect(wrote(a, read({ tree }), tree)).toBe('writes');
    const outside = temp();
    const recipe = { folders: [outside] };
    const b = read({ tree, recipe });
    writeFileSync(join(outside, 'kept.html'), 'x');
    expect(wrote(b, read({ tree, recipe }), tree)).toBe('writes');
  });
});

describe('what goes back of it', () => {
  const say = (old: unknown, now: unknown, which: [string, string] = ['old', 'new']) => {
    const d = temp();
    const f = (name: string, x: unknown) => (writeFileSync(join(d, name), typeof x === 'string' ? x : JSON.stringify(x)), join(d, name));
    return JSON.parse(carry('say', f('o', { answers: old }), f('n', { answers: now }), f('w', which.join(' '))).stdout) as Record<string, unknown>;
  };
  it('holds each comparison with the rows of before, and which code ran', () => {
    expect(say({ 'GET /a': { status: 200, values: 'a'.repeat(16), rows: 3 } }, { 'GET /a': { status: [200, 200], changed: [], values: 'same' } }))
      .toEqual({ ready: true, code: ['old', 'new'], answers: { 'GET /a': { status: [200, 200], changed: [], values: 'same', rows: 3 } } });
  });
});

const fn = (name: string) => guest.match(new RegExp(`^${name}\\(\\) \\{(?:.*\\}|\\n(?:.*\\n)*?\\})$`, 'm'))![0];
// The guest's own functions on this computer: users and services are stood in for, trees, files and git are real.
function vm(o: { recipe?: Record<string, unknown>; body: string; uptime?: number; stubs?: string; before?: Tree; change?: Tree }) {
  const r = repo(o.before ?? { ...BASE, 'data/keep.txt': 'x' }, o.change ?? { 'server.js': 'new\n' });
  const root = temp();
  const work = join(root, 'app');
  spawnSync('cp', ['-R', `${r.dir}/.`, work]);
  rmSync(join(work, '.git'), { recursive: true });
  const out = join(root, 'out');
  mkdirSync(out);
  const recipe = join(root, 'recipe.json');
  writeFileSync(recipe, JSON.stringify({ port: 3000, carry: { sha: r.old, routes: ['GET /api/items'] }, control: { mode: 'compare', salt: 's', requests: [{ method: 'GET', path: '/' }, { method: 'GET', path: '/api/items' }] }, ...o.recipe }));
  const script = `set -euo pipefail
WORK=${work}; OUT=${out}; R=${recipe}; PAIR=${root}/carry; KEPT=${r.kept}; SECRETS=x; APP_USER=$(id -un); TEMPS=(${root}/temp ${root}/shm); PROBE_USER=probe; PROBED=${root}/probe; HEAP=A=1
LOG=${root}/log
recipe() { jq -r "$1" "$R"; }
export TRIMATES_SETTLE_MS=20
sleep() { :; }
since_boot() { echo ${o.uptime ?? 100}; }
now_ms() { echo 0; }
as_app() { "$@"; }
app_env() { printf 'A=1\\0'; }
pkill() { echo "pkill" >> "$LOG"; }
pgrep() { return 1; }
systemctl() { echo "systemctl $*" >> "$LOG"; }
install() { local d; d=$(eval echo "\\\${$#}"); if [[ $* == *" -d "* || $1 == -d ]]; then mkdir -p "$d"; else command cp "$(eval echo "\\\${$(( $# - 1 ))}")" "$d"; fi; }
cp() { local a=(); local x; for x in "$@"; do [[ $x == --reflink=auto ]] || a+=("$x"); done; command cp "\${a[@]}"; }
building() { shift 3; "$@"; }
carry() { ${process.execPath} ${CARRY} "$@"; }
as_carry() { carry "$@"; }
read_before() { carry read "$R" "$WORK" "$PAIR/state.json.before"; }
${['carrying', 'not_carried', 'carry_in', 'carry_copy', 'carry_build', 'old_build', 'image_steps', 'build_or_go_on', 'build_app', 'carry_clean', 'carry_old', 'carry_new', 'carried_said'].map(fn).join('\n')}
${o.stubs ?? ''}
${o.body}`;
  const done = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  const at = (f: string) => (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : undefined);
  return { done, at, why: at('out/.not-carried')?.trim() };
}

describe('the two trees in the VM', () => {
  const build = { build: 'mkdir -p dist && cp server.js dist/server.js' };
  it('builds both where the app stands, each from its own files and before the other had been built, and leaves the new one there', () => {
    const r = vm({ recipe: build, body: 'carry_copy; build_app "$WORK"; carry_build "$WORK"' });
    expect([r.done.status, r.why]).toEqual([0, undefined]);
    expect([r.at('app/server.js'), r.at('app/dist/server.js'), r.at('carry/old/server.js'), r.at('carry/old/dist/server.js')]).toEqual(['new\n', 'new\n', 'old\n', 'old\n']);
  });

  it('puts the new tree back and says why when the old one does not build, a step it may do without included', () => {
    const fails = { build: 'grep -q new server.js' };
    for (const recipe of [fails, { ...fails, mayFail: true }]) {
      const r = vm({ recipe, body: 'carry_copy; build_app "$WORK"; carry_build "$WORK"; carrying && echo yes || echo no' });
      expect([r.done.status, r.done.stdout.trim(), r.why, r.at('app/server.js'), r.at('out/.unmade')]).toEqual([0, 'no', 'build', 'new\n', undefined]);
    }
  });

  it('ends the old build at the first step that fails, as the new one ends', () => {
    const steps = [{ dir: '', run: 'grep -q new server.js', env: { A: '1' } }, { dir: '', run: 'echo went on > went-on.txt', env: { A: '1' } }];
    const r = vm({ recipe: { steps }, body: 'carry_copy; image_steps; [[ -e $WORK/went-on.txt ]]; rm "$WORK/went-on.txt"; pkill() { [[ ! -e $WORK/went-on.txt ]] || echo "went on" >> "$LOG"; }; carry_build "$WORK"' });
    expect([r.done.status, r.why, r.at('log')]).toEqual([0, 'build', undefined]);
  });

  it('starts none of it late in the VM\'s time, so the rest of the run keeps its own', () => {
    const r = vm({ recipe: build, uptime: 900, body: 'carry_copy; build_app "$WORK"; carry_build "$WORK"' });
    expect([r.done.status, r.why, r.at('carry/old/server.js'), r.at('app/dist/server.js')]).toEqual([0, 'time', undefined, 'new\n']);
  });

  // start: what start.mjs does in the tree and writes; asked: what the control writes of the old code.
  const ask = (start: string, more = ':', pre = ':') => vm({
    recipe: build,
    stubs: `start_app() { echo "start $* $(cat "$WORK/dist/server.js")" >> "$LOG"; ${start}; }
as_probe() { echo "ask $3 $(cat "$WORK/dist/server.js") $(jq -c '[.control.requests[].path]' "$4")" >> "$LOG"; [[ $3 == baseline ]] && echo '{"answers":{"GET /api/items":{"status":200,"values":"${'a'.repeat(16)}","rows":2}}}' > "$5" || echo '{"answers":{"GET /api/items":{"status":[200,200],"changed":[],"values":"same"}}}' > "$5"; }`,
    body: `carry_copy; build_app "$WORK"; carry_build "$WORK"; ${pre}; carry_old; ${more}`,
  });
  const UP = `echo '{"ready":true,"url":"http://127.0.0.1:3000","port":3000,"attempts":1,"added":[]}' > "$OUT/.start"; [[ $1 != old ]] || { echo '{"needs":[],"added":{}}' > "$2"; echo row > "$WORK/data/rows.txt"; read_before; }`;
  const THEN = 'start_app new "$PAIR/state.json"; cp "$R" "$OUT/live"; carry_new "$OUT/live"; carrying && carry say "$KEPT/old.json" "$KEPT/new.json" "$KEPT/which"';

  it('asks the old code first, stops all of it, and asks the new code on what the old one left', () => {
    const r = ask(UP, THEN);
    expect(r.done.status, r.done.stderr).toBe(0);
    const log = r.at('log')!.split('\n').filter((l) => /^(?:start|ask|systemctl)/.test(l)).map((l) => l.replace(/\S*\/(state\.json)/, '$1'));
    expect(log).toEqual(['start old state.json old', 'ask baseline old ["/api/items"]', 'systemctl stop trimates-app', 'start new state.json new', 'ask compare new ["/api/items"]']);
    expect(r.at('app/data/rows.txt')).toBe('row\n');
    expect(JSON.parse(r.done.stdout)).toEqual({ ready: true, code: ['old', 'new'], answers: { 'GET /api/items': { status: [200, 200], changed: [], values: 'same', rows: 2 } } });
  });

  it('shows nothing when the old code does not start, and still gives the new one the database', () => {
    const r = ask(`echo '{"ready":false}' > "$OUT/.start"; [[ $1 != old ]] || { echo '{"needs":[],"added":{}}' > "$2"; echo row > "$WORK/data/rows.txt"; }`);
    expect([r.done.status, r.why, r.at('app/server.js'), r.at('app/data/rows.txt'), r.at('log')!.includes('ask')]).toEqual([0, 'start', 'new\n', 'row\n', false]);
  });

  it('shows nothing when the new code answers elsewhere, was given other settings, or a tree is not what it is said to be', () => {
    const changed = (now: string) => ask(`${UP}; [[ $1 != new ]] || echo '${now}' > "$OUT/.start"`, THEN.replace(/; carrying.*/, '')).why;
    expect(changed('{"ready":true,"url":"http://127.0.0.1:3001","port":3001,"attempts":1,"added":[]}')).toBe('port');
    expect(changed('{"ready":true,"url":"http://127.0.0.1:3000","port":3000,"attempts":2,"added":["KEY"]}')).toBe('other-settings');
    // Both the same by mistake: they would always agree.
    expect(ask(UP, ':', 'cp "$WORK/server.js" "$PAIR/old/server.js"').why).toBe('not-its-code');
    expect(ask(UP, ':', 'cp "$PAIR/old/server.js" "$WORK/server.js"').why).toBe('not-its-code');
  });

  it('shows nothing when asking the old code wrote something, or that could not be read, and says that it ran', () => {
    const wrote = (line: string, more = ':') => ask(UP, more, `eval "asked_$(declare -f as_probe)"; as_probe() { asked_as_probe "$@"; ${line}; }`);
    const r = wrote('echo kept > "$WORK/data/list.txt"', 'echo "{}" > "$OUT/control.json"; carried_said');
    expect([r.done.status, r.why]).toEqual([0, 'writes']);
    expect(JSON.parse(r.at('out/control.json')!)).toEqual({ carried: { ready: false, needs: 'writes', ran: true } });
    // A cache and a build's output are each tree's own, and reach no other.
    expect(wrote('mkdir -p "$WORK/.next/cache" && echo x > "$WORK/.next/cache/a"; echo x > "$WORK/dist/seen.txt"').why).toBeUndefined();
    expect(wrote('rm "$PAIR/state.json.before"').why).toBe('unread');
  });

  it('takes away what the old code left in the temporary folders, and only that, before the new code starts', () => {
    const setup = 'mkdir -p "${TEMPS[@]}" "$PAIR/../far"; echo x > "$PAIR/../far/keep"; echo x > "${TEMPS[0]}/ours"; command sleep 1.1; carry_copy; build_app "$WORK"; carry_build "$WORK"';
    const r = vm({ recipe: build, stubs: `start_app() { ${UP}; mkdir -p "\${TEMPS[1]}/a/b"; echo x > "\${TEMPS[1]}/a/b/kept"; echo x > "\${TEMPS[0]}/kept"; ln -s "$PAIR/../far" "\${TEMPS[0]}/link"; }\nas_probe() { echo '{"answers":{}}' > "$5"; }`, body: `${setup}; carry_old; find "$PAIR/../temp" "$PAIR/../shm" -mindepth 1 | sed 's/.*temp/temp/'` });
    expect([r.done.status, r.done.stdout.trim(), r.at('far/keep'), r.why]).toEqual([0, 'temp/ours', 'x\n', undefined]);
    const stuck = vm({ recipe: build, stubs: `start_app() { ${UP}; mkdir -p "$TEMPS"; echo x > "$TEMPS/kept"; }\nas_probe() { echo '{"answers":{}}' > "$5"; }\nas_app() { [[ $1 == find ]] || "$@"; }`, body: `carry_copy; build_app "$WORK"; command sleep 1.1; carry_build "$WORK"; carry_old` });
    expect(stuck.why).toBe('left');
  });

  it('shows nothing when something of the old code outlives its stop', () => {
    expect(ask(UP, ':', 'pgrep() { return 0; }').why).toBe('still-running');
  });
});

// start.mjs as it runs, with the VM's programs stood in for on its PATH.
describe('one setup for both starts', () => {
  function start(...how: string[]) {
    const d = temp();
    const bin = join(d, 'bin');
    const log = join(d, 'log');
    put(bin, {
      runuser: `#!/bin/bash\necho "step $*" >> ${log}`,
      systemctl: '#!/bin/bash\n[[ $1 == is-active ]] && echo inactive; exit 0',
      'systemd-run': `#!/bin/bash\necho "app $*" >> ${log}`,
      ss: '#!/bin/bash',
      journalctl: `#!/bin/bash\nif grep -q SHOP_REGION= ${log}; then echo 'Error: gone'; else echo 'Error: Missing required environment variable: SHOP_REGION'; fi`,
    });
    for (const f of readdirSync(bin)) chmodSync(join(bin, f), 0o755);
    put(d, { 'recipe.json': JSON.stringify({ port: 3000, start: 'node server.js', env: {}, migrate: ['migrate it'], seed: ['seed it'] }), 'secrets.json': '[]', 'secrets.json.names': '[]', '.made': '{}', ...(how[0] === 'new' ? { state: how[1]! } : {}) });
    const done = spawnSync(process.execPath, [join(GUEST, 'start.mjs'), join(d, 'recipe.json'), join(d, 'out'), join(d, 'secrets.json'), ...(how.length ? [how[0]!, join(d, 'state')] : [])], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } });
    const at = (f: string) => (existsSync(join(d, f)) ? readFileSync(join(d, f), 'utf8') : undefined);
    return { done, lines: (at('log') ?? '').split('\n').filter(Boolean), state: at('state'), out: JSON.parse(at('out')!) as { needs: string[]; added: string[]; attempts: number } };
  }

  // Asked whether it is up, the old code could keep an answer before anyone had looked.
  it('looks at what is written before the first request of any kind, and only for the old code', () => {
    const main = readFileSync(join(GUEST, 'start.mjs'), 'utf8');
    const answer = main.slice(main.indexOf('export async function answer('));
    expect(answer.indexOf('await first?.()')).toBeGreaterThan(-1);
    expect(answer.indexOf('await first?.()')).toBeLessThan(answer.indexOf('await get(at, p)'));
    expect(main).toContain("['/opt/vmrun/carry.mjs', 'read', recipePath, '/srv/app', `${at}.before`]");
  });

  it('leaves what the old code was set up with, and starts the new one with it at once, with no migration or seed again', () => {
    const plain = start();
    expect([plain.lines.filter((l) => l.startsWith('step')).length, plain.state]).toEqual([2, undefined]);
    const old = start('old');
    expect(old.lines.filter((l) => l.startsWith('step')).map((l) => /(migrate|seed) it/.exec(l)?.[1])).toEqual(['migrate', 'seed']);
    const left = JSON.parse(old.state!) as { needs: string[]; added: Record<string, string> };
    expect(Object.keys(left.added)).toEqual(['SHOP_REGION']);
    const now = start('new', JSON.stringify({ needs: ['the seed (seed it) failed: x'], added: left.added }));
    expect(now.lines.filter((l) => l.startsWith('step'))).toEqual([]);
    expect(now.lines[0]).toContain(`SHOP_REGION=${left.added.SHOP_REGION}`);
    // What the setup lacked, the new code lacks too.
    expect(now.out.needs[0]).toBe('the seed (seed it) failed: x');
  });
});

// The whole way on this computer, with the real control and an app that makes up its ids the first time it starts.
describe('an app with ids of its own making, before a change and after it', () => {
  const app = (list: string) => `
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const keep = (make) => { if (!existsSync('list.json')) writeFileSync('list.json', JSON.stringify(make())); return JSON.parse(readFileSync('list.json', 'utf8')); };
const { randomUUID } = require('node:crypto');
if (!existsSync('db.json')) {
  const people = ['Ada', 'Bo'].map((name) => ({ id: randomUUID(), name }));
  writeFileSync('db.json', JSON.stringify({ people, orders: [3, 5, 8].map((total, i) => ({ id: randomUUID(), by: people[i % 2].id, total })) }));
}
const db = JSON.parse(readFileSync('db.json', 'utf8'));
const s = require('node:http').createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(req.url === '/api/items' ? (${list})() : { ok: true }));
});
s.listen(0, '127.0.0.1', () => writeFileSync(process.argv[2], String(s.address().port)));
`;
  const ONE_BY_ONE = '() => db.orders.map((o) => ({ ...o, name: db.people.find((p) => p.id === o.by).name }))';
  const joined = (then: string) => `() => { const by = new Map(db.people.map((p) => [p.id, p.name])); return db.orders.map((o) => ({ ...o, name: by.get(o.by) }))${then}; }`;
  const judged = (list: string, before = ONE_BY_ONE, values: 'same' | 'other' = 'other') => {
    const r = vm({
      before: { ...BASE, 'server.js': app(before) },
      change: { 'server.js': app(list) },
      stubs: `start_app() { rm -f "$KEPT/port"; (cd "$WORK" && exec ${process.execPath} server.js "$KEPT/port") </dev/null >/dev/null 2>&1 & PID=$!
for _ in $(seq 100); do [[ -s $KEPT/port ]] && break; command sleep 0.1; done
jq -n --argjson p "$(cat "$KEPT/port")" '{ ready: true, url: "http://127.0.0.1:3000", port: $p, attempts: 1, added: [] }' > "$OUT/.start"; [[ $1 != old ]] || { echo '{"needs":[],"added":{}}' > "$2"; read_before; }; }
systemctl() { kill $PID; wait $PID 2>/dev/null || true; }
as_probe() { jq --argjson p "$(cat "$KEPT/port")" '.url = "http://127.0.0.1:\\($p)"' "$4" > "$4.x"; ${process.execPath} ${join(GUEST, 'control.mjs')} "$3" "$4.x" "$5"; }
trap 'kill $PID 2>/dev/null || true' EXIT`,
      body: `carry_copy; carry_build "$WORK"; carry_old; start_app new "$PAIR/state.json"; cp "$R" "$OUT/live"; carry_new "$OUT/live"
echo '{"format":"trimates-control/1","mode":"compare","answers":{}}' > "$OUT/control.json"; carried_said`,
    });
    expect(r.done.status, r.done.stderr).toBe(0);
    const carried = readCarried(r.at('out/control.json'));
    expect(carried, r.why).toMatchObject(before === ONE_BY_ONE ? { ready: true } : { ready: false, ran: true, needs: 'asking it writes' });
    const f = { rule: 'n-plus-one', severity: 'high' as const, file: 'server.js', message: 'm', routes: ['GET /api/items'] };
    return answerOther(f, { 'GET /api/items': { status: [200, 200], changed: [], values } }, carried)?.state;
  };
  it('holds a right edit, and neither a wrong number nor swapped rows', () => {
    expect(judged(joined(''))).toBeUndefined();
    expect(judged(joined('.map((o, i) => (i === 1 ? { ...o, total: o.total + 1 } : o))'))).toBe('broken');
    expect(judged(joined('.reverse()'))).toBe('broken');
  });

  it('is not led on by an answer the old code kept, on which every comparison in that VM agrees', () => {
    const kept = (list: string) => `() => keep(${list})`;
    expect(judged(kept(joined('.map((o, i) => (i === 1 ? { ...o, total: o.total + 1 } : o))')), kept(ONE_BY_ONE), 'same')).toBe('unsure');
  });
});

describe('where it stands in the run', () => {
  const stage = fn('install_stage');
  const run = fn('run_stage');
  it('takes the old files while the history is there, copies before any build, and never opens the wall for the old code', () => {
    const clone = fn('clone');
    expect(clone.indexOf('carry take')).toBeGreaterThan(clone.indexOf('hide.mjs collect'));
    expect(clone.indexOf('carry take')).toBeLessThan(clone.indexOf('rm -rf "$WORK/.git"'));
    const at = ['phase globals', 'phase carry-copy carry_copy', 'phase steps', 'phase siblings', 'phase build', 'phase carry-build carry_build', 'egress_report'].map((s) => stage.indexOf(s));
    expect(at.every((n) => n > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(run.indexOf('phase carry-old carry_old')).toBeGreaterThan(run.indexOf('phase canary canary'));
    expect(run.indexOf('phase carry-new carry_new')).toBeLessThan(run.indexOf('control.mjs "$control_mode"'));
  });

  it('goes back beside the usual comparison, with a reason when nothing was shown', () => {
    const lines = run.split('\n').filter((l) => l.includes('.carried'));
    const d = temp();
    mkdirSync(join(d, 'p'));
    writeFileSync(join(d, 'p/control.json'), '{"format":"trimates-control/1","mode":"compare","answers":{}}');
    writeFileSync(join(d, '.not-carried'), 'schema\n');
    const go = spawnSync('bash', ['-c', `set -euo pipefail; OUT=${d}; KEPT=${d}/none; cp ${d}/p/control.json ${d}/control.json\nrecipe() { echo true; }\n${fn('carrying')}\n${fn('not_carried')}\n${fn('carried_said')}\ncarried_said`], { encoding: 'utf8' });
    expect(go.status, go.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(d, 'control.json'), 'utf8'))).toEqual({ format: 'trimates-control/1', mode: 'compare', answers: {}, carried: { ready: false, needs: 'schema', ran: false } });
    expect(lines.length + Number(run.includes('carried_said'))).toBeGreaterThan(0);
  });

  it('takes only a commit and plain GET routes in the recipe, beside a comparison', () => {
    const rule = fn('valid_recipe').split('\n').find((l) => l.includes('.carry == null'))!;
    const ok = (carried: unknown, mode = 'compare') => spawnSync('jq', ['-e', rule.replace(/^\s*and /, '')], { input: JSON.stringify({ carry: carried, control: { mode } }), encoding: 'utf8' }).status === 0;
    const sha = 'a'.repeat(40);
    expect([ok({ sha, routes: ['GET /a'] }), ok({ sha, routes: ['GET /a'] }, 'baseline'), ok({ sha: 'HEAD', routes: ['GET /a'] }), ok({ sha, routes: ['POST /a'] }), ok({ sha, routes: [] })]).toEqual([true, false, false, false, false]);
  });

  it('is put into the VM with the other scripts', () => {
    const launch = readFileSync(join(GUEST, '..', 'host', 'launch.sh'), 'utf8');
    expect(launch).toContain('guest install -m 0644 /opt/vmrun/in/carry.mjs /opt/vmrun/carry.mjs\n');
    expect(launch).toContain('limactl copy "$here/../guest/carry.mjs" "$name:/opt/vmrun/in/carry.mjs"');
  });
});
