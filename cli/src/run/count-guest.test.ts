import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(fileURLToPath(new URL(`../../vmrun/${f}`, import.meta.url)), 'utf8');
const guest = read('guest/guest.sh');
const folder = /^.*def folder: .*$/m.exec(guest)![0].replace("  jq -e '", '');
const rules = ['.mark', '.accounts', '.count', '.plans'].map((k) => guest.split('\n').find((l) => l.includes(`and (${k} == null`))!.replace(/^\s*and /, '')).join(' and ');
const MARK = 'a'.repeat(32);
const ok = (recipe: object) => spawnSync('jq', ['-e', `${folder} ${rules}`], { input: JSON.stringify(recipe), encoding: 'utf8' }).status === 0;
const COUNT = { services: ['postgres'], mark: MARK, count: { routes: ['GET /app/lists'] } };
const PEOPLE = { signUp: ['/sign-up'], signIn: [], asks: [], seeds: [] };

describe('counting in the VM of a run that fixes', () => {
  it('goes with the comparison and the project’s own checks, and never without a mark or a Postgres of the VM’s own', () => {
    for (const mode of ['baseline', 'compare']) expect(ok({ ...COUNT, accounts: PEOPLE, control: { mode, requests: [] }, checks: [{ dir: '', run: 'npm test' }] })).toBe(true);
    expect(ok({ ...COUNT, mark: undefined })).toBe(false);
    expect(ok({ ...COUNT, services: [] })).toBe(false);
    expect(ok({ ...COUNT, count: { routes: ['POST /app/lists'] } })).toBe(false);
    expect(ok({ ...COUNT, accounts: { ...PEOPLE, seeds: ['../seed.ts'] } })).toBe(false);
    expect(ok({ ...COUNT, plans: { plans: [], routes: [] } })).toBe(false);
  });
  it('makes its people once the ordinary answers are in, and counts after all that judges the running app', () => {
    const at = (s: string) => {
      expect(guest.split(s)).toHaveLength(2);
      return guest.indexOf(s);
    };
    const order = ['/opt/vmrun/control.mjs "$control_mode"', '/opt/vmrun/accounts.mjs', '/opt/vmrun/tool/"${args[@]}"', '/opt/vmrun/control.mjs more', '/opt/vmrun/count.mjs', 'phase checks project_checks'].map(at);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Where a fix is judged the probe is given no account: what it shows is what it showed before.
    expect(guest).toMatch(/if \[\[ -n \$control_mode \]\]; then :\n\s+elif \[\[ -s \/srv\/probe\/live\.env/);
  });
  it('sends back what was counted, hidden as every report is', () => {
    for (const f of ['count', 'accounts']) expect(guest).toContain(`hidden_json /srv/probe/${f}.json "$OUT/${f}.json"`);
    expect(read('host/launch.sh')).toMatch(/^for f in run\.json .* count\.json accounts\.json writes\.json; do$/m);
  });
});
