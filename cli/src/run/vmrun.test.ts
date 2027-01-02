import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { VM_SIZE } from '../tools/run.js';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { unmadeSaid } from '../../vmrun/guest/start.mjs';
import { SHAPE } from './env-shape.js';
import { BUN_PINNED, NODE_PINNED } from './node-major.js';

const VMRUN = join(import.meta.dirname, '..', '..', 'vmrun');
const read = (path: string) => readFileSync(join(VMRUN, path), 'utf8');

// The VM is where the project's own code runs; these settings are what keep it from the Mac.
describe("the proving VM's settings", () => {
  const lima = read('host/lima.yaml');

  it('mounts nothing of the Mac, forwards no port, and passes in no key or agent', () => {
    expect(lima).toMatch(/^mounts: \[\]$/m);
    expect(lima).toMatch(/^portForwards:\n {2}- guestPortRange: \[1, 65535\]\n(?: {4}.*\n)*? {4}ignore: true$/m);
    expect(lima).toMatch(/^ssh:\n(?: {2}.*\n)*? {2}forwardAgent: false$/m);
    expect(lima).toMatch(/^ssh:\n(?: {2}.*\n)*? {2}loadDotSSHPubKeys: false$/m);
    expect(lima).toMatch(/^containerd:\n {2}system: false\n {2}user: false$/m);
    expect(lima).toMatch(/^propagateProxyEnv: false$/m);
    expect(lima).toMatch(/^hostResolver:\n {2}enabled: false$/m);
  });

  it('refuses a site outright, whichever rule refuses it, so a download the project can do without is passed over', () => {
    const guest = read('guest/guest.sh');
    const last = [...guest.matchAll(/echo 'http_access deny ([^']+)'/g)].map((m) => m[1]!.split(' ').at(-1)!.replace(/^!/, ''));
    const outright = /for by in ([\w ]+); do echo "deny_info 407:ERR_ACCESS_DENIED \$by"; done/.exec(guest)?.[1]?.split(' ') ?? [];
    expect(last.length).toBeGreaterThan(5);
    expect([...new Set(last)].filter((acl) => !outright.includes(acl))).toEqual([]);
  });

  it("lets the proxy reach no private address, by name or by its answer, and fills the probe's arguments without a script", () => {
    const guest = read('guest/guest.sh');
    expect(guest).toMatch(/http_access deny !allowed'\n(?:.*\n)*? *echo 'http_access deny to_private'/);
    expect(guest).toMatch(/meta skuid "proxy" ip daddr \{[^}]*192\.168\.0\.0\/16[^}]*\} th dport != 53 drop\n.*meta skuid "proxy" meta nfproto ipv6 drop\n.*meta skuid "proxy" accept/);
    expect(guest).not.toMatch(/sed -e "s\|\{dir\}/);
    expect(guest).toMatch(/^valid_recipe\ncase \$stage in$/m);
  });

  it("reads what the app ships as the app's user, from its standard output, and brings it back under the same cap", () => {
    const guest = read('guest/guest.sh');
    const reader = guest.match(/^shipped_addresses\(\) \{\n(?:.*\n)*?\}$/m)![0];
    // Root never opens the project's files: the reader runs as the app's user, and root only reads its answer.
    expect(reader).toMatch(/as_app timeout --kill-after=10 180 \/usr\/local\/bin\/node \/opt\/vmrun\/addresses\.mjs "\$app" - /);
    expect(reader.match(/\/opt\/vmrun\/addresses\.mjs/g)).toHaveLength(1);
    expect(guest.indexOf('phase addresses shipped_addresses')).toBeLessThan(guest.indexOf('egress_report\n}'));
    const launch = read('host/launch.sh');
    expect(launch).toMatch(/^guest install -m 0644 \/opt\/vmrun\/in\/addresses\.mjs \/opt\/vmrun\/addresses\.mjs$/m);
    expect(launch).toMatch(/^for f in run\.json probe\.json egress\.json control\.json addresses\.json plans\.json count\.json accounts\.json last\.json; do$/m);
  });

  it('asks the writes nothing could follow after all else that asks the app, in a call of their own, and only where some are left', () => {
    const guest = read('guest/guest.sh');
    expect(guest).toContain('args+=(--in-copy "$word" --unfollowed-writes leave)');
    expect(guest).toContain('late+=(--in-copy "$word" --unfollowed-writes only)');
    const at = guest.indexOf('/opt/vmrun/tool/"${late[@]}"');
    for (const before of ['/opt/vmrun/tool/"${args[@]}"', '/opt/vmrun/control.mjs more', '/opt/vmrun/control.mjs sizes', '/opt/vmrun/count.mjs "$live.own"']) expect(guest.indexOf(before)).toBeLessThan(at);
    expect(at).toBeLessThan(guest.indexOf('systemctl stop trimates-app 2>/dev/null || true\n  # They judge a fix'));
    // The reason Kerckhoffs gives such a row, word for word, here and where the two reports are joined.
    const why = 'so a write to it is asked last, after everything else';
    expect(guest).toContain(why);
    expect(readFileSync(new URL('../../../packages/kerckhoffs/checks/live.js', import.meta.url), 'utf8')).toContain(why);
    expect(readFileSync(new URL('./last-writes.ts', import.meta.url), 'utf8')).toContain(why);
    expect(guest).toContain('hidden_json /srv/probe/last.json "$OUT/last.json"');
  });

  it('tries claims last, as the probe’s user, when the outside is long shut, and never beside a fix', () => {
    const guest = read('guest/guest.sh');
    expect(guest).toMatch(/as_probe 540 \/opt\/vmrun\/plan\.mjs "\$live\.own" \/srv\/probe\/plans\.json/);
    expect(guest.match(/plan\.mjs/g)).toHaveLength(1);
    expect(guest.indexOf('/opt/vmrun/plan.mjs')).toBeGreaterThan(guest.indexOf('/opt/vmrun/control.mjs more'));
    // What the app was given is the probe's alone to read, and gone after.
    expect(guest).toContain('chown "$PROBE_USER" "$live.own" && chmod 0400 "$live.own"');
    expect(guest).toMatch(/^ +rm -f "\$live\.own"$/m);
    expect(guest).toMatch(/hidden_json \/srv\/probe\/plans\.json "\$OUT\/plans\.json"/);
    const check = guest.match(/^valid_recipe\(\) \{\n(?:.*\n)*?\}$/m)![0];
    expect(check).toContain('.plans == null or (.control == null and ((.checks // []) | length) == 0');
    // The catcher of the app's mail runs as a user of its own, and only in a copy whose recipe asks for it.
    expect(guest).toContain(`if [[ $(jq -r '.mail == true' "$R") == true ]]; then useradd --system --no-create-home --shell /usr/sbin/nologin postbox; fi`);
    expect(check).toContain('(.mail == null or .mail == true)');
    // Who reaches that socket can stop and start the app: the program that sends the plans, and never the app.
    expect(guest).toContain('install -d -o root -g "$PROBE_USER" -m 2750 /run/trimates');
    expect(guest).toMatch(/restart\.mjs "\$live" "\$OUT\/\.env-used" \/run\/trimates\/again <\/dev\/null >\/dev\/null 2>&1 &/);
    for (const f of ['accounts', 'count', 'plan', 'restart', 'files', 'socket', 'mail']) expect(read('host/launch.sh')).toContain(`guest install -m 0644 /opt/vmrun/in/${f}.mjs /opt/vmrun/${f}.mjs\n`);
  });

  it("has Node's own fetch go through the proxy too, as corepack's download of pnpm does", () => {
    const asApp = read('guest/guest.sh').match(/^as_app\(\) \{\n(?:.*\n)*?\}$/m)![0];
    expect(asApp).toContain('NODE_USE_ENV_PROXY=1');
    // Node 22 warns of that setting on every start, and node-gyp takes a word on stderr for a build that failed.
    expect(asApp).toContain('NODE_NO_WARNINGS=1');
    // Yarn 4 reads only its own proxy settings; without them it waits at the wall until the install times out.
    expect(asApp).toContain('YARN_HTTP_PROXY="$PROXY" YARN_HTTPS_PROXY="$PROXY"');
    // node-gyp builds a native module against Node's own headers, which the pinned tarball brings, instead of
    // fetching them from nodejs.org, which the wall refuses (rackpad, sonicjs, lurker).
    expect(asApp).toContain('npm_config_nodedir=/usr/local');
  });

  it('makes its swap as root before anything else, closed to others from the start, and goes on without it when it cannot', () => {
    const guest = read('guest/guest.sh');
    expect(guest).toContain('phase swap add_swap; phase provision provision ;;');
    const fn = guest.match(/^add_swap\(\) \{\n(?:.*\n)*?\}$/m)![0];
    const dir = mkdtempSync(join(tmpdir(), 'trimates-swap-'));
    const swap = join(dir, 'swap');
    const add = (fails = '') => {
      const tools = ['fallocate', 'mkswap', 'swapon'].map((t) => `${t}() { echo "${t} $* $(ls -l "$SWAP" | cut -c1-10)" >&2; ${t === fails ? 'return 1' : 'true'}; }`).join('\n');
      return spawnSync('bash', ['-c', `set -euo pipefail\nSWAP=${swap}\n${tools}\n${fn}\nadd_swap\n[[ -e $SWAP ]] && echo made || echo none`], { encoding: 'utf8' });
    };
    expect(add()).toMatchObject({ status: 0, stdout: 'made\n', stderr: `fallocate -l 4G ${swap} -rw-------\nmkswap ${swap} -rw-------\nswapon ${swap} -rw-------\n` });
    for (const tool of ['fallocate', 'mkswap', 'swapon']) {
      const r = add(tool);
      expect(r).toMatchObject({ status: 0, stdout: 'none\n' });
      expect(r.stderr).toContain('no swap could be made');
    }
    rmSync(dir, { recursive: true });
    // The disk the VM is given, and what must be free on the Mac, are as they were.
    expect(read('host/lima.yaml')).toMatch(/^disk: "20GiB"$/m);
    expect(read('host/shared-machine.sh')).toContain('VMRUN_MIN_FREE_GIB:-15');
  });

  it("puts pnpm and yarn on every script's path at provision, before any project code and as root's", () => {
    const provision = read('guest/guest.sh').match(/^provision\(\) \{\n(?:.*\n)*?\}$/m)![0];
    const at = provision.indexOf('corepack enable --install-directory /usr/local/bin pnpm yarn');
    expect(at).toBeGreaterThan(provision.indexOf('tar -xJf /opt/vmrun/tools/node.tar.xz'));
    expect(at).toBeLessThan(provision.indexOf('chown -R root:root /usr/local'));
  });

  it('runs the Node major the recipe asks for, only one pinned by digest, and brings corepack where that Node has none', () => {
    const guest = read('guest/guest.sh');
    for (const [major, v] of NODE_PINNED) {
      const rows = guest.match(new RegExp(`^ {4}(?:aarch64|x86_64)/${major}\\) node_arch=\\w+; NODE_VERSION=${v.join('\\.')}; NODE_SHA=[0-9a-f]{64} ;;$`, 'gm'));
      expect(rows).toHaveLength(2);
    }
    expect(guest).toContain(`(.node == null or ${NODE_PINNED.map(([m]) => `.node == "${m}"`).join(' or ')})`);
    const provision = guest.match(/^provision\(\) \{\n(?:.*\n)*?\}$/m)![0];
    const corepack = provision.indexOf('fetch https://registry.npmjs.org/corepack/-/corepack-0.37.0.tgz 6d6d915f2ff791d251248003ba839842735be525adec278f7058755c51f5ef60');
    expect(corepack).toBeGreaterThan(provision.indexOf('tar -xJf /opt/vmrun/tools/node.tar.xz'));
    expect(corepack).toBeLessThan(provision.indexOf('corepack enable'));
    // Node 26 for Linux does not load without libatomic (twenty, relay 006).
    expect(provision.indexOf(' libatomic1 make g++ >/dev/null')).toBeGreaterThan(-1);
    expect(provision.indexOf(' libatomic1 make g++ >/dev/null')).toBeLessThan(provision.indexOf('tar -xJf /opt/vmrun/tools/node.tar.xz'));
  });

  it("hands the build the app's env whole, a value with spaces or a * included, and refuses a value with a NUL", () => {
    const guest = read('guest/guest.sh');
    expect(guest).not.toMatch(/env \$\(app_env\)/);
    // The build, a Dockerfile's steps, the workspace's packages built before it, the reader of what the app ships, and the project's own checks.
    expect(guest.match(/while IFS= read -r -d '' e; do envs\+=\("\$e"\); done < <\(app_env\)/g)).toHaveLength(5);
    const appEnv = `${guest.match(/^made_env\(\) \{.*\}$/m)![0]}\n${guest.match(/^app_env\(\) \{.*\}$/m)![0]}`;
    const dir = mkdtempSync(join(tmpdir(), 'trimates-appenv-'));
    const recipe = join(dir, 'recipe.json');
    // rackpad's OIDC_SCOPES split into words, and env ran "profile" as the build.
    writeFileSync(recipe, JSON.stringify({ env: { OIDC_SCOPES: 'openid profile email', GLOB: '*', EQ: 'a=b c' } }));
    // The values made for the recipe's forms, written once before the build, reach the build as the app's own.
    writeFileSync(join(dir, '.made'), JSON.stringify({ ENCRYPTION_KEY: 'ab'.repeat(32) }));
    const script = `R=${recipe}; OUT=${dir}; ${appEnv}\nenvs=(); while IFS= read -r -d '' e; do envs+=("$e"); done < <(app_env)\ncd ${dir} && env -i "\${envs[@]}" /bin/sh -c 'printf "%s\\n" "$OIDC_SCOPES" "$GLOB" "$EQ" "$ENCRYPTION_KEY"'`;
    const out = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
    expect(out.stdout).toBe(`openid profile email\n*\na=b c\n${'ab'.repeat(32)}\n`);
    const check = guest.match(/^valid_recipe\(\) \{\n(?:.*\n)*?\}$/m)![0];
    expect(check).toContain('(test("\\u0000") | not)');
    expect(check).toContain('test("^[A-Za-z_][A-Za-z0-9_]{0,127}$")');
    // A shape is one of the forms start.mjs makes, never a value.
    expect(check).toContain('and (.shapes | forms) and (.spareShapes | forms)');
    expect(check).toContain(`test("${SHAPE.source.replaceAll('(?:', '(').replaceAll('\\d', '[0-9]')}")`);
  });

  it('starts the app though a step it may do without fails, and says so', () => {
    const fn = /^build_or_go_on\(\) \{\n[\s\S]*?^\}/m.exec(read('guest/guest.sh'))![0];
    const out = mkdtempSync(join(tmpdir(), 'unmade-'));
    const go = (build: string) => spawnSync('bash', ['-c', `set -euo pipefail\nOUT=${out}; HEAP=A=1\nbuilding() { shift 3; "$@"; }\nrecipe() { echo '${build}'; }\n${fn}\nbuild_or_go_on ${out} B=2\n[[ -e $OUT/.unmade ]] && echo unmade || echo made`], { encoding: 'utf8' });
    expect(go('true').stdout).toBe('made\n');
    const failed = go('false');
    expect(failed).toMatchObject({ status: 0, stdout: 'unmade\n' });
    expect(failed.stderr).toContain('started without it');
    expect(unmadeSaid({ build: 'npm run gen' }, '1')).toBe('npm run gen failed in the VM, so what it makes is missing');
    expect(unmadeSaid({ build: 'npm run gen' }, '')).toBeUndefined();
    rmSync(out, { recursive: true });
  });

  it('gives the probe the memory a build gets, which a large project needs too', () => {
    const probe = read('guest/guest.sh').split('\n').filter((l) => l.includes('/opt/vmrun/tool/"${args[@]}"'));
    expect(probe).toHaveLength(1);
    expect(probe[0]).toContain('PATH=/usr/local/bin:/usr/bin:/bin "$HEAP" /usr/local/bin/node');
  });

  it('builds without the mode the app is started in', () => {
    const builds = read('guest/guest.sh').split('\n').filter((l) => /\$\(recipe \.(?:addresses\.)?build\)/.test(l));
    expect(builds).toHaveLength(3);
    for (const l of builds) expect(l).toMatch(/"\$(?:\{envs\[@\]\}|@)" env -u NODE_ENV bash -c/);
  });

  it('copies a settings file from its example only where there is none, and builds the packages an app loads built', () => {
    const guest = read('guest/guest.sh');
    const fn = (name: string) => guest.match(new RegExp(`^${name}\\(\\) \\{\\n(?:.*\\n)*?\\}$`, 'm'))![0];
    const work = mkdtempSync(join(tmpdir(), 'trimates-siblings-'));
    spawnSync('mkdir', ['-p', join(work, 'packages/a'), join(work, 'packages/b/dist'), join(work, 'packages/c')]);
    writeFileSync(join(work, 'wrangler.example.toml'), 'name = "g"\n');
    writeFileSync(join(work, 'have.json.example'), 'example');
    writeFileSync(join(work, 'have.json'), 'its own');
    writeFileSync(join(work, 'packages/b/dist/index.js'), 'built');
    symlinkSync('/nowhere/there', join(work, 'link.json'));
    const r = join(work, 'recipe.json');
    writeFileSync(r, JSON.stringify({
      examples: [{ from: 'wrangler.example.toml', to: 'wrangler.toml' }, { from: 'have.json.example', to: 'have.json' }, { from: 'have.json.example', to: 'link.json' }],
      envFiles: ['.env', 'have.json'],
      siblings: [
        { dir: 'packages/c', makes: 'dist/index.js', run: 'exit 3' },
        { dir: 'packages/b', makes: 'dist/index.js', run: 'echo again > dist/index.js' },
        { dir: 'packages/a', makes: 'dist/index.js', run: 'cat; mkdir dist && echo "$WORD $NODE_OPTIONS" > dist/index.js' },
        // The repository's root: its folder has no name.
        { dir: '', makes: 'gen/client', run: 'mkdir -p gen/client && echo root > gen/client/a.js' },
      ],
    }));
    const script = `set -euo pipefail; R=${r}; WORK=${work}\nrecipe() { jq -r "$1" "$R"; }\napp_env() { printf 'WORD=two words\\0'; }\nas_app() { "$@"; }\nbuilding() { "$@"; }\ntimeout() { shift 2; "$@"; }\n${fn('example_settings')}\n${guest.match(/^HEAP=.*$/m)![0]}\n${fn('build_siblings')}\nexample_settings\nbuild_siblings`;
    const done = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
    expect([done.status, done.stderr]).toEqual([0, 'guest: packages/c did not build\n']);
    expect([readFileSync(join(work, '.env'), 'utf8'), readFileSync(join(work, 'have.json'), 'utf8')]).toEqual(['', 'its own']);
    const has = (f: string) => readFileSync(join(work, f), 'utf8').trim();
    expect([has('wrangler.toml'), has('have.json'), has('packages/b/dist/index.js'), has('packages/a/dist/index.js'), has('gen/client/a.js')]).toEqual(['name = "g"', 'its own', 'built', 'two words --max-old-space-size=3072', 'root']);
    expect(existsSync('/nowhere/there')).toBe(false);
  });

  it('takes Bun from its own release, at the version the question names, by its digest, and only for an app that asks', () => {
    const provision = read('guest/guest.sh').match(/^provision\(\) \{\n(?:.*\n)*?\}$/m)![0];
    const part = provision.match(/^ {2}if \[\[ \$\(jq -r '\.bun == true' "\$R"\) == true \]\]; then\n([\s\S]*?)\n {2}fi$/m)![1]!;
    expect(part).toContain(`fetch "https://github.com/oven-sh/bun/releases/download/bun-v${BUN_PINNED}/$bun.zip" "$BUN_SHA"`);
    expect(part.match(/BUN_SHA=[0-9a-f]{64}\b/g)).toHaveLength(2);
    expect(provision.match(/\bbun\.zip|oven-sh/g)!.length).toBe(part.match(/\bbun\.zip|oven-sh/g)!.length);
  });

  // Relay 013: the project's own checks, run in the VM as GitHub runs a step, with only whether each passed sent back.
  it("runs each of the project's checks in its folder with the app's env, and sends back only whether it ran and passed", () => {
    const guest = read('guest/guest.sh');
    const fn = guest.match(/^project_checks\(\) \{\n(?:.*\n)*?\}$/m)![0];
    const work = mkdtempSync(join(tmpdir(), 'trimates-checks-work-'));
    const out = mkdtempSync(join(tmpdir(), 'trimates-checks-out-'));
    const scripts = mkdtempSync(join(tmpdir(), 'trimates-checks-sh-'));
    spawnSync('mkdir', ['-p', join(work, 'apps/web')]);
    const go = (checks: { dir: string; run: string }[], budget: number) => {
      const r = join(out, 'recipe.json');
      writeFileSync(r, JSON.stringify({ checks, checksBudget: budget }));
      // Root's parts stand in: the app's user is this one, and its folder for the scripts a temporary one.
      // The VM's Ubuntu has timeout; not every macOS does, GitHub's among them.
      const body = fn.replaceAll('/opt/vmrun/checks', scripts).replace(/^\s*install -d .*$/m, '');
      const script = `R=${r}; OUT=${out}; WORK=${work}; APP_USER=nobody\nrecipe() { jq -r "$1" "$R"; }\napp_env() { printf 'SECRET=s3cret\\0'; }\nas_app() { "$@"; }\nbuilding() { "$@"; }\ntimeout() { shift 2; "$@"; }\npkill() { :; }\n${body}\nproject_checks\ncat "$OUT/.checks"`;
      const done = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
      return done.stdout.trim().split('\n').map((l) => { const { s: _s, ...x } = JSON.parse(l) as Record<string, unknown>; return x; });
    };
    expect(go([{ dir: '', run: 'true' }, { dir: 'apps/web', run: 'test "$SECRET" = s3cret\necho "$SECRET"\npwd > where.txt' }, { dir: '', run: 'false\ntrue' }], 600)).toEqual([
      { index: 0, ran: true, passed: true, timedOut: false },
      { index: 1, ran: true, passed: true, timedOut: false },
      { index: 2, ran: true, passed: false, timedOut: false },
    ]);
    expect(readFileSync(join(work, 'apps/web/where.txt'), 'utf8').trim()).toMatch(/apps\/web$/);
    // What a check prints never reaches what the VM sends back.
    expect(readFileSync(join(out, '.checks'), 'utf8')).not.toContain('s3cret');
    expect(go([{ dir: '', run: 'true' }], 1)).toEqual([{ index: 0, ran: false }]);
    // A check's folder is one in the checkout, and its run a bounded string, or the recipe is refused.
    const check = guest.match(/^valid_recipe\(\) \{\n(?:.*\n)*?\}$/m)![0];
    expect(check).toContain('(.checks == null or (.checks | type == "array" and length <= 20 and all((.dir | folder)');
    expect(guest).toMatch(/systemctl stop trimates-app 2>\/dev\/null \|\| true\n(?: {2}#.*\n)* {2}if \[\[ \$ready == true && \$\(recipe '\(\.checks \/\/ \[\]\) \| length'\) -gt 0 \]\]; then phase checks project_checks; fi/);
  });

  // GPT review of e36bf4f6, finding 2.
  it("hides the project's secrets inside the VM in all it sends back as text, and the app's log only when it did not start and a model will read it", () => {
    const guest = read('guest/guest.sh');
    // Collected while the env files and the history are still there, before any project code runs.
    const clone = guest.match(/^clone\(\) \{\n(?:.*\n)*?\}$/m)![0];
    expect(clone.indexOf('hide.mjs collect "$WORK" "$R" "$SECRETS"')).toBeGreaterThan(clone.indexOf('checkout -q --detach'));
    expect(clone.indexOf('hide.mjs collect')).toBeLessThan(clone.indexOf('.env-removed'));
    expect(guest).toMatch(/^ {2}install\) install_stage 2>&1 \| hidden_lines ;;\n {2}run\) run_stage 2>&1 \| hidden_lines ;;$/m);
    expect(guest).toContain('hidden_json /srv/probe/report.json "$OUT/probe.json"');
    expect(guest).not.toMatch(/cp \/srv\/probe\/report\.json/);
    const logs = guest.split('\n').filter((l) => l.includes('journalctl'));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/^ {2}if \[\[ \$ready != true && \$\(recipe '\.log == true'\) == true \]\]; then journalctl [^|]*\| tail -c 65536 \| hidden_lines \| tail -c 32768 \| iconv -c -f utf-8 -t utf-8 > "\$OUT\/\.applog" \|\| : > "\$OUT\/\.applog"; else : > "\$OUT\/\.applog"; fi$/);
    expect(guest).toContain('hide.mjs listener "$SECRETS"');
    expect(guest).toContain('start.mjs "$R" "$OUT/.start" "$SECRETS"');
    expect(read('guest/start.mjs')).not.toMatch(/\blog:/);
    expect(read('host/launch.sh')).toMatch(/^guest install -m 0644 \/opt\/vmrun\/in\/hide\.mjs \/opt\/vmrun\/hide\.mjs$/m);
  });

  it('makes the VM the size the run question says it costs', () => {
    expect(read('host/launch.sh')).toMatch(/^bundle='' recipe='' tool='' out='' cpus=2 memory=4 keep=false$/m);
    expect(VM_SIZE).toBe('2 CPUs and 4 GiB');
  });

  it('boots a pinned image, each by its digest', () => {
    const images = [...lima.matchAll(/- location: "(.+)"\n {4}arch: (\w+)\n {4}digest: "sha256:([0-9a-f]{64})"/g)];
    expect(images.map((m) => m[2])).toEqual(['aarch64', 'x86_64']);
    for (const m of images) expect(m[1]).toMatch(/\/releases\/noble\/release-\d{8}\//);
  });

  it('checks the VM for mounts and listeners before any project code goes in, and deletes it after', () => {
    const launch = read('host/launch.sh');
    const at = (s: string) => launch.indexOf(s);
    expect(at('/proc/mounts')).toBeGreaterThan(-1);
    expect(at('-sTCP:LISTEN')).toBeGreaterThan(-1);
    expect(at('/proc/mounts')).toBeLessThan(at('repo.bundle"'));
    expect(at('-sTCP:LISTEN')).toBeLessThan(at('repo.bundle"'));
    expect(launch).toMatch(/trap cleanup EXIT/);
    expect(launch).toMatch(/limactl delete -f "\$name"/);
  });

  // grep -q left at the first match, limactl died of the closed pipe while it listed a second VM, and pipefail made
  // that "not listed": the VM stayed, and every later one waited for it.
  it('deletes its VM however slowly limactl lists others after it, and when the list itself fails', () => {
    const launch = read('host/launch.sh');
    const cleanup = launch.slice(launch.indexOf('cleanup() {'), launch.indexOf('trap cleanup EXIT'));
    const run = (list: string, name = 'trimates-x') => {
      const bin = mkdtempSync(join(tmpdir(), 'trimates-lima-'));
      try {
        writeFileSync(join(bin, 'limactl'), `#!/bin/bash\nif [[ $1 == list ]]; then ${list}; else echo "$*" >> ${bin}/did; fi\n`, { mode: 0o755 });
        spawnSync('bash', ['-c', `set -euo pipefail; keep=false name=${name} out=${bin} log=${bin}/log; say() { :; }; ${cleanup} cleanup`], { env: { PATH: `${bin}:/usr/bin:/bin` } });
        return existsSync(join(bin, 'did')) ? readFileSync(join(bin, 'did'), 'utf8').trim() : 'nothing';
      } finally {
        rmSync(bin, { recursive: true, force: true });
      }
    };
    expect(run('echo trimates-x; sleep 0.2; echo ws-base; echo more')).toBe('delete -f trimates-x');
    expect(run('exit 1')).toBe('delete -f trimates-x');
    expect(run('echo ws-base')).toBe('nothing');
  });

  it('starts the app only behind the run wall, once the canary shows it holds', () => {
    const guest = read('guest/guest.sh');
    const run = guest.slice(guest.indexOf('run_stage() {'));
    expect(run.indexOf('phase wall-run wall_run')).toBeGreaterThan(-1);
    expect(run.indexOf('phase wall-run wall_run')).toBeLessThan(run.indexOf('phase canary canary'));
    // The app is started by start.mjs, the one place that runs systemd-run, called only here.
    expect(run.indexOf('phase canary canary')).toBeLessThan(run.indexOf('/opt/vmrun/start.mjs'));
    // Its one other use only makes values for the build, and never reaches main, which starts the app.
    expect(guest.match(/\/opt\/vmrun\/start\.mjs(?! --made )/g)).toHaveLength(1);
    expect(read('guest/start.mjs')).toMatch(/process\.argv\[2\] === '--made'\) \{\n  writeFileSync\(process\.argv\[4\], JSON\.stringify\(madeFor\(/);
    expect(guest).not.toContain('systemd-run');
    expect(read('guest/start.mjs')).toContain("sh('systemd-run'");
    expect(guest).toMatch(/holds: \(\(\$probes \| length\) == \$asked and \(\$probes \| all\(\.result == "blocked"\)\)/);
  });

  it('keeps the app up for its pages to be read only when the recipe asks, before anything else is sent to it', () => {
    const guest = read('guest/guest.sh');
    const run = guest.slice(guest.indexOf('run_stage() {'));
    const line = `if [[ $ready == true && $(recipe '.hold // 0') != 0 && $port == $(recipe .port) ]]; then phase hold stay_up; fi`;
    expect(run.indexOf(line)).toBeGreaterThan(run.indexOf('phase canary canary'));
    expect(run.indexOf(line)).toBeLessThan(run.indexOf('echo "guest: stage probe" >&2'));
    // The pages of a changed app would be measured otherwise: the trying of edits, all that is asked, and the last writes.
    const order = [line, 'phase tries try_edits', 'phase carry-new', '"$control_mode" "$live"', '/opt/vmrun/accounts.mjs', '/opt/vmrun/tool/"${args[@]}"', '/opt/vmrun/count.mjs', '/opt/vmrun/tool/"${late[@]}"'].map((s) => run.indexOf(s));
    expect(Math.min(...order)).toBeGreaterThan(0);
    expect(order).toEqual([...order].sort((x, y) => x - y));
    // A VM that tries edits has its pages read again for each, so the security check is never asked there, nor its last writes.
    const sending = run.indexOf('if [[ $ready == true && $sorting != true ]]; then');
    expect(sending).toBeGreaterThan(order[1]!);
    expect(sending).toBeLessThan(order[2]!);
    expect(run.slice(sending, order[7]).match(/^  fi$/m)).toBeNull();
    const body = guest.match(/^stay_up\(\) \{\n[\s\S]*?\n\}/m)![0];
    const at = mkdtempSync(join(tmpdir(), 'trimates-hold-'));
    const go = (hold: number, before: string) => {
      const began = Date.now();
      const r = spawnSync('bash', ['-c', `set -euo pipefail; recipe() { echo ${hold}; }; ${before}\n${body.replaceAll('/opt/vmrun/done', join(at, 'done'))}\nstay_up; echo over`], { encoding: 'utf8' });
      return { said: r.stderr, out: r.stdout, ms: Date.now() - began };
    };
    // A time limit ends it, and so does the Mac's word, also one that came first.
    expect(go(2, ':')).toMatchObject({ said: 'guest: stage up\n', out: 'over\n', ms: expect.toSatisfy((ms: number) => ms > 900 && ms < 8000) });
    expect(go(60, `(sleep 1; touch ${join(at, 'done')}) &`).ms).toBeLessThan(8000);
    expect(go(60, ':').ms).toBeLessThan(2000);
    rmSync(at, { recursive: true, force: true });
  });

  it('takes a time to stay up of at most half an hour', () => {
    const check = read('guest/guest.sh').match(/^valid_recipe\(\) \{\n(?:.*\n)*?\}$/m)![0];
    const rule = check.split('\n').find((l) => l.includes('.hold == null'))!;
    const takes = (hold: unknown) => spawnSync('jq', ['-e', rule.trim().replace(/^and /, '')], { input: JSON.stringify({ hold }), encoding: 'utf8' }).status === 0;
    expect([undefined, 60, 1800].map(takes)).toEqual([true, true, true]);
    expect([0, -1, 1.5, 1801, '60', true].map(takes)).toEqual([false, false, false, false, false, false]);
  });

  it('tells the VM that the pages are read once Trimates says so, and deletes it at once when Trimates is gone', async () => {
    const launch = read('host/launch.sh');
    const head = launch.match(/^if \[\[ \$hold == true \]\]; then exec .*$/m)![0];
    const ends = launch.slice(launch.indexOf('cleanup() {'), launch.indexOf('sed -e "s/^cpus: CPUS$/'));
    const at = mkdtempSync(join(tmpdir(), 'trimates-hold-'));
    const go = async (hold: boolean, feed: 'done' | 'gone' | 'nothing' | 'half') => {
      rmSync(join(at, 'did'), { force: true });
      const script = `set -euo pipefail; hold=${hold}; keep=false; name=vm; out=${at}; log=${at}/log
        did() { echo "$*" >> ${at}/did; }; guest() { did "$*"; }; say() { did "$*"; }; limactl() { [[ $1 == list ]] && echo vm || did "$*"; }
        ${head}\n${ends}\nsleep ${feed === 'gone' || feed === 'half' ? 20 : 1.5}\ndid ended`;
      const child = spawn('/bin/bash', ['-c', script], { stdio: ['pipe', 'ignore', 'ignore'], detached: true });
      const from = Date.now();
      child.stdin.on('error', () => {});
      if (feed === 'done') child.stdin.end('done\n');
      if (feed === 'gone') child.stdin.end();
      if (feed === 'half') child.stdin.end('don');
      const [code] = (await once(child, 'exit')) as [number | null];
      child.stdin.destroy();
      expect(Date.now() - from).toBeLessThan(10_000);
      return [code, existsSync(join(at, 'did')) ? readFileSync(join(at, 'did'), 'utf8').trim().split('\n') : []];
    };
    expect(await go(true, 'done')).toEqual([0, ['touch /opt/vmrun/done', 'ended', 'delete -f vm']]);
    expect(await go(true, 'gone')).toEqual([143, ['delete -f vm']]);
    expect(await go(true, 'half')).toEqual([143, ['delete -f vm']]);
    // Not told yet when the stage ended by itself: nothing is left waiting.
    expect(await go(true, 'nothing')).toEqual([0, ['ended', 'delete -f vm']]);
    // Every other run reads nothing from it.
    expect(await go(false, 'done')).toEqual([0, ['ended', 'delete -f vm']]);
    rmSync(at, { recursive: true, force: true });
  }, 60_000);

  it('opens nothing on this Mac itself, in any run', () => {
    const launch = read('host/launch.sh');
    expect(launch).not.toMatch(/ssh -|-W |-L |portForward|nc -l/);
    expect(read('host/lima.yaml')).toMatch(/portForwards:\n  - guestPortRange: \[1, 65535\]\n    guestIPMustBeZero: false\n    ignore: true\n/);
  });

  it('says when the probe starts, once the app answers, and only the run stage can say it, never the install stage', () => {
    const guest = read('guest/guest.sh');
    const run = guest.slice(guest.indexOf('run_stage() {'));
    expect(run.indexOf('echo "guest: stage probe" >&2')).toBeGreaterThan(run.indexOf('if [[ $ready == true ]]; then'));
    expect(run.indexOf('echo "guest: stage probe" >&2')).toBeLessThan(run.indexOf('as_probe 300 /opt/vmrun/control.mjs "$control_mode"'));
    const launch = read('host/launch.sh');
    expect(launch).toMatch(/^said\(\) \{ guest \/opt\/vmrun\/guest\.sh "\$1" 2>&1 \| tee >\(grep --line-buffered -xE 'guest: stage \(up\|down\|open\|unsure\|probe\|count\|checks\)' \| sed -u 's\/\^guest: stage \/launch: \/' >&2\) \| capped; return "\$\{PIPESTATUS\[0\]\}"; \}$/m);
    expect(launch).toMatch(/^said run$/m);
    expect(launch).toMatch(/^stage install$/m);
  });

  // GPT review of 097691c6, finding 1: the project's own playwright, and whatever its install left running, had these hosts.
  it("downloads the browser with a Playwright of Trimates' own, as a user no project code runs as, the only one the proxy then answers", () => {
    const guest = read('guest/guest.sh');
    const step = guest.match(/^browser_for_checks\(\) \{\n(?:.*\n)*?\}$/m)![0];
    const at = ['pkill -KILL -u "$APP_USER"', 'only_fetcher', 'cdn.playwright.dev playwright.download.prss.microsoft.com > /etc/squid/trimates-allow.txt', 'systemctl restart squid', 'install --dry-run chromium', 'echo storage.googleapis.com >> /etc/squid/trimates-allow.txt', 'install chromium', 'pkill -KILL -u "$FETCH_USER"', `jq -r '(.egress // [])[]' "$R" > /etc/squid/trimates-allow.txt`, 'wall_install'].map((x) => step.indexOf(x));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(step.lastIndexOf('systemctl restart squid')).toBeGreaterThan(at[8]!);
    // Google's storage serves anyone's files: opened only when this release says its download is handed on there.
    expect(guest.match(/storage\.googleapis\.com >>/g)).toHaveLength(1);
    const asks = (said: string) => spawnSync('bash', ['-c', `grep -q ${step.match(/grep -q ('[^']+')/)![1]}`], { input: said }).status;
    expect(asks('  Download url:        https://cdn.playwright.dev/builds/cft/156.0.8078.4/linux-arm64/chrome-linux-arm64.zip')).toBe(0);
    expect(asks('  Download url:        https://cdn.playwright.dev/dbazure/download/playwright/builds/chromium/1208/chromium-linux-arm64.zip')).toBe(1);
    expect(guest.match(/cdn\.playwright\.dev/g)).toHaveLength(1);
    // Nothing the project installed is run here: only its version is read, and only in the form of one.
    expect(step).not.toMatch(/node_modules\/\.bin|as_app timeout/);
    expect(step).toMatch(/\[\[ \$version =~ \^\[0-9\]/);
    expect(step).toContain('https://registry.npmjs.org/playwright-core/-/playwright-core-$1.tgz');
    expect(step).toMatch(/runuser -u "\$FETCH_USER" -- timeout --kill-after=10 600 env -i /);
    expect(guest.match(/^only_fetcher\(\) .*$/m)![0]).toContain('oifname "lo" tcp dport 3128 meta skuid != "$FETCH_USER" drop');
    // Fresh review of 246c7fb2: added after the rules that let the proxy's port through, the drop would never be reached.
    expect(guest.match(/^only_fetcher\(\) .*$/m)![0]).toContain('{ nft insert rule inet trimates trimates_output ');
    const stage = guest.match(/^install_stage\(\) \{\n(?:.*\n)*?\}$/m)![0];
    expect(stage.indexOf('phase install')).toBeLessThan(stage.indexOf('phase browser'));
    expect(stage.indexOf('phase browser')).toBeLessThan(stage.indexOf('phase build'));
  });

  // GPT review of 097691c6, finding 3: a probe that never ran read as one the wall stopped.
  it('counts a wall probe as blocked only when it ran and was refused in a way the wall refuses', () => {
    const guest = read('guest/guest.sh');
    const fn = (name: string) => guest.match(new RegExp(`^${name}\\(\\) \\{(?:.*\\}|\\n(?:.*\\n)*?\\})$`, 'm'))![0];
    const run = (body: string) => spawnSync('bash', ['-c', `set -euo pipefail; APP_USER=app; PROXY=x\n${['attempt', 'result_of', 'proxy_passes'].map(fn).join('\n')}\n${body}`], { encoding: 'utf8' }).stdout.trim();
    const probe = (code: number, denied: string) => run(`d=$(mktemp -d); does() { return ${code}; }; attempt "$d" 0 "${denied}" does; wait; result_of "$d/0"`);
    expect([0, 6, 7, 28, 1, 60, 126, 127].map((c) => probe(c, '6 7 28'))).toEqual(['reached', 'blocked', 'blocked', 'blocked', 'unmeasured', 'unmeasured', 'unmeasured', 'unmeasured']);
    expect(run('result_of /nowhere')).toBe('unmeasured');
    // The proxy's own refusal alone is one: a site's 403 came through it, and no answer at all measured nothing.
    const proxy = (said: string) => run(`runuser() { printf '%s' '${said}'; }; code=0; proxy_passes https://x || code=$?; echo $code`);
    expect(['403 000 ', '000 403 ERR_ACCESS_DENIED 0', '200 403 ', '000 403 ', '000 200 ', '000 000 ', ''].map(proxy)).toEqual(['1', '1', '0', '0', '0', '9', '9']);
    const canary = fn('canary');
    expect(canary).toContain('attempt "$d" $((n++)) "6 7 28" runuser');
    expect(canary).toMatch(/runuser -u "\$who" -- true .*\|\| users_ok=false/);
    expect(canary).toContain('and $users)');
  });

  it("goes on only once it has read the VM's mounts and its host agent's ports, never when it could not", () => {
    const launch = read('host/launch.sh');
    const part = launch.slice(launch.indexOf('mounts=$('), launch.indexOf('mac_prove "$ssh_port"'));
    const home = mkdtempSync(join(tmpdir(), 'trimates-lima-'));
    mkdirSync(join(home, 'vm'));
    const go = (o: { mounts?: string; shell?: number; pid?: boolean; listen?: string }) => {
      rmSync(join(home, 'vm', 'ha.pid'), { force: true });
      if (o.pid !== false) writeFileSync(join(home, 'vm', 'ha.pid'), '42');
      const script = `set -euo pipefail; name=vm; LIMA_HOME=${home}\nsay() { echo "$*"; }\nlimactl() { if [[ $1 == list ]]; then echo 5022; else printf '%b' '${o.mounts ?? 'read 25\\n'}'; return ${o.shell ?? 0}; fi; }\nlsof() { printf '%b' '${o.listen ?? 'p42\\nn127.0.0.1:5022\\n'}'; }\n${part}\necho ok`;
      const r = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
      return `${r.status} ${r.stdout.trim()}`;
    };
    expect(go({})).toBe('0 ok');
    expect(go({ mounts: '/Users/x\\nread 26\\n' })).toBe('3 the VM has host mounts: /Users/x');
    expect(go({ mounts: '' })).toMatch(/^3 .*mounts could not be read/);
    expect(go({ mounts: '', shell: 1 })).toMatch(/^3 .*mounts could not be read/);
    expect(go({ pid: false })).toMatch(/^3 .*ports could not be read/);
    expect(go({ listen: '' })).toMatch(/^3 .*ports could not be read/);
    expect(go({ listen: 'n127.0.0.1:5022\\nn*:8080\\n' })).toBe("3 the VM's host agent listens on: *:8080");
  });

  it('counts a wall probe that said nothing, or anything but blocked, as one that got through', () => {
    const guest = read('guest/guest.sh');
    const closed = guest.slice(guest.indexOf('dns_closed() {'), guest.indexOf('provision() {'));
    expect(closed).toMatch(/\bwait\n/);
    expect(closed).toMatch(/\[\[ \$\(result_of "\$d\/\$i"\) == blocked \]\] \|\| \{ .*return 3; \}/);
  });

  it('puts the inspector in only after install, behind the run wall, with nothing install started still running', () => {
    const launch = read('host/launch.sh');
    expect(launch.indexOf('stage install')).toBeLessThan(launch.indexOf('stage seal'));
    expect(launch.indexOf('stage seal')).toBeLessThan(launch.indexOf('guest install -d -m 0700 -o "$me" /opt/vmrun/in'));
    expect(launch.indexOf('guest install -d -m 0700 -o "$me" /opt/vmrun/in')).toBeLessThan(launch.indexOf('tar -czf "$out/tool.tgz"'));
    expect(launch.indexOf('stage tool')).toBeGreaterThan(launch.indexOf('tar -czf "$out/tool.tgz"'));
    const seal = read('guest/guest.sh').match(/^seal\(\) \{\n([\s\S]*?)\n\}/m)![1]!;
    expect(seal.split('\n').map((l) => l.trim())).toEqual(['systemctl stop squid', 'wall_run', 'pkill -KILL -u "$APP_USER" || true']);
  });

  it("stages the bundle where only root reads it, and takes away the staging folder, which is not root's, before project code runs", () => {
    const launch = read('host/launch.sh');
    expect(launch).toContain("guest install -m 0600 /opt/vmrun/in/repo.bundle /opt/vmrun/repo.bundle\n# The staging folder is not root's, so it is gone before any project code runs.\nguest rm -rf /opt/vmrun/in\n");
    expect(launch).not.toMatch(/0777/);
    expect(launch.indexOf('guest rm -rf /opt/vmrun/in')).toBeLessThan(launch.indexOf('stage install'));
    const clone = read('guest/guest.sh').match(/^clone\(\) \{\n([\s\S]*?)\n\}/m)![1]!;
    expect(clone).not.toMatch(/as_app/);
    expect(clone.indexOf('rm -rf "$WORK/.git" /opt/vmrun/repo.bundle')).toBeLessThan(clone.indexOf('chown -R -h "$APP_USER:$APP_USER" "$WORK"'));
  });
});
