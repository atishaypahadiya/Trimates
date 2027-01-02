import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const GUEST = fileURLToPath(new URL('../../vmrun/guest/', import.meta.url));
const guest = readFileSync(join(GUEST, 'guest.sh'), 'utf8');
const fn = (name: string) => guest.match(new RegExp(`^${name}\\(\\) (?:\\{\\n(?:.*\\n)*?\\}$|\\{ .*\\}$)`, 'm'))![0];
const TRIES = join(GUEST, 'tries.mjs');

type Files = Record<string, string>;
type Try = { path: string; content: string | null }[];
function vm(o: { files: Files; tries: Try[]; recipe?: Record<string, unknown>; start?: string; held?: string; built?: string }) {
  const root = mkdtempSync(join(tmpdir(), 'tries-'));
  const work = join(root, 'app');
  for (const [path, text] of Object.entries(o.files)) {
    mkdirSync(dirname(join(work, path)), { recursive: true });
    writeFileSync(join(work, path), text);
  }
  mkdirSync(join(root, 'out'));
  writeFileSync(join(root, 'recipe.json'), JSON.stringify({ port: 3000, hold: 60, tries: o.tries, ...o.recipe }));
  const script = `set -euo pipefail
WORK=${work}; OUT=${root}/out; R=${root}/recipe.json; TRIES=${root}/tries; APP_USER=me; HEAP=A=1; LOG=${root}/log
recipe() { jq -r "$1" "$R"; }
sleep() { :; }
as_app() { "$@"; }
app_env() { printf 'A=1\\0'; }
pkill() { :; }
pgrep() { return 1; }
systemctl() { echo "systemctl $*" >> "$LOG"; }
install() { mkdir -p "$(eval echo "\\\${$#}")"; }
building() { shift 3; "$@"; }
tries_node() { ${process.execPath} ${TRIES} "$@"; }
start_app() { echo "start $1 $(cat "$WORK"/dist/* 2>/dev/null)" >> "$LOG"; ${o.start ?? `echo '{"ready":true,"port":3000}' > "$OUT/.start"`}; }
stay_up() { echo "held $(cat "$WORK"/dist/* 2>/dev/null)" >> "$LOG"; ${o.held ?? ':'}; }
${['tries_take', 'try_build', 'app_down', 'try_edits', 'old_build', 'image_steps', 'build_or_go_on', 'build_app'].map(fn).join('\n')}
echo '{"ready":true,"port":3000,"first":true}' > "$OUT/.start"
tries_take
${o.built ?? '[[ $(recipe \'.build // ""\') == "" ]] || build_app "$WORK"'}
try_edits "$WORK"`;
  const done = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
  const at = (f: string) => (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : undefined);
  return { done, at, root, log: (at('log') ?? '').split('\n').filter((l) => l && !l.startsWith('systemctl')), tries: JSON.parse(at('out/.tries') ?? 'null') as unknown };
}
const build = { build: 'mkdir -p dist && cat a.css b.css > dist/all' };
const files = { 'a.css': 'a0 ', 'b.css': 'b0' };
const one = (path: string, content: string | null): Try => [{ path, content }];

describe('design edits tried one after the other in one VM', () => {
  it('builds and starts each alone, on the files as they were before any', () => {
    const r = vm({ files, recipe: build, tries: [one('a.css', 'a1 '), one('b.css', 'b1')] });
    expect(r.done.stderr).toBe('');
    expect(r.log).toEqual(['start new a1 b0', 'held a1 b0', 'start new a0 b1', 'held a0 b1']);
    expect(r.tries).toEqual({ whole: null, each: ['up', 'up'] });
    // What the run says of the start is what it was without any.
    expect(JSON.parse(r.at('out/.start')!)).toHaveProperty('first', true);
  });

  it('puts back a file an edit made or took away', () => {
    const r = vm({ files: { ...files, 'c.css': 'c0' }, recipe: { build: 'mkdir -p dist && cat *.css > dist/all' }, tries: [one('c.css', null), one('new/d.css', 'd1'), one('a.css', 'a1 ')] });
    expect(r.log.filter((l) => l.startsWith('held'))).toEqual(['held a0 b0', 'held a0 b0c0', 'held a1 b0c0']);
    expect(r.at('app/new/d.css')).toBeUndefined();
  });

  it('says which did not build or start, and goes on with the next', () => {
    const r = vm({ files, recipe: { build: `grep -q a0 a.css && ${build.build}` }, tries: [one('a.css', 'a1'), one('b.css', 'bad'), one('b.css', 'b1')], start: `grep -q bad "$WORK/b.css" && echo '{"ready":false}' > "$OUT/.start" || echo '{"ready":true,"port":3000}' > "$OUT/.start"` });
    expect(r.tries).toEqual({ whole: null, each: ['unbuilt', 'unstarted', 'up'] });
    expect(r.done.stderr).toBe('guest: stage down\nguest: stage down\n');
  });

  it('blames no edit where the app does not build again without one either', () => {
    const r = vm({ files, recipe: { build: '[[ ! -e dist ]] && mkdir dist' }, tries: [one('a.css', 'a1'), one('b.css', 'b1')] });
    expect([r.done.status, r.tries, r.log]).toEqual([0, { whole: 'build', each: [] }, []]);
  });

  it('tries nothing on top of a file that is not again what it was', () => {
    const r = vm({ files, recipe: build, tries: [one('a.css', 'a1'), one('b.css', 'b1')], held: 'rm "$WORK/a.css"; mkdir "$WORK/a.css"' });
    expect([r.done.status, r.tries]).toEqual([0, { whole: 'files', each: ['up'] }]);
    const changed = vm({ files, recipe: build, tries: [one('a.css', 'a1'), one('b.css', 'b1')], held: `jq -c '.["a.css"].text = "eA=="' "$TRIES/first.json" > "$TRIES/x" && mv "$TRIES/x" "$TRIES/first.json"` });
    expect(changed.tries).toEqual({ whole: 'files', each: ['up'] });
  });

  it('writes through no link', () => {
    const r = vm({ files, recipe: build, tries: [one('a.css', 'a1')], built: 'rm "$WORK/a.css"; ln -s "$OUT/away" "$WORK/a.css"' });
    expect([r.tries, r.at('out/away')]).toEqual([{ whole: 'files', each: [] }, undefined]);
  });

  it('only starts an app that has no build', () => {
    const r = vm({ files, tries: [one('a.css', 'a1')] });
    expect([r.tries, r.log]).toEqual([{ whole: null, each: ['up'] }, ['start new ', 'held ']]);
  });

  it('opens no wall for it, asks the security check nothing there, and prints nothing a build says', () => {
    expect([fn('tries_take'), fn('try_build'), fn('try_edits')].join('\n')).not.toMatch(/wall_|nft|squid|network/);
    expect(fn('try_build')).toContain('( set -e; old_build "$1" ) >/dev/null 2>&1');
    const run = fn('run_stage');
    expect(run.indexOf('wall_run')).toBeLessThan(run.indexOf('try_edits'));
    expect(run).toContain('if [[ $ready == true && $sorting != true ]]; then\n    # The only line');
    const install = fn('install_stage');
    expect(install.indexOf('tries_take')).toBeLessThan(install.indexOf('phase build '));
    const launch = readFileSync(join(GUEST, '..', 'host', 'launch.sh'), 'utf8');
    expect(launch).toContain('guest install -m 0644 /opt/vmrun/in/tries.mjs /opt/vmrun/tries.mjs\n');
    expect(launch).toContain('limactl copy "$here/../guest/tries.mjs" "$name:/opt/vmrun/in/tries.mjs"');
  });

  it('takes only plain paths inside the project, and no try beside a check or a probe of its own', () => {
    const valid = (over: Record<string, unknown>) => {
      const root = mkdtempSync(join(tmpdir(), 'tries-'));
      writeFileSync(join(root, 'r.json'), JSON.stringify({ sha: 'a'.repeat(40), port: 3000, probe: ['x'], hold: 60, tries: [one('app/[id]/(x)/page.tsx', 'x')], ...over }));
      return spawnSync('bash', ['-c', `set -euo pipefail; R=${root}/r.json\n${fn('valid_recipe')}\nvalid_recipe`]).status;
    };
    expect(valid({})).toBe(0);
    for (const path of ['../x', '/etc/x', 'a/../b', '', '.git/config', 'a\nb']) expect(valid({ tries: [one(path, 'x')] })).toBe(2);
    for (const over of [{ hold: undefined }, { tries: [] }, { tries: Array(11).fill(one('a', 'x')) }, { checks: [{ dir: '', run: 'x' }] }, { control: { mode: 'baseline', requests: [] } }]) expect(valid(over)).toBe(2);
  });
});
