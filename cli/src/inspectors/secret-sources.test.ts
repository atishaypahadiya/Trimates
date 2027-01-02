import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { isProgram, secretSources, withSecretSources } from './secret-sources.js';
import { countOf, type Finding, type InspectorResult } from './types.js';

const dirs: string[] = [];
const project = (files: Record<string, string>) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-sources-')));
  dirs.push(d);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(d, f)), { recursive: true });
    writeFileSync(join(d, f), text);
  }
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PROGRAM = "import { db } from './db';\nexport async function rotate(id: string) {\n  return db.query('select * from keys where id = $1', [id]);\n}\n";
const PEM = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');

describe('a source file closed only by the word secret', () => {
  it('is opened with the folders on the way to it, and nothing else with such a name is', () => {
    const d = project({
      'src/rotate-secret.ts': PROGRAM,
      'src/secrets/store/index.ts': PROGRAM,
      'migrations/0007_secrets.sql': 'create table secrets (id int);\n',
      'src/plain.ts': PROGRAM,
      'secret.json': '{"a":"b"}',
      'secrets.yaml': 'a: b',
      '.env.secret.ts': PROGRAM,
      '.secrets/a.ts': PROGRAM,
      'secret/credentials.json': '{}',
      'secret/id_rsa': 'x',
      'node_modules/a/secret.js': PROGRAM,
    });
    const got = secretSources(d);
    expect(got.files.sort()).toEqual(['migrations/0007_secrets.sql', 'src/rotate-secret.ts', 'src/secrets/store/index.ts']);
    expect(got.folders.sort()).toEqual(['src/secrets', 'src/secrets/store']);
  });

  it('is none where it holds a key, a list of settings or anything but a program under that ending', () => {
    for (const text of [
      `${PEM}\nMIIEowIBAAKCAQEA\n`,
      `export const key = \`${PEM}\nMIIEowIBAAKCAQEA\`;\n`,
      'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ==\n',
      'MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSk\n',
      'SESSION_SECRET=abcdefgh12345678\nPORT=3000\n',
      'export SESSION_SECRET=abcdefgh12345678\n',
      '{ "client_secret": "abcdefgh12345678" }\n',
      'const a = `never ended',
      'const a = 1; /* never ended',
      'const a = 1;\0',
      '',
    ])
      expect(isProgram('secret.ts', text), text).toBe(false);
    expect(isProgram('secret.sql', 'abcdefgh12345678')).toBe(false);
  });

  it('is none through a link, under a second name, or past the size read', () => {
    const d = project({ 'real.ts': PROGRAM, 'other.ts': PROGRAM, 'big-secret.ts': `${PROGRAM}//${'x'.repeat(300 * 1024)}` });
    symlinkSync(join(d, 'real.ts'), join(d, 'link-secret.ts'));
    linkSync(join(d, 'other.ts'), join(d, 'twin-secret.ts'));
    expect(secretSources(d)).toEqual({ files: [], folders: [] });
  });
});

describe('what is passed on of a run that read them', () => {
  const V = 'blue-Door-7';
  const f = (file: string, extra: Partial<Finding> = {}): Finding => ({ rule: 'no-timeout', severity: 'medium', file, line: 2, message: `fetch('${V}') waits`, ...extra });
  const of = (findings: Finding[], extra: Partial<InspectorResult> = {}): InspectorResult => ({ status: findings.length ? 'findings' : 'pass', counts: countOf(findings), findings, ms: 1, raw: [], ...extra });
  const both = (shut: InspectorResult, open: InspectorResult) => withSecretSources({ folder: project({ 'src/pay.ts': PROGRAM, 'src/rotate-secret.ts': PROGRAM }), name: 'Erlang', checks: ['no-timeout'], shut, open });

  it('is which check, where, and nothing it said, showed, edited or named a route by', () => {
    const open = of([f('src/rotate-secret.ts', { snippet: V, routes: [`GET /hook/${V}`], ready: [{ file: 'src/rotate-secret.ts', line: 1, column: 1, length: 0, replace: V }], cause: { file: V, line: 1 }, joined: V })], { raw: [V], partial: `${V} could not be read` });
    const got = both(of([]), open);
    expect(JSON.stringify(got)).not.toContain(V);
    expect(got.findings).toEqual([{ rule: 'no-timeout', severity: 'medium', file: 'src/rotate-secret.ts', line: 2, joined: 'open 0', message: expect.stringContaining('own words are left out') }]);
    expect(got).toMatchObject({ status: 'findings', counts: { medium: 1 }, partial: expect.stringContaining('could not judge everything') });
  });

  it('keeps what it could do to people, so it stands in its place in the report', () => {
    expect(both(of([]), of([f('src/rotate-secret.ts', { harm: 'down' })])).findings.map((x) => x.harm)).toEqual(['down']);
  });

  it('keeps the words of the run with them closed, and drops what that one was wrong about', () => {
    const plain = { ...f('src/pay.ts'), message: 'said without them' };
    const got = both(of([plain, { ...plain, line: 9 }], { partial: 'src/rotate-secret.ts could not be read' }), of([f('src/pay.ts')]));
    expect(got.findings).toEqual([plain]);
    expect(got.partial).toBeUndefined();
  });

  it('leaves out a finding whose place is a name and no file, and says so', () => {
    const got = both(of([]), of([f(`GET /hook/${V}`), f(`../${V}`), f('src/pay.ts', { rule: 'blue-door-7' }), f('src/pay.ts', { line: 48392011 })]));
    expect(got.findings).toEqual([]);
    expect(got.partial).toMatch(/^4 more findings at no place in a file/);
    expect(JSON.stringify(got)).not.toContain(V);
  });

  it('loses nothing the other run found where this one stopped part of the way', () => {
    const plain = { ...f('src/pay.ts'), message: 'said without them' };
    expect(both(of([plain]), of([], { partial: V }))).toMatchObject({ status: 'findings', findings: [plain], counts: { medium: 1 } });
  });

  it('counts one fault at several places as one, as it does elsewhere', () => {
    const got = both(of([]), of([f('src/pay.ts', { joined: 'a' }), f('src/rotate-secret.ts', { joined: 'a' })]));
    expect(got.counts.medium).toBe(1);
  });

  it('is nothing where it failed, and the other run stands', () => {
    const got = both(of([]), of([], { status: 'error', error: V }));
    expect(got.partial).toBe('the source files with "secret" in their path were not judged: Erlang failed on them');
    expect(JSON.stringify(got)).not.toContain(V);
  });
});
