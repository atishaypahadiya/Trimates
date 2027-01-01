import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error the VM's own program, plain JavaScript
import { unnamed } from '../../vmrun/guest/named.mjs';
import { atFullStrength, heldBack } from './full-strength.js';
import type { ProvedFinding } from './types.js';
import { freeIn } from './unnamed.js';

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'named-'));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  return root;
}
const NAME = 'STACK_PROJECT_NAME';
const QUIET = { 'node_modules/a/index.js': 'module.exports = process.env.OTHER;' };

describe('the settings that no installed package names', () => {
  const left = (files: Record<string, string>, names = [NAME], more = {}) => unnamed(tree({ ...QUIET, ...files }), names, more);

  it('are those left when every package was read', () => {
    expect(left({})).toEqual([NAME]);
    expect(left({}, [NAME, 'OTHER'])).toEqual([NAME]);
  });

  it.each<[string, Record<string, string>]>([
    ['a package that reads it', { 'node_modules/b/x.cjs': `process.env.${NAME}` }],
    ['one inside another package', { 'node_modules/a/node_modules/c/x.js': `env['${NAME}']` }],
    ['one of a workspace', { 'apps/api/node_modules/d/x.js': `env.${NAME}` }],
    ['one under a folder that starts with a dot', { 'node_modules/.store/e@1/node_modules/e/x.js': `env.${NAME}` }],
    ['a compiled file', { 'node_modules/f/f.node': `\0\x01${NAME}\0` }],
    ['one that takes every name that starts so', { 'node_modules/g/x.js': "Object.keys(env).filter((k) => k.startsWith('STACK_'))" }],
    ['one that puts the rest to it', { 'node_modules/h/x.js': 'env[`STACK_PROJECT_${key}`]' }],
    ['one that writes it small', { 'node_modules/i/x.js': '/^stack_(.+)$/i' }],
    ['one that holds an archive', { 'node_modules/j/lib.tgz': '' }],
    ['packages kept in archives', { '.pnp.cjs': '' }],
  ])('leave out a setting for %s', (_, files) => expect(left(files)).toEqual([]));

  it('are not told by a text for people, and not by a name that only begins alike', () => {
    expect(left({ 'node_modules/b/README.md': NAME, 'node_modules/b/x.js': 'env.STACK_OTHER' })).toEqual([NAME]);
  });

  it('are none when packages lie beside the project, but for the package managers', () => {
    const home = (f: string) => left({}, [NAME], { home: tree({ [f]: '' }) });
    expect(home('.global/lib/node_modules/k/x.js')).toEqual([]);
    expect(home('.npm/_npx/1/node_modules/k/x.js')).toEqual([]);
    expect(home('.cache/node/corepack/v1/pnpm/node_modules/x.js')).toEqual([NAME]);
  });

  it('are none when something could not be read, or there was no time, or nothing is installed', () => {
    let t = 0;
    expect(left({}, [NAME], { now: () => (t += 50), ms: 10 })).toEqual([]);
    expect(unnamed(tree({ 'src/app.js': '' }), [NAME])).toEqual([]);
    const linked = tree({ 'store/a/index.js': '' });
    symlinkSync(join(linked, 'store'), join(linked, 'node_modules'));
    expect(unnamed(linked, [NAME])).toEqual([]);
    const away = tree(QUIET);
    symlinkSync(tree({ 'x.js': `env.${NAME}` }), join(away, 'node_modules', 'k'));
    expect(unnamed(away, [NAME])).toEqual([]);
  });
  it('says why it gave up, so that nothing found and not looked at are told apart', () => {
    const said: string[] = [];
    const tell = (why: string) => void said.push(why);
    unnamed(tree({ ...QUIET, 'node_modules/keel/data.tar.gz': 'x' }), [NAME], { tell });
    unnamed(tree({ ...QUIET }), [NAME], { tell });
    unnamed(tree({ 'src/app.js': '' }), [NAME], { tell });
    expect(said).toEqual(['a packed file is among the packages', '1 of 1 settings are named by no package', 'no installed packages were found']);
  });
});

describe('a proof on a copy with a setting that is not the app’s', () => {
  const finding = { rule: 'nosniff', severity: 'medium', file: 'GET /', message: 'm', inspector: 'kerckhoffs', proof: { state: 'proved' } } as ProvedFinding;
  const judge = (files: Record<string, string | undefined>, free = [NAME], name = NAME, missing = false, state: 'proved' | 'not-reproducible' = 'proved') => {
    const all: Record<string, string | undefined> = { 'src/app.js': "app.get('/', h);", ...files };
    const read = { files: Object.keys(all), read: (f: string) => all[f] };
    const held = heldBack(read, [{ name, from: 'from .env.example' }], true, false, freeIn({ ...read, missing }, new Set(free)));
    return atFullStrength([{ ...finding, proof: { state } }], () => ['GET /'], held)[0]!.proof;
  };

  it('stands when neither the project nor its packages name it, and says so', () => {
    const proof = judge({ '.env.example': `${NAME}=x`, 'README.md': `set ${NAME}`, 'logo.png': undefined });
    expect(proof.state).toBe('proved');
    expect('given' in proof && proof.given).toMatch(new RegExp(`${NAME} .*\\.env\\.example.*neither the project's files nor its packages name`));
  });

  it.each<[string, Record<string, string | undefined>]>([
    ['its code names it', { 'src/other.js': `env.${NAME}` }],
    ['a page that is code does', { 'docs/page.mdx': `{process.env.${NAME}}` }],
    ['a test does', { 'test/a.test.js': `env.${NAME}` }],
    ['a script does', { 'scripts/start.sh': `echo $${NAME}` }],
    ['a compose file gives it to the app', { 'docker/compose.yml': `environment:\n  - ${NAME}=x` }],
    ['a list of settings names it in the other spelling', { 'config/env.json': '{"stackProjectName": 1}' }],
    ['the code takes every name that starts so', { 'src/env.js': "pick(env, 'STACK_')" }],
    ['an env file puts it into another value', { '.env.example': `${NAME}=x\nURL=http://\${${NAME}}/` }],
    ['a file could not be read', { 'src/big.js': undefined }],
  ])('does not when %s', (_, files) => expect(judge(files).state).toBe('couldnt-test'));

  it('does not when a package names it, or the VM did not say', () => {
    expect(judge({}, []).state).toBe('couldnt-test');
  });

  it('does not lift what was not seen', () => {
    expect(judge({}, [NAME], NAME, false, 'not-reproducible').state).toBe('couldnt-test');
  });

  it('does not when the project keeps code somewhere else', () => {
    expect(judge({}, [NAME], NAME, true).state).toBe('couldnt-test');
  });

  it('does not for a setting that Node or the system reads by itself', () => {
    for (const name of ['NODE_OPTIONS', 'LD_PRELOAD', 'SSL_CERT_FILE', 'HTTP_PROXY', 'LC_ALL']) expect(judge({}, [name], name).state).toBe('couldnt-test');
  });
});
