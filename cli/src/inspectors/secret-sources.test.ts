import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { inSources, sameSources, secretSources, valuesOfSource } from './secret-sources.js';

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
    expect(got.files.map((f) => f.file).sort()).toEqual(['migrations/0007_secrets.sql', 'src/rotate-secret.ts', 'src/secrets/store/index.ts']);
    expect(got.folders.sort()).toEqual(['src/secrets', 'src/secrets/store']);
    expect(inSources(got.files, './src/rotate-secret.ts')).toBe(true);
    expect(inSources(got.files, 'src/plain.ts')).toBe(false);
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
      expect(valuesOfSource('secret.ts', text), text).toBeUndefined();
    expect(valuesOfSource('secret.sql', 'abcdefgh12345678')).toBeUndefined();
  });

  it('is none through a link, under a second name, or past the size read', () => {
    const d = project({ 'real.ts': PROGRAM, 'other.ts': PROGRAM, 'big-secret.ts': `${PROGRAM}//${'x'.repeat(300 * 1024)}` });
    symlinkSync(join(d, 'real.ts'), join(d, 'link-secret.ts'));
    linkSync(join(d, 'other.ts'), join(d, 'twin-secret.ts'));
    expect(secretSources(d)).toEqual({ files: [], folders: [], values: [] });
  });

  it('has every value hidden where it holds nothing but values, and of a program only what is a key', () => {
    const values = valuesOfSource('secrets.ts', "// ours\nexport const SECRETS = Object.freeze({ house: 'blue-Door', pin: 12345678, line: `two words9x`, list: ['a\\x62cdE'] } as const);\n")!;
    for (const v of ['blue-Door', '12345678', 'two words9x', 'abcdE']) expect(values).toContain(v);
    const program = valuesOfSource('secrets.ts', `${PROGRAM}const apiKey = 'short-1';\nconst h = 'zq81mfk20slw93hf7';\nconst table = 'user_settings';\n`)!;
    expect(program).toEqual(expect.arrayContaining(['short-1', 'zq81mfk20slw93hf7']));
    expect(program).not.toContain('user_settings');
    expect(program).not.toContain('select * from keys where id = $1');
  });

  it('has the rows a migration writes hidden, and none of its plain words', () => {
    const values = valuesOfSource('7_secrets.sql', "create policy p on t to authenticated using (role = 'authenticated');\ninsert into vault values ('house', 'it''s-Mine-9');\n")!;
    expect(values).toContain("it''s-Mine-9");
    expect(values).not.toContain('authenticated');
  });

  it('is known to have changed while a run went on', () => {
    const d = project({ 'a-secret.ts': PROGRAM });
    const { files } = secretSources(d);
    expect(sameSources(d, files)).toBe(true);
    writeFileSync(join(d, 'a-secret.ts'), `${PROGRAM}export const more = 1;\n`);
    expect(sameSources(d, files)).toBe(false);
  });
});
