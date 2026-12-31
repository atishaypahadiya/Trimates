import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { envFileValues, hiding, hidingShapes, locatedValues } from '../inspectors/env-examples.js';
import { makeRepo } from '../test/corpus.js';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { codeNames, hideIn, hider, plainWords, secretValues } from '../../vmrun/guest/hide.mjs';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { needFrom } from '../../vmrun/guest/start.mjs';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { lastLines, logLines } from '../../vmrun/guest/reasons.mjs';

const HIDE = new URL('../../vmrun/guest/hide.mjs', import.meta.url).pathname;
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
const word = randomBytes(12).toString('hex');
const stripe = `sk_live_${randomBytes(12).toString('hex')}`;
const FILES = {
  '.env': `DB_PASSWORD=${word}\nMAIL="two words here"\n`,
  '.env.example': 'API_URL=https://user:pa55@api.example.com/v1?key=abcdef123\n# OLD=commented-value\n',
  'apps/web/.env.local': "TOKEN='q8-local-token' # note\n",
  'server.js': `const a = 1;\nconst token = 'correcthorsebattery';\nconst long = "${'x'.repeat(30)}";\n`,
};
const project = (files: Record<string, string> = FILES) => {
  const r = makeRepo('hide', files);
  made.push(r.root);
  return r.project;
};
const git = (dir: string, ...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
const LOCATED = [{ file: 'server.js', line: 2, column: 16, length: 19 }, { file: 'server.js', line: 3 }, { file: '../out', line: 1 }];

// GPT review of e36bf4f6, finding 2: secrets were hidden only on the Mac, in what the VM had already sent.
describe("what the VM hides before anything leaves it", () => {
  it('knows every value the Mac hides, from the same files', () => {
    const dir = project();
    const mac = new Set([...envFileValues(dir), ...locatedValues(dir, LOCATED)]);
    const guest = new Set(secretValues(dir, LOCATED) as string[]);
    expect([...mac].filter((v) => !guest.has(v))).toEqual([]);
    expect([...guest].filter((v) => !mac.has(v))).toEqual([]);
    expect(guest.has('correcthorsebattery')).toBe(true);
    const text = `at ${word} with ${stripe} on postgres://u:p@x@h/db and ghp_${'a'.repeat(36)}`;
    expect(hider([...guest])(text)).toBe(hidingShapes(hiding([...mac].sort((a, b) => b.length - a.length))(text)));
  });

  // The Mac's hiding and the guest's, on the same project: both must hide the same.
  const both = (files: Record<string, string>, located: { file: string; line: number; column?: number; length?: number }[] = []) => {
    const dir = project(files);
    const mac = [...new Set([...envFileValues(dir), ...locatedValues(dir, located)])].sort((a, b) => b.length - a.length);
    const guest = secretValues(dir, located) as string[];
    expect([...guest].sort()).toEqual([...mac].sort());
    const sides = [(s: string) => hidingShapes(hiding(mac)(s)), hider(guest) as (s: string) => string];
    return (text: string) => {
      const [a, b] = sides.map((hide) => hide(text));
      expect(b).toBe(a);
      return a!;
    };
  };

  it('hides a password, token, key or PIN of 4 characters or more, and leaves the words of plain settings', () => {
    const hide = both(
      {
        '.env': 'DB_PASSWORD=kx92pQ\nADMIN_PIN=4417\nuserPin: 8306\nMAIL_PASS="zq7!" # old\nAPIKEY=test\nUSE_TOKEN=true\nNODE_ENV=development\nSHIPPING=slow\nTOKEN=ab1\nWORD=correcthorse\n',
        'config.js': "const db = { password: 'mN4x' };\nlogin('hV8s2');\n",
      },
      [{ file: 'config.js', line: 1 }, { file: 'config.js', line: 2, column: 8, length: 5 }],
    );
    expect(hide('login failed for admin with kx92pQ')).toBe('login failed for admin with [hidden]');
    expect(hide('PIN 4417 refused')).toBe('PIN [hidden] refused');
    for (const v of ['8306', 'zq7!', 'mN4x', 'hV8s2', 'correcthorse']) expect(hide(`saw ${v} here`), v).toBe('saw [hidden] here');
    expect(hide('signed in with test')).toBe('signed in with [hidden]');
    for (const plain of ['started in development mode, NODE_ENV=development', 'true', 'slow', 'the latest src/test/a.ts', 'ab1']) expect(hide(plain)).toBe(plain);
  });

  it('hides a value in the other forms it goes out in: URL-encoded, base64, in a Basic header, JSON with escaped slashes, with a colour code inside', () => {
    const v = 'S3cr+t/Value9xYz==';
    const hide = both({ '.env': `API_TOKEN=${v}\nDB_PASSWORD=kx92pQ\nPHRASE=open "sesame" now\n` });
    const b64 = (s: string, form: 'base64' | 'base64url' = 'base64') => Buffer.from(s).toString(form);
    const forms = [
      encodeURIComponent(v),
      encodeURIComponent(v).replace(/%../g, (h) => h.toLowerCase()),
      'S3cr%2Bt/Value9xYz%3D%3D',
      '%533cr+t/Value9xYz==',
      v.replace(/\//g, '\\/'),
      new URLSearchParams({ q: 'open "sesame" now' }).toString().slice(2),
      JSON.stringify('open "sesame" now').slice(1, -1),
      ...(['base64', 'base64url'] as const).flatMap((form) => ['', 'a', 'ab', 'abc'].flatMap((before) => ['', 'z', 'zz'].flatMap((after) => [b64(before + v + after, form), b64(before + 'kx92pQ' + after, form)]))),
      `S3cr\x1b[31m+t/Val\x1b[0mue9xYz==`,
      `S3cr\\u001b[31m+t/Value9xYz==`,
    ];
    for (const f of forms) expect(hide(`got ${f} back`), f).toBe('got [hidden] back');
    expect(hide(`Authorization: Basic ${b64(`user:${v}`)}`)).toBe('Authorization: Basic [hidden]');
    // One no file holds is hidden too: what follows Basic is a name and a password.
    expect(hide(`authorization: basic ${b64('someone:else')}`)).toBe('authorization: basic [hidden]');
    for (const plain of ['Basic authentication is off', 'Basic understanding', '\x1b[31mred\x1b[0m', 'https://example.com/a%20b?c=%2Fd']) expect(hide(plain)).toBe(plain);
    // Text that is JSON is still JSON after, a base64 value right after an escape included.
    const json = JSON.stringify({ log: `line\n${b64(`x${v}`)}\n${v}\x1b[31m!` });
    expect(JSON.parse(hide(json))).toEqual({ log: expect.stringMatching(/^line\n\[hidden\]\n\[hidden\]/) as string });
  });

  // An app chooses what it prints, and a pass that slowed with the square of it would hold the VM up.
  it('takes no longer than it must on text made to be slow to read', () => {
    const hide = hider([word, 'kx92pQ', 'test']) as (s: string) => string;
    const from = Date.now();
    for (const part of ['x', 'a.b-', 'a://b:', 'a=b%20', 'token=', 'basic ', '\x1b[']) hide(part.repeat(100_000));
    expect(Date.now() - from).toBeLessThan(10_000);
  });

  it('reads a located secret in the commit the scan read, though a fix has moved the line since', () => {
    const dir = project();
    const at = git(dir, 'rev-parse', 'HEAD');
    writeFileSync(join(dir, 'server.js'), "const a = 1;\nconst b = 2;\nconst token = process.env.TOKEN;\n");
    expect(secretValues(dir, LOCATED.slice(0, 1), at)).toContain('correcthorsebattery');
    expect(secretValues(dir, LOCATED.slice(0, 1))).not.toContain('correcthorsebattery');
  });

  it("sends of the app's log only plain words, names and places, and nothing a word like password is given to", () => {
    for (const l of [
      'Error: STORAGE_PROVIDER must be set',
      '[ERROR] The entry-point file at ".open-next/worker.js" was not found.',
      '[ERROR] The directory specified by the "assets.directory" field in your configuration file does not exist:',
      '[lurker] fatal unhandledRejection: Error: LURKER_APNS_KEY must be a value starting with -----BEGIN, or that value base64-encoded',
      'ERROR: appId and masterKey are required',
      'command not found: nx',
      'Error: listen EADDRINUSE: address already in use 127.0.0.1:3000',
      'Error: env/STORAGE_PROVIDER must be equal to constant',
      'the password is not set',
    ]) expect(plainWords(l, new Set(['masterKey']))).toBe(l);
    // A name with capitals inside is one only the project's code can vouch for, or a known error's.
    expect(plainWords('Error: masterKey is required')).toBe('Error: [hidden] is required');
    expect(plainWords('PrismaClientInitializationError: no database')).toBe('PrismaClientInitializationError: no database');
    expect(plainWords('password authentication failed for user "postgres"')).toBe('password authentication failed for user "[hidden]"');
    const never = 'Qxq_HjGaIeHw';
    for (const l of [`Error: login failed for ${never}`, `failed with password=abc12`, `error: token: "x9y8"`, `Error at postgres://app:${never}@db/x`, `fatal: bad key ${stripe}`, `Error: Authorization: Bearer ab12`, 'Error: no such user hunter22']) {
      expect(plainWords(l)).toContain('[hidden]');
      expect(plainWords(l)).not.toMatch(new RegExp(`${never}|abc12|x9y8|${stripe}|ab12|hunter22`));
    }
    expect(needFrom(`Error: could not log in as ${never}`, [])).toBe('Error: could not log in as [hidden]');
    expect(lastLines(logLines(`stopping, key ${never}`), plainWords)).toBe('stopping, key [hidden]');
  });

  it('lets no random value out: 2,000 of them, the same ones each time', () => {
    const value = (i: number, n: number) => createHash('sha512').update(`plain words ${i}`).digest('base64url').slice(0, n);
    const out: string[] = [];
    for (let i = 0; i < 2000; i++) {
      for (const n of [8, 12, 16, 24]) for (const l of [`Error: login failed for ${value(i, n)}`, `could not log in as ${value(i, n)}`, `Access denied with "${value(i, n)}"`]) if (plainWords(l).includes(value(i, n))) out.push(l);
      for (const n of [12, 16, 24]) if (plainWords(`Error: bad thing ${value(i, n)}`).includes(value(i, n))) out.push(value(i, n));
    }
    expect(out).toEqual([]);
  });

  it('takes a name from the code itself and never from the text in its quotes', () => {
    const dir = project({ 'a.js': "const masterKey = 'QxqHjGaIeHw'; // tellNoOne\nconst t = `HjGaIeHwQxq`;\n", 'b.md': 'notCodeName' });
    expect([...codeNames(dir)].sort()).toEqual(['masterKey']);
  });

  it("hides in a report's words and leaves what names a finding", () => {
    const hide = hider([word]);
    expect(hideIn({ findings: [{ check: 'error-detail', message: `shows ${word}`, where: { endpoints: [{ method: 'GET', route: `/${word}` }] } }], n: 2 }, hide)).toEqual({ findings: [{ check: 'error-detail', message: 'shows [hidden]', where: { endpoints: [{ method: 'GET', route: `/${word}` }] } }], n: 2 });
  });

  it('hides in the files and lines themselves, and sends nothing when what to hide cannot be read', () => {
    const dir = project();
    const at = mkdtempSync(join(tmpdir(), 'trimates-hide-'));
    made.push(at);
    const f = (n: string) => join(at, n);
    const run = (args: string[], input = '') => spawnSync(process.execPath, [HIDE, ...args], { input, encoding: 'utf8' });
    writeFileSync(f('recipe.json'), JSON.stringify({ secrets: { at: git(dir, 'rev-parse', 'HEAD'), located: LOCATED } }));
    expect(run(['collect', dir, f('recipe.json'), f('values')]).status).toBe(0);
    writeFileSync(f('in.json'), JSON.stringify({ message: `says ${word} and correcthorsebattery` }));
    expect(run(['json', f('values'), f('in.json'), f('out.json')]).status).toBe(0);
    expect(JSON.parse(readFileSync(f('out.json'), 'utf8'))).toEqual({ message: 'says [hidden] and [hidden]' });
    expect(run(['lines', f('values')], `guest: stage probe\nnpm error ${word}\n`).stdout).toBe('guest: stage probe\nnpm error [hidden]\n');
    const listener = { port: 3000, sockets: [], procs: [{ pid: 1, ppid: 0, cwd: 'L3Nydg==', argv: Buffer.from(`node\0server.js\0--key=${word}\0`).toString('base64') }] };
    const sent = JSON.parse(run(['listener', f('values')], JSON.stringify(listener)).stdout) as typeof listener;
    expect(Buffer.from(sent.procs[0]!.argv, 'base64').toString()).toBe('node\0server.js\0--key=[hidden]\0');
    expect({ ...sent, procs: [] }).toEqual({ ...listener, procs: [] });
    writeFileSync(f('values'), 'not json');
    expect(run(['json', f('values'), f('in.json'), f('none.json')]).status).not.toBe(0);
    expect(run(['lines', f('values')], `npm error ${word}\n`).stdout).not.toContain(word);
  });
});
