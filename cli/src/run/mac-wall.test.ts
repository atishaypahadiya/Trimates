import { spawn, spawnSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { type AddressInfo, createServer, type Server } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

const HOST = join(import.meta.dirname, '..', '..', 'vmrun', 'host');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-mac-wall-')));
const open: { close(): unknown }[] = [];
afterEach(() => void open.splice(0).forEach((s) => s.close()));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const PATH = ['/usr/bin', '/bin', '/usr/sbin', '/sbin', dirname(process.execPath)].join(':');
const folder = () => mkdtempSync(join(root, 'x-'));
async function serve(on: { port?: number; host?: string; path?: string }, says = 'x'): Promise<Server> {
  const s = createServer((c) => void c.on('error', () => {}).end(says)).listen(on);
  open.push(s);
  await once(s, 'listening');
  return s;
}
const portOf = (s: Server) => (s.address() as AddressInfo).port;
// A port found free can be another program's a moment later. Then another number is tried, and any other error stands.
async function untaken<T>(take: () => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await take();
    } catch (e) {
      if (n === 5 || (e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
    }
  }
}
// The functions as launch.sh has them, with what they use of it. Not spawnSync: this process answers for the other side.
async function wall(script: string, at = folder()): Promise<{ code: number | null; out: string; said: string }> {
  const child = spawn('/bin/bash', ['-c', `set -euo pipefail; out=${at}; say() { echo "$*" >&2; }; . ${HOST}/mac-wall.sh; ${script}`], { env: { PATH, HOME: root }, stdio: ['ignore', 'pipe', 'pipe'] });
  let [out, said] = ['', ''];
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (said += d));
  const [code] = (await once(child, 'close')) as [number | null];
  return { code, out: out.trim(), said: said.trim() };
}

describe.skipIf(process.platform !== 'darwin')("the fence round Lima's own process", () => {
  it('opens no address of this Mac and no socket by path, and leaves the ssh port', async () => {
    const mac = portOf(await serve({ port: 0, host: '::' }));
    const ssh = await untaken(async () => {
      const port = portOf(await serve({ port: 0, host: '::' }));
      const udp = createSocket('udp4').on('message', (_, r) => void udp.send('y', r.port, r.address));
      udp.bind(port);
      await once(udp, 'listening');
      open.push(udp);
      return port;
    });
    const at = folder();
    mkdirSync(join(at, 'lima'));
    await serve({ path: join(at, 'a.sock') });
    await serve({ path: join(at, 'lima', 'b.sock') });
    writeFileSync(join(at, 'fence.sb'), (await wall(`mac_fence ${ssh} ${join(at, 'lima')}`)).out);
    const own = Object.entries(networkInterfaces()).flatMap(([n, l]) => (l ?? []).filter((a) => !a.scopeid || n === 'en0').map((a) => (a.scopeid ? `${a.address}%${n}` : a.address)));
    const hosts = [...new Set(['127.0.0.1', '0.0.0.0', '::1', '::', '::ffff:127.0.0.1', ...own, ...own.filter((a) => /^[\d.]+$/.test(a)).map((a) => `::ffff:${a}`)])];
    const script = `const net = require('net'), dgram = require('dgram');
      const to = (o) => new Promise((ok) => { const s = net.connect({ ...o, timeout: 3000 }); s.on('connect', () => ok('open')).on('timeout', () => ok('timeout')).on('error', (e) => ok(e.code)); });
      const udp = (port) => new Promise((ok) => { const s = dgram.createSocket('udp4').on('error', (e) => ok(e.code)).on('message', () => ok('answered')); s.bind(port, '127.0.0.1', () => s.send('x', ${ssh}, '127.0.0.1', (e) => e && ok(e.code))); });
      (async () => { const out = { mac: [], ssh: [] }; for (const host of ${JSON.stringify(hosts)}) { out.mac.push(await to({ host, port: ${mac} })); out.ssh.push(await to({ host, port: ${ssh} })); }
        out.path = [await to({ path: 'a.sock' }), await to({ path: 'lima/b.sock' })]; out.udp = await udp(47125);
        console.log(JSON.stringify(out)); process.exit(0); })();`;
    const asked = async (argv: string[]) => {
      const c = spawn(argv[0]!, argv.slice(1), { cwd: at, stdio: ['ignore', 'pipe', 'inherit'] });
      let said = '';
      c.stdout.on('data', (d) => (said += d));
      await once(c, 'close');
      return JSON.parse(said) as unknown;
    };
    const every = (x: string) => hosts.map(() => x);
    expect(await asked([process.execPath, '-e', script])).toEqual({ mac: every('open'), ssh: every('open'), path: ['open', 'open'], udp: 'answered' });
    expect(await asked(['/usr/bin/sandbox-exec', '-f', 'fence.sb', process.execPath, '-e', script])).toEqual({ mac: every('EPERM'), ssh: hosts.map((h) => (h.includes(':') ? 'EPERM' : 'open')), path: ['EPERM', 'open'], udp: 'EPERM' });
  });

  // 192.0.2.1 is nobody's: a refusal comes at once, and what is let out gets no answer.
  it('lets out to 53, 80 and 443 alone, and to none of them on this Mac', async () => {
    const at = folder();
    const here = ['127.0.0.1', ...Object.values(networkInterfaces()).flatMap((l) => l ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address)];
    // Where another program of this Mac has the port already, it answers in place of this one.
    for (const port of [53, 80, 443]) await serve({ port, host: '::' }).catch(() => undefined);
    writeFileSync(join(at, 'fence.sb'), (await wall(`mac_fence 47999 ${at}`)).out);
    const script = `const net = require('net'), dgram = require('dgram');
      const to = (host, port) => new Promise((ok) => net.connect({ host, port, timeout: 700 }).on('connect', () => ok('open')).on('timeout', () => ok('out')).on('error', (e) => ok(e.code === 'EPERM' ? 'EPERM' : 'out')));
      const udp = (host, port) => new Promise((ok) => { const s = dgram.createSocket('udp4').on('error', (e) => ok(e.code === 'EPERM' ? 'EPERM' : 'out')); s.connect(port, host, (e) => e ? ok(e.code) : s.send('x', () => setTimeout(ok, 50, 'out'))); });
      (async () => { const out = {}; for (const p of [22, 25, 53, 80, 443, 853, 3128, 5432, 8080, 8443]) out[p] = await to('192.0.2.1', p); for (const p of [53, 123, 443]) out['udp ' + p] = await udp('192.0.2.1', p);
        for (const h of ${JSON.stringify(here)}) for (const p of [53, 80, 443]) out.here = [...(out.here ?? []), await to(h, p), await udp(h, p)];
        console.log(JSON.stringify(out)); process.exit(0); })();`;
    const c = spawn('/usr/bin/sandbox-exec', ['-f', join(at, 'fence.sb'), process.execPath, '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
    let said = '';
    c.stdout.on('data', (d) => (said += d));
    await once(c, 'close');
    expect(JSON.parse(said)).toEqual({ 22: 'EPERM', 25: 'EPERM', 53: 'out', 80: 'out', 443: 'out', 853: 'EPERM', 3128: 'EPERM', 5432: 'EPERM', 8080: 'EPERM', 8443: 'EPERM', 'udp 53': 'out', 'udp 123': 'EPERM', 'udp 443': 'EPERM', here: here.flatMap(() => Array(6).fill('EPERM')) });
  }, 30_000);

  // Seatbelt has been seen to refuse the allowed port for about half of all numbers, by the order of the rules.
  it('leaves the ssh port open whatever its number is', async () => {
    const at = folder();
    const shut: number[] = [];
    for (let n = 0; n < 24; n++) {
      const ssh = await untaken(async () => portOf(await serve({ port: Number((await wall('mac_free_port')).out), host: '127.0.0.1' })));
      writeFileSync(join(at, 'f.sb'), (await wall(`mac_fence ${ssh} ${at}`)).out);
      const c = spawn('/usr/bin/sandbox-exec', ['-f', join(at, 'f.sb'), '/usr/bin/nc', '-z', '-w', '2', '127.0.0.1', `${ssh}`], { stdio: 'ignore' });
      if ((await once(c, 'close'))[0] !== 0) shut.push(ssh);
    }
    expect(shut).toEqual([]);
  });

  it('keeps what a program inside it starts, also once that program is gone', async () => {
    const at = folder();
    const canary = portOf(await serve({ port: 0, host: '127.0.0.1' }));
    writeFileSync(join(at, 'f.sb'), (await wall(`mac_fence 47999 ${at}`)).out);
    writeFileSync(join(at, 'late.js'), `setTimeout(() => require('net').connect(${canary}, '127.0.0.1').on('connect', () => end('open')).on('error', (e) => end(e.code)), 400); const end = (x) => { require('fs').writeFileSync('${at}/said', process.ppid + ' ' + x); process.exit(0); };`);
    spawnSync('/usr/bin/sandbox-exec', ['-f', join(at, 'f.sb'), process.execPath, '-e', `require('child_process').spawn(process.execPath, ['${at}/late.js'], { detached: true, stdio: 'ignore' }).unref()`]);
    await expect.poll(() => existsSync(join(at, 'said')) && readFileSync(join(at, 'said'), 'utf8'), { timeout: 5000 }).toBe('1 EPERM');
  });
});

describe.skipIf(process.platform !== 'darwin')('the ssh port', () => {
  it('is a free number macOS hands to nobody by itself', async () => {
    const r = await wall('for i in 1 2 3 4 5; do mac_free_port; done');
    const ports = r.out.split('\n').map(Number);
    expect(ports).toHaveLength(5);
    expect(ports.every((p) => p >= 20_000 && p < 48_000)).toBe(true);
    // A number something answers on is passed over, and with none free there is none.
    expect((await wall('mac_answering() { (( $1 % 2 )) && echo "asked ::1" || echo asked; }; mac_free_port')).out).toMatch(/^\d+[02468]$/);
    for (const all of ['echo "asked ::1"', 'return 1']) expect((await wall(`mac_answering() { ${all}; }; mac_free_port`)).code, all).not.toBe(0);
  });

  it("is Lima's alone: a listener on any other address of the same number is seen", async () => {
    const port = portOf(await serve({ port: 0, host: '127.0.0.1' }));
    expect(await wall(`mac_alone ${port}`)).toMatchObject({ code: 0 });
    const other = await serve({ port, host: '::1' });
    expect(await wall(`mac_alone ${port}`)).toMatchObject({ code: 4, said: `the wall on this Mac: another program on this Mac uses port ${port}, the VM's only way in, so the run was stopped; run again` });
    other.close();
    await serve({ port, host: '::' });
    expect(await wall(`mac_alone ${port}`)).toMatchObject({ code: 4 });
  });
});

describe.skipIf(process.platform !== 'darwin')('the try before a VM is made', () => {
  const tried = (fence: string, more = '') => wall(`${more} mac_canary; ${fence} > "$out/fence.sb"; mac_try 47999; echo held; mac_canary_end`);
  it('passes with the fence, and leaves no canary behind', async () => {
    const at = folder();
    expect(await wall('mac_canary; mac_fence 47999 "$out" > "$out/fence.sb"; mac_try 47999; mac_canary_end; echo "$canary_port"', at)).toMatchObject({ code: 0, out: expect.stringMatching(/^\d+$/) });
    expect(existsSync(join(at, 'canary'))).toBe(false);
  });
  it('makes no VM where the fence holds nothing', async () => {
    const said = 'the wall on this Mac: no VM was made: the fence that keeps a VM from this Mac did not hold when it was tried';
    expect(await tried('echo "(version 1)(allow default)"')).toMatchObject({ code: 4, out: '', said });
  });
  it('makes no VM where the fence lets out to other ports, or shuts one the install needs', async () => {
    expect(await tried('mac_fence 47999 "$out" | grep -v \'remote ip "\\*:\\*"\'')).toMatchObject({ code: 4, out: '', said: 'the wall on this Mac: no VM was made: the fence that keeps a VM from this Mac did not hold when it was tried' });
    for (const port of ['tcp4 "*:443"', 'tcp4 "*:80"', 'udp4 "*:53"']) {
      expect(await tried(`mac_fence 47999 "$out" | grep -vF '${port}'`), port).toMatchObject({ code: 4, out: '', said: "the wall on this Mac: no VM was made: the fence round it also shut a port its install needs (53, 80 or 443); run again" });
    }
  });
  it('holds and lets out alike whatever the number of the ssh port is', async () => {
    const r = await wall('mac_canary; for ((i = 0; i < 24; i++)); do p=$(mac_free_port); mac_fence "$p" "$out" > "$out/fence.sb"; mac_try "$p"; echo held; done; mac_canary_end');
    expect(r).toMatchObject({ code: 0, out: Array(24).fill('held').join('\n') });
  }, 60_000);
  it('makes no VM where sandbox-exec is missing or refuses', async () => {
    const said = "the wall on this Mac: no VM was made: macOS's sandbox-exec did not start, and without it a VM could reach this Mac; run Trimates outside any other sandbox";
    expect(await tried('mac_fence 47999 "$out"', 'SANDBOX_EXEC=/nowhere;')).toMatchObject({ code: 4, out: '', said });
    expect(await tried('echo "(version 1)(deny default)"')).toMatchObject({ code: 4, out: '', said });
  });
});

// What root in the VM asks, run here by a bash that has the VM's timeout and getent.
describe.skipIf(process.platform !== 'darwin')('what root in the VM finds', () => {
  const from = async (o: { ssh?: string; reaches?: boolean; names?: boolean; own?: boolean }) => {
    const ssh = o.ssh === undefined ? 1 : portOf(await serve({ port: 0, host: '127.0.0.1' }, o.ssh));
    return wall(`timeout() { shift; "$@"; }; getent() { ${o.names === false ? 'return 2' : 'echo 1.2.3.4'}; }; export -f timeout getent
      guest() { "\${@//192.168.5.2/127.0.0.1}"; }
      mac_own_resolver() { ${o.own ? 'true' : 'false'}; }
      mac_canary; ${o.reaches ? '' : 'canary_port=1;'} mac_from_guest ${ssh}; echo held; mac_canary_end`);
  };
  it('goes on only when the same question reaches the ssh port and not this Mac', async () => {
    expect(await from({ ssh: 'SSH-2.0-x\r\n' })).toMatchObject({ code: 0, out: 'held' });
    expect(await from({ ssh: 'SSH-2.0-x\r\n', reaches: true })).toMatchObject({ code: 4, said: 'the wall on this Mac: the VM could reach this Mac, so nothing of the project went in' });
    for (const ssh of [undefined, 'HTTP/1.1 400']) expect(await from({ ssh })).toMatchObject({ code: 4, said: 'the wall on this Mac: it could not be told whether the VM can reach this Mac, so nothing of the project went in' });
  });
  it('says so where no name is found because the name server is on this Mac, and opens nothing for it', async () => {
    expect(await from({ ssh: 'SSH-2.0-x\r\n', names: false, own: true })).toMatchObject({ code: 4, said: "the wall on this Mac: the VM finds no names: this Mac's name server runs on the Mac itself, which a VM is kept from; choose another DNS server in System Settings > Network and run again" });
    expect(await from({ ssh: 'SSH-2.0-x\r\n', names: false })).toMatchObject({ code: 0, out: 'held' });
  });
  it.each([['127.0.0.53', true], ['::1', true], ['192.168.7.9', true], ['fe80::7%en0', true], ['192.168.7.1', false], ['1.1.1.1', false]])('knows %s for its own: %s', async (server, own) => {
    const r = await wall(`scutil() { echo "  nameserver[0] : ${server}"; }; ifconfig() { printf '\\tinet 192.168.7.9 netmask 0xffffff00\\n\\tinet6 fe80::7%%en0 prefixlen 64\\n'; }; RESOLV_CONF=/dev/null; if mac_own_resolver; then echo own; else echo other; fi`);
    expect(r.out).toBe(own ? 'own' : 'other');
  });
});

// The real launcher and fence, with a limactl that starts a listener in place of a VM.
describe.skipIf(process.platform !== 'darwin')('a run', () => {
  const LIMACTL = `#!/bin/bash
d="$*"; echo "\${d//$'\\n'/ }" | cut -c1-120 >> "$DID"
home=$LIMA_HOME/$(cat "$LIMA_HOME/name" 2>/dev/null)
case $1 in
  list) [[ $* == *SSHLocalPort* ]] && sed -n 's/^  localPort: //p' "$LIMA_HOME/yaml"; [[ $* == 'list -q' && -s $LIMA_HOME/name ]] && cat "$LIMA_HOME/name"; exit 0 ;;
  start) name=$4; echo "$name" > "$LIMA_HOME/name"; mkdir -p "$LIMA_HOME/$name"; cp "$5" "$LIMA_HOME/yaml"; port=$(sed -n 's/^  localPort: //p' "$5")
    node -e 'require("net").createServer((c) => c.on("error", () => {}).end("SSH-2.0-x\\r\\n")).listen(+process.argv[1], "127.0.0.1"); const net = require("net"); net.connect(+process.argv[2], "127.0.0.1").on("connect", () => say("open")).on("error", (e) => say(e.code)); const say = (x) => require("fs").writeFileSync(process.argv[3], x); setTimeout(() => process.exit(), 20000)' "$port" "$MAC" "$LIMA_HOME/start-reaches" >/dev/null 2>&1 </dev/null &
    echo $! | tee "$LIMA_HOME/$name/ha.pid" > "$LIMA_HOME/$name/real.pid"; for ((i = 0; i < 100; i++)); do [[ -s $LIMA_HOME/start-reaches ]] && break; sleep 0.1; done; sleep 0.2 ;;
  shell) shift 4
    case "$*" in
      awk*) echo 'read 9' ;;
      'sudo bash -c'*) shift; timeout() { shift; "$@"; }; getent() { echo 1.2.3.4; }; export -f timeout getent
        if [[ $GUEST == fenced ]]; then /usr/bin/sandbox-exec -f "$FENCE" "\${@//192.168.5.2/127.0.0.1}"; else "\${@//192.168.5.2/127.0.0.1}"; fi ;;
      'sudo /opt/vmrun/guest.sh seal') [[ $REFUSES == later ]] && echo 1 > "$home/ha.pid"; exit 0 ;;
      *) exit 0 ;;
    esac ;;
  delete) kill "$(cat "$home/real.pid")"; : > "$LIMA_HOME/name" ;;
esac
`;
  const go = async (o: { guest?: 'fenced' | 'free'; refuses?: string; host?: string } = {}) => {
    const at = folder();
    const [bin, lima, out, tool] = ['bin', 'lima', 'out', 'tool'].map((d) => (mkdirSync(join(at, d)), join(at, d)));
    writeFileSync(join(bin!, 'limactl'), LIMACTL, { mode: 0o755 });
    spawnSync('/bin/bash', ['-c', 'git init -q . && git -c user.name=p -c user.email=p@example.com commit -q --allow-empty -m x && git bundle create -q ../b HEAD'], { cwd: tool });
    writeFileSync(join(at, 'r.json'), '{}');
    const mac = portOf(await serve({ port: 0, host: '127.0.0.1' }));
    const env = { PATH: `${bin}:${PATH}`, HOME: at, LIMA_HOME: lima!, XDG_STATE_HOME: at, VMRUN_MIN_FREE_GIB: '0', VMRUN_WAIT_S: '1', DID: join(at, 'did'), MAC: String(mac), GUEST: o.guest ?? 'fenced', FENCE: join(out!, 'fence.sb'), REFUSES: o.refuses ?? '' };
    const child = spawn('/bin/bash', [join(o.host ?? HOST, 'launch.sh'), '--bundle', join(at, 'b'), '--recipe', join(at, 'r.json'), '--tool', tool!, '--out', out!], { env, cwd: '/', stdio: ['ignore', 'ignore', 'pipe'] });
    let said = '';
    child.stderr.on('data', (d) => (said += d));
    const [code] = (await once(child, 'close')) as [number | null];
    const did = readFileSync(join(at, 'did'), 'utf8').trim().split('\n').map((l) => l.trim());
    return { code, said, did, started: existsSync(join(lima!, 'start-reaches')) && readFileSync(join(lima!, 'start-reaches'), 'utf8') };
  };

  it('starts Lima inside the fence, and asks as root in the VM before any file goes in', async () => {
    const r = await go();
    expect(r.started).toBe('EPERM');
    expect(r.said).not.toContain('the wall on this Mac');
    const asks = r.did.findIndex((l) => l.includes('sudo bash -c'));
    expect(asks).toBeGreaterThan(r.did.findIndex((l) => l.startsWith('start ')));
    expect(r.did.slice(asks + 1)[0]).toContain('sudo install -d');
    expect(r.did.at(-1)).toMatch(/^delete -f trimates-/);
  }, 30_000);

  it('stops, and deletes the VM, when the VM reaches this Mac', async () => {
    const r = await go({ guest: 'free' });
    expect(r.code).toBe(4);
    expect(r.said).toContain('launch: the wall on this Mac: the VM could reach this Mac, so nothing of the project went in');
    expect(r.did.some((l) => l.includes('sudo install'))).toBe(false);
    expect(r.did.at(-1)).toMatch(/^delete -f trimates-/);
  }, 30_000);

  it('starts nothing of the project without the fence, or once another process carries the network', async () => {
    const said = 'launch: the wall on this Mac: the fence that keeps the VM from this Mac is not there, so the project was not started';
    const host = join(folder(), 'host');
    cpSync(HOST, host, { recursive: true });
    const launch = readFileSync(join(HOST, 'launch.sh'), 'utf8');
    const unproved = launch.replace(/^mac_prove .*$/m, '').replace('"$SANDBOX_EXEC" -f "$out/fence.sb" ', '');
    expect(unproved).not.toBe(launch);
    writeFileSync(join(host, 'launch.sh'), unproved);
    const without = await go({ host });
    expect(without).toMatchObject({ code: 4, said: expect.stringContaining(said) });
    expect(without.said).not.toMatch(/^launch: (install|run)$/m);
    const later = await go({ refuses: 'later' });
    expect(later).toMatchObject({ code: 4, said: expect.stringContaining(said) });
    expect(later.said).toMatch(/^launch: install$/m);
    expect(later.said).not.toMatch(/^launch: run$/m);
    expect((await go()).said).toMatch(/^launch: run$/m);
  }, 60_000);

  // Lima's own reading of the rule is not tried here; what it reads is.
  it("tells Lima to ignore a port the VM opens on every address, and which port is the VM's", async () => {
    const at = folder();
    writeFileSync(join(at, 'l.yaml'), readFileSync(join(HOST, 'lima.yaml')));
    expect(await wall(`export LIMA_HOME=${at}/lima; mac_wall ${at}/l.yaml`, at)).toMatchObject({ code: 0 });
    const yaml = readFileSync(join(at, 'l.yaml'), 'utf8');
    expect(yaml).toMatch(/portForwards:\n  - guestPortRange: \[1, 65535\]\n    guestIP: 0\.0\.0\.0\n    guestIPMustBeZero: false\n    ignore: true\n/);
    const port = yaml.match(/^ssh:\n  localPort: (\d+)$/m)?.[1];
    expect(readFileSync(join(at, 'fence.sb'), 'utf8')).toContain(`(allow network-outbound (remote tcp4 "localhost:${port}"))`);
  });

  it('has one way to start a VM, and tells of a kept one', () => {
    const launch = readFileSync(join(HOST, 'launch.sh'), 'utf8');
    expect(launch.match(/limactl (start|restart|clone|create)\b.*/g)).toEqual([expect.stringMatching(/^limactl start --tty=false --name "\$name"/)]);
    expect(launch).toMatch(/"\$SANDBOX_EXEC" -f "\$out\/fence\.sb" limactl start /);
    expect(launch).toMatch(/say "kept \$name .*started again by hand, it can reach this Mac/);
  });
});
