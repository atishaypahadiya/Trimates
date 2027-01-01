import { describe, expect, it } from 'vitest';
import { sourcesOf } from './full-strength.js';
import { testOnly } from './test-only.js';

const ENV = 'api/clock-environment.js';
const BASE = {
  'api/main.ts': "import { at } from './time';\nlisten(at);",
  'api/time.ts': 'export const at = 1;',
  'api/time.spec.ts': "/**\n * @jest-environment <rootDir>/clock-environment.js\n */\nimport { at } from './time';",
  [ENV]: 'this.was = process.env.ZONE;',
};
const files = (more: Record<string, string | undefined> = {}) => {
  const all: Record<string, string | undefined> = { ...BASE, ...more };
  return { files: Object.keys(all), read: (f: string) => all[f] };
};
const only = (more?: Record<string, string | undefined>) => [...testOnly(files(more))];

describe('the files that only tests lead to', () => {
  it('are those a test or its configuration names and nothing else does', () => {
    expect(only()).toEqual([ENV]);
    expect(only({ 'api/time.spec.ts': '', 'api/jest.config.ts': "export default { testEnvironment: '<rootDir>/clock-environment.js' };" })).toEqual([ENV]);
    expect(sourcesOf(files())).not.toContain(ENV);
    expect(only({ 'api/main.ts': "const load = new Function('s', 'return import(s)') as (s: string) => Promise<any>;\nload('tables');" })).toEqual([ENV]);
  });

  it('are told beside a method called import, and a require made for a module', () => {
    expect(only({ 'api/main.ts': "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nrequire('pg');\nclass A { public async import(rows: Row[]) { return this.store.import(rows); } }" })).toEqual([ENV]);
  });

  it('do not hold what a test only imports, as a page that nothing else names', () => {
    expect(only({ 'pages/clock.ts': 'process.env.ZONE', 'pages/clock.spec.ts': "import page from './clock';" })).toEqual([ENV]);
  });

  it.each<[string, Record<string, string | undefined>]>([
    ['the app loads it too', { 'api/main.ts': "import './clock-environment';" }],
    ['a script starts it', { 'package.json': '{"scripts":{"start":"node -r ./api/clock-environment.js api/main.js"}}' }],
    ['the image does', { Dockerfile: 'CMD ["node", "-r", "./clock-environment.js", "main.js"]' }],
    ['the app loads a name made at run time', { 'api/main.ts': 'await import(name);' }],
    ['the app puts a name together', { 'api/main.ts': 'require(`./${kind}-environment`);' }],
    ['a require of another name is made', { 'api/main.ts': 'const load = createRequire(import.meta.url);\nload(name);' }],
    ['a name is put together with +', { 'api/main.ts': "require('./' + kind);" }],
    ['the app loads whole folders', { 'api/main.ts': 'app.register(autoLoad, { dir });' }],
    ['a hidden import is given more than names written out', { 'api/main.ts': "const load = new Function('s', 'return import(s)');\nload('tables');\nload(name);" }],
    ['another file can use the hidden import', { 'api/main.ts': "export const load = new Function('s', 'return import(s)');" }],
    ['a file could not be read', { 'api/big.ts': undefined }],
    ['no test names it', { 'api/time.spec.ts': '' }],
  ])('do not hold one when %s', (_, more) => {
    expect(only(more)).toEqual([]);
    expect(sourcesOf(files(more))).toContain(ENV);
  });
});
