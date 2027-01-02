import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import type { Held, Judge } from '../run/held.js';
import { ITTEN_HELD } from './itten.js';
import { inspect } from './runner.js';

const dirs: string[] = [];
const temp = () => (dirs.push(realpathSync(mkdtempSync(join(tmpdir(), 'trimates-design-')))), dirs.at(-1)!);
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const V = 'blue-door-7741';
const PROGRAM = `export const phrase = '${V}';\n`;
// Says which files it could read, as places of the lock: of a run with them open no other word comes back.
const READER = `import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const places = JSON.parse(readFileSync(after('--files'), 'utf8')).flatMap((file) => { try { console.log(readFileSync(file, 'utf8')); return [{ file, line: 1 }]; } catch { return []; } });
writeFileSync(join(after('--out'), 'report.json'), JSON.stringify({ schema: 'report/1', specialist: 'itten', version: '0.0.0', status: 'complete', subject: 'source', started: '', findings: [], itten: { held: [{ check: 'label-loose', file: 'a.ejs', state: 'holds', places }] } }));
`;

it('reads source files that only the word secret closed, and no env file, key or credentials, and passes on nothing out of them', async () => {
  const project = temp();
  const files: Record<string, string> = {
    'a.ejs': '<p>',
    'src/secrets.ts': PROGRAM,
    'src/secret/index.ts': PROGRAM,
    '.env': `PHRASE=${V}\n`,
    'server.pem': V,
    'credentials.json': `{"a":"${V}"}`,
    'client-secret.json': `{"a":"${V}"}`,
    'src/key-secret.ts': `export const key = \`${['-----BEGIN', 'PRIVATE KEY-----'].join(' ')}\n${V}\`;\n`,
  };
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(project, f)), { recursive: true });
    writeFileSync(join(project, f), text);
  }
  const script = join(temp(), 'held.mjs');
  writeFileSync(script, READER);
  let judge: Judge | undefined;
  const lines: string[] = [];
  const r = await inspect({ adapter: ITTEN_HELD, path: script, target: project, files: Object.keys(files), locks: [{ check: 'label-loose', file: 'a.ejs' }], env: { PATH: process.env.PATH }, home: temp(), trimatesHome: temp(), onReport: (j) => void (judge = j), onLine: (l) => void lines.push(l) }).done;
  const held = judge!({ check: 'label-loose', file: 'a.ejs' }) as Extract<Held, { state: 'holds' }>;
  expect(held.twins!.map((t) => t.file).sort()).toEqual(['a.ejs', 'src/secret/index.ts', 'src/secrets.ts']);
  expect(JSON.stringify([r, held, lines])).not.toContain(V);
});
