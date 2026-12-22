import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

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

  it("lets the proxy reach no private address, by name or by its answer, and fills the probe's arguments without a script", () => {
    const guest = read('guest/guest.sh');
    expect(guest).toMatch(/http_access deny !allowed'\n(?:.*\n)*? *echo 'http_access deny to_private'/);
    expect(guest).toMatch(/meta skuid "proxy" ip daddr \{[^}]*192\.168\.0\.0\/16[^}]*\} th dport != 53 drop\n.*meta skuid "proxy" meta nfproto ipv6 drop\n.*meta skuid "proxy" accept/);
    expect(guest).not.toMatch(/sed -e "s\|\{dir\}/);
    expect(guest).toMatch(/^valid_recipe\ncase \$stage in$/m);
  });

  it('boots a pinned image, each by its digest', () => {
    const images = [...lima.matchAll(/- location: "(.+)"\n {4}arch: (\w+)\n {4}digest: "sha256:([0-9a-f]{64})"/g)];
    expect(images.map((m) => m[2])).toEqual(['aarch64', 'x86_64']);
    for (const m of images) expect(m[1]).toMatch(/\/releases\/noble\/release-\d{8}\//);
  });

  it('checks the VM for mounts and listeners before any project code goes in, and deletes it after', () => {
    const launch = read('host/launch.sh');
    const at = (s: string) => launch.indexOf(s);
    expect(at('findmnt')).toBeGreaterThan(-1);
    expect(at('-sTCP:LISTEN')).toBeGreaterThan(-1);
    expect(at('findmnt')).toBeLessThan(at('repo.bundle"'));
    expect(at('-sTCP:LISTEN')).toBeLessThan(at('repo.bundle"'));
    expect(launch).toMatch(/trap cleanup EXIT/);
    expect(launch).toMatch(/limactl delete -f "\$name"/);
  });

  it('starts the app only behind the run wall, once the canary shows it holds', () => {
    const guest = read('guest/guest.sh');
    const run = guest.slice(guest.indexOf('run_stage() {'));
    expect(run.indexOf('phase wall-run wall_run')).toBeGreaterThan(-1);
    expect(run.indexOf('phase wall-run wall_run')).toBeLessThan(run.indexOf('phase canary canary'));
    expect(run.indexOf('phase canary canary')).toBeLessThan(run.indexOf('systemd-run'));
    expect(guest).toMatch(/holds: \(\(\$probes \| all\(\.result == "blocked"\)\)/);
  });
});
