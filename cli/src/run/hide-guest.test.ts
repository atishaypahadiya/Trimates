import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { envFileValues, hiding, hidingShapes, locatedValues } from '../inspectors/env-examples.js';
import { makeRepo } from '../test/corpus.js';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { hideIn, hider, plainWords, secretValues } from '../../vmrun/guest/hide.mjs';
// @ts-expect-error: the guest's own script, plain JavaScript run by node in the VM
import { lastFrom, needFrom } from '../../vmrun/guest/start.mjs';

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
    ]) expect(plainWords(l)).toBe(l);
    const never = randomBytes(9).toString('base64url');
    for (const l of [`Error: login failed for ${never}`, `failed with password=abc12`, `error: token: "x9y8"`, `Error at postgres://app:${never}@db/x`, `fatal: bad key ${stripe}`, `Error: Authorization: Bearer ab12`, 'Error: no such user hunter22']) {
      expect(plainWords(l)).toContain('[hidden]');
      expect(plainWords(l)).not.toMatch(new RegExp(`${never}|abc12|x9y8|${stripe}|ab12|hunter22`));
    }
    expect(needFrom(`Error: could not log in as ${never}`, [])).toBe('Error: could not log in as [hidden]');
    expect(lastFrom(`stopping, key ${never}`)).toBe('stopping, key [hidden]');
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
