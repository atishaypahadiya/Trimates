import { describe, expect, it } from 'vitest';
import { standingIn } from './stands-in.js';
import type { ProvedFinding } from './types.js';

const tree = (files: Record<string, string>) => ({ files: Object.keys(files), read: (f: string) => files[f] });
const at = (file: string, more: Partial<ProvedFinding> = {}): ProvedFinding => ({ rule: 'open-route', severity: 'high', file, message: 'm', inspector: 'kerckhoffs', proof: { state: 'couldnt-test', reason: 'r' }, ...more });
const APP = { 'package.json': '{"scripts":{"start":"node src/server.js"}}', 'src/server.js': "import './db.js';", 'src/db.js': '' };
const judge = (files: Record<string, string>, file: string, more: Partial<ProvedFinding> = {}, o: { rel?: string; started?: string[] } = {}) => standingIn(tree({ ...APP, ...files }), o.rel ?? '', o.started ?? [])(at(file, more));

describe('what is a test or an example, and not the app', () => {
  it('goes by the folders and the file names that say so', () => {
    for (const f of ['test/a.js', 'tests/deep/a.js', 'src/__tests__/a.js', 'spec/a.js', 'e2e/a.ts', 'apps-e2e/a.ts', 'cypress/a.ts', 'packages/x/fixtures/bad/server.js', 'src/__fixtures__/a.js', 'mocks/a.js', 'src/__mocks__/a.js', 'src/cart.test.ts', 'src/cart.spec.tsx'])
      expect([f, judge({ [f]: '' }, f)]).toEqual([f, 'test']);
    for (const f of ['examples/shop/server.js', 'example/a.js', 'packages/x/samples/a.js']) expect([f, judge({ [f]: '' }, f)]).toEqual([f, 'example']);
    for (const f of ['src/db.js', 'src/latest/a.js', 'src/contest.js', 'src/test-drive.js', 'demo/a.js']) expect([f, judge({ [f]: '' }, f)]).toEqual([f, undefined]);
  });
  it('takes what a framework serves by its place as the app', () => {
    for (const f of ['app/tests/page.tsx', 'src/app/api/examples/route.ts', 'src/pages/tests/index.tsx', 'src/routes/examples/a.ts']) expect([f, judge({ [f]: '' }, f)]).toEqual([f, undefined]);
    expect(judge({ 'src/app/api/cart/route.test.ts': '' }, 'src/app/api/cart/route.test.ts')).toBe('test');
  });
  it('takes a file that the code of the app brings in as the app, and what that one brings in', () => {
    const files = { 'src/db.js': "import '../examples/seed.js';", 'examples/seed.js': "import './rows.js';", 'examples/rows.js': '', 'examples/other.js': '' };
    expect(['examples/seed.js', 'examples/rows.js', 'examples/other.js'].map((f) => judge(files, f))).toEqual([undefined, undefined, 'example']);
    expect(judge({ 'src/Page.vue': "<script>import x from '../mocks/x.js'</script>", 'mocks/x.js': '' }, 'mocks/x.js')).toBeUndefined();
  });
  it('does not take a file for the app because a test brings it in', () => {
    expect(judge({ 'src/a.test.js': "import '../fixtures/x.js';", 'fixtures/x.js': '' }, 'fixtures/x.js')).toBe('test');
  });
  it('takes a file that a start script or main names as the app', () => {
    expect(judge({ 'package.json': '{"scripts":{"start":"node examples/server.js"}}', 'examples/server.js': "import './a.js'", 'examples/a.js': '' }, 'examples/a.js')).toBeUndefined();
    expect(judge({ 'package.json': '{"main":"./fixtures/index.js"}', 'fixtures/index.js': '' }, 'fixtures/index.js')).toBeUndefined();
    expect(judge({ 'package.json': '{"scripts":{"test":"node tests/all.js"}}', 'tests/all.js': '' }, 'tests/all.js')).toBe('test');
    expect(judge({ Dockerfile: 'CMD ["node", "examples/server.js"]', 'examples/server.js': '' }, 'examples/server.js')).toBeUndefined();
  });
  it('is not led by the package.json of an example', () => {
    expect(judge({ 'examples/shop/package.json': '{"scripts":{"start":"node server.js"}}', 'examples/shop/server.js': '' }, 'examples/shop/server.js')).toBe('example');
  });
  it('takes the folder of an app that Trimates starts as the app, but not the tests in it', () => {
    const files = { 'examples/shop/server.js': '', 'examples/shop/test/a.js': '', 'examples/blog/server.js': '' };
    const of = (f: string) => judge(files, f, {}, { started: ['examples/shop'] });
    expect(['examples/shop/server.js', 'examples/shop/test/a.js', 'examples/blog/server.js'].map(of)).toEqual([undefined, 'test', 'example']);
  });
  it('judges by the path inside the folder that was asked for', () => {
    expect(judge({ 'examples/shop/server.js': '', 'examples/shop/test/a.js': '' }, 'server.js', {}, { rel: 'examples/shop' })).toBeUndefined();
    expect(judge({ 'examples/shop/server.js': '', 'examples/shop/test/a.js': '' }, 'test/a.js', {}, { rel: 'examples/shop' })).toBe('test');
  });
  it('takes nothing for an example where there is nothing else', () => {
    const files = { 'package.json': '{}', 'eslint.config.js': '', 'examples/a/server.js': '', 'examples/b/server.js': '', 'README.md': '' };
    expect(standingIn(tree(files), '', [])(at('examples/a/server.js'))).toBeUndefined();
  });
});

describe('what always counts as the app', () => {
  const files = { 'fixtures/a.js': '', 'fixtures/.env': '' };
  it('is a leaked key or password, wherever it is', () => {
    for (const rule of ['secret-in-repo', 'secret-in-history', 'secret-in-bundle', 'live-key-in-tests', 'google-api-key', 'secret-public-prefix']) expect([rule, judge(files, 'fixtures/a.js', { rule })]).toEqual([rule, undefined]);
    expect(judge(files, 'fixtures/a.js', { rule: 'some-new-check', secret: true })).toBeUndefined();
  });
  it('is what a whole project lacks, though it is told at a line of an example', () => {
    const where = { ...files, 'apps/web/src/a.js': '', 'examples/shop/a.js': '' };
    for (const project of ['.', 'apps/web']) expect([project, judge(where, 'fixtures/a.js', { project })]).toEqual([project, undefined]);
    for (const project of ['examples/shop', 'fixtures', 'no/folder', 'GET /a']) expect([project, judge(where, 'fixtures/a.js', { project })]).toEqual([project, 'test']);
  });
  it('is what the running app showed', () => {
    expect(judge(files, 'fixtures/a.js', { proof: { state: 'proved' } })).toBeUndefined();
    expect(judge(files, 'fixtures/a.js', { proof: { state: 'couldnt-test', reason: 'r', saw: true } })).toBeUndefined();
    expect(judge(files, 'fixtures/a.js', { seen: ['GET /a'] })).toBeUndefined();
  });
  it('is what stands on no file of the commit, and a check that did not run', () => {
    expect(judge(files, 'GET /tests/a')).toBeUndefined();
    expect(judge(files, 'tests/gone.js')).toBeUndefined();
    expect(judge(files, 'fixtures/a.js', { notRun: { what: 'advisories', packages: 1 } })).toBeUndefined();
  });
  it('is a folder of tests where the code is too much to follow, but not a file that says it is a test', () => {
    const many = Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`src/f${i}.js`, '']));
    expect(judge({ ...many, 'fixtures/a.js': '', 'src/a.test.js': '' }, 'fixtures/a.js')).toBeUndefined();
    expect(judge({ ...many, 'fixtures/a.js': '', 'src/a.test.js': '' }, 'src/a.test.js')).toBe('test');
  });
});
