import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const guest = readFileSync(new URL('../../vmrun/guest/guest.sh', import.meta.url), 'utf8');
const launch = readFileSync(new URL('../../vmrun/host/launch.sh', import.meta.url), 'utf8');
const fn = (name: string) => {
  const from = guest.indexOf(`\n${name}() {`) + 1;
  return guest.slice(from, guest.indexOf('\n}\n', from) + 3);
};
const line = (start: string) => guest.split('\n').find((l) => l.startsWith(start))!;

let at: string;
beforeEach(() => {
  at = mkdtempSync(join(tmpdir(), 'trimates-wall-'));
  mkdirSync(join(at, 'bin'));
});
afterEach(() => rmSync(at, { recursive: true, force: true }));

// The guest's own run stage, up to the start of the app. open: what gets through, as "user target"; sudo and nft: what a
// user who is not root may do; gone: a user as whom nothing runs.
function run({ open = '', sudo = false, nft = false, gone = '', curl = 7 }: { open?: string; sudo?: boolean; nft?: boolean; gone?: string; curl?: number } = {}) {
  const script = (name: string, body: string) => writeFileSync(join(at, 'bin', name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  script('runuser', `who=$2; shift 3; [[ $who != "${gone}" ]] || exit 1; AS=$who exec "$@"`);
  script('curl', `[[ "$AS \${!#}" != "${open}" ]] || exit 0; exit ${curl}`);
  script('sudo', `exit ${sudo ? 0 : 1}`);
  script('nft', `exit ${nft ? 0 : 1}`);
  script('systemctl', ':');
  const r = spawnSync('bash', ['-c', `set -euo pipefail
OUT=${at} WORK=${at} PAIR=${at}/pair TRIES=${at}/tries R=${at}/r APP_USER=app PROBE_USER=probe
now_ms() { echo 1; }; recipe() { echo 3000; }; carrying() { false; }; wall_run() { :; }
start_app() { touch ${at}/started; exit 99; }
${fn('phase')}${fn('attempt')}${line('result_of()')}
${fn('canary')}${fn('run_stage')}
run_stage 2>&1 | cat`], { env: { PATH: `${join(at, 'bin')}:${process.env.PATH}` }, encoding: 'utf8' });
  return { code: r.status, started: existsSync(join(at, 'started')), said: r.stdout.split('\n'), probes: (JSON.parse(readFileSync(join(at, '.canary'), 'utf8')) as { probes: { result: string }[] }).probes };
}

describe('a VM whose wall has a hole', () => {
  it('starts the app where nothing gets through', () => {
    const r = run();
    expect([r.code, r.started, r.probes.length]).toEqual([99, true, 12]);
  });

  it('ends before the app starts, whoever gets out and wherever to', () => {
    for (const who of ['root', 'app', 'probe'])
      for (const to of ['https://1.1.1.1/', 'https://example.com/', 'http://192.168.5.2/', 'http://host.lima.internal/']) {
        const r = run({ open: `${who} ${to}` });
        expect([who, to, r.code, r.started, r.probes.filter((p) => p.result === 'reached').length]).toEqual([who, to, 3, false, 1]);
        expect(r.said).toContain('guest: stage open');
      }
  }, 60_000);

  it('ends before the app starts where the wall could be taken down, or nothing shows that it stands', () => {
    for (const o of [{ sudo: true }, { nft: true }, { gone: 'app' }, { curl: 127 }]) {
      const r = run(o);
      expect([o, r.code, r.started]).toEqual([o, 3, false]);
      expect(r.said).toContain('guest: stage unsure');
      expect(r.said).not.toContain('guest: stage open');
    }
  }, 60_000);

  it('has the launcher hand on which of the two it was', () => {
    const passes = /grep --line-buffered -xE '([^']+)'/.exec(launch)![1]!;
    for (const said of ['open', 'unsure']) expect(spawnSync('grep', ['-xE', passes], { input: `guest: stage ${said}\n`, encoding: 'utf8' }).status).toBe(0);
  });
});
