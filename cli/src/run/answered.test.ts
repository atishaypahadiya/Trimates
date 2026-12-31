import { describe, expect, it } from 'vitest';
import { answeredBy, answersSaid, isServer, spokenOf } from './answered.js';
import type { Seen } from './started-app.js';

const tree = (o: Record<string, string>) => ({ files: Object.keys(o), read: (f: string) => o[f] });
const seen = (cwd: string, port: number, ...argvs: string[][]): Seen => ({
  port,
  sockets: [{ port, pids: [100] }],
  procs: argvs.map((argv, i) => ({ pid: 100 - i, ppid: 99 - i, cwd: cwd ? `/srv/app/${cwd}` : '/srv/app', argv })),
});
const pkg = (o: object = {}) => JSON.stringify(o);
const by = (files: Record<string, string>, dir: string, ...argvs: string[][]) => answeredBy(tree(files), '', { dir, from: 'npm start' }, seen(dir, 3000, ...argvs), { port: 3000, status: 200, path: '/', address: 'http://127.0.0.1:3000' });
const sh = (c: string) => ['/bin/sh', '-c', c];
const bin = (dir: string, tool: string) => ['node', `/srv/app/${dir ? `${dir}/` : ''}node_modules/.bin/${tool}`];
const pnpm = (dir: string, tool: string, file: string) => ['node', `/srv/app/${dir}/node_modules/.bin/../../../../node_modules/.pnpm/${tool}@1.0.0_x@2/node_modules/${tool}/${file}`, 'start'];

describe('what answered in the VM', () => {
  // Shaped as the recorded runs on twenty real projects were, with names of our own. Only the first three had a server up.
  const RUNS: [string, boolean, ReturnType<typeof by>[]][] = [
    ['a built server in a folder', true, [by({ 'server/package.json': pkg() }, 'server', ['node', 'dist/index.js'], sh('node dist/index.js'), ['npm', 'start'])]],
    ['two plain servers', true, [by({ 'package.json': pkg() }, '', ['node', 'server.js']), by({ 'maker/package.json': pkg() }, 'maker', ['node', 'server.js'])]],
    ['a server run from its source', true, [by({ 'apps/stats/package.json': pkg() }, 'apps/stats', ['node', 'src/index.ts'])]],
    [
      'a Nuxt page with no server side, and the preview of a package',
      false,
      [
        by({ 'apps/desk/package.json': pkg({ dependencies: { nuxt: '4' } }), 'apps/desk/nuxt.config.ts': 'export default { ssr: false }' }, 'apps/desk', pnpm('apps/desk', 'nuxt', 'bin/nuxt.mjs')),
        by({ 'packages/kit/package.json': pkg({ peerDependencies: { nuxt: '4' }, exports: {} }) }, 'packages/kit', pnpm('packages/kit', 'nuxt', 'bin/nuxt.mjs')),
      ],
    ],
    ['a page beside servers named only in compose', false, [by({ 'apps/site/package.json': pkg() }, 'apps/site', bin('apps/site', 'vite'), sh('vite'))]],
    ['a phone app and a page', false, [by({ 'apps/phone/package.json': pkg() }, 'apps/phone', pnpm('apps/phone', 'expo', 'bin/cli')), by({ 'apps/www/package.json': pkg() }, 'apps/www', pnpm('apps/www', 'vite', 'bin/vite.js'))]],
    ['services that stand in for real ones in a test', false, [by({ 'testing/services/bills/package.json': pkg() }, 'testing/services/bills', ['node', 'src/index.js'])]],
    ['a page beside hosted functions', false, [by({ 'package.json': pkg() }, '', bin('', 'vite'))]],
  ];
  it.each(RUNS)('%s: a server of the project’s own answered, %s', (_name, started, answers) => {
    expect(answers.some(isServer)).toBe(started);
  });

  it('takes a framework that answers with the project’s own code for a server, and its page-only form for a page', () => {
    const kind = (files: Record<string, string>, ...argv: string[]) => by({ 'package.json': pkg(), ...files }, '', argv).kind;
    expect(kind({}, 'next-server (v16.0.0)')).toBe('server');
    expect(kind({ 'next.config.mjs': "export default { output: 'export' }" }, 'next-server (v16.0.0)')).toBe('page');
    expect(kind({ 'nuxt.config.ts': '// ssr: false\nexport default {}' }, ...bin('', 'nuxt'))).toBe('server');
    expect(kind({ 'nuxt.config.ts': 'export default { ssr: false }', 'server/api/a.ts': '' }, ...bin('', 'nuxt'))).toBe('server');
    expect(kind({ 'package.json': pkg({ devDependencies: { '@sveltejs/kit': '2' } }) }, ...bin('', 'vite'))).toBe('server');
    expect(kind({ 'package.json': pkg({ devDependencies: { '@react-router/dev': '7' } }), 'react-router.config.ts': 'export default { ssr: false }' }, ...bin('', 'vite'))).toBe('page');
    expect(kind({ 'astro.config.mjs': "export default { output: 'server' }" }, ...bin('', 'astro'))).toBe('server');
    expect(kind({}, ...bin('', 'astro'))).toBe('page');
    expect(kind({ 'vite.config.ts': 'export default { plugins: [{ configureServer(s) {} }] }' }, ...bin('', 'vite'))).toBe('unknown');
    expect(kind({}, '/usr/local/bin/node', '--require', '/srv/app/node_modules/tsx/dist/preflight.cjs', '--import', 'file:///srv/app/node_modules/tsx/dist/loader.mjs', 'src/server.ts')).toBe('server');
  });

  it('says it is not known when nothing says what the program is', () => {
    const a = by({ 'package.json': pkg() }, '', ['mystery']);
    expect(a.kind).toBe('unknown');
    expect(answersSaid([a], [], [])).toEqual(["What answered was a program in the top-level package (port 3000, status 200). It is not known whether that is the project's own server."]);
  });

  it('keeps the status and the address of the answer', () => {
    expect(by({ 'package.json': pkg() }, '', ['node', 'server.js'])).toEqual({ dir: '', kind: 'server', what: 'its own server', port: 3000, status: 200, path: '/', address: 'http://127.0.0.1:3000' });
  });

  it('names what answered, and says of the server why it did not or where one is spoken of', () => {
    const page = by({ 'apps/site/package.json': pkg() }, 'apps/site', bin('apps/site', 'vite'));
    expect(answersSaid([page], [{ dir: 'apps/api', why: 'it needs a key.' }], [])).toEqual(["The project's own server did not start: what answered was vite's page server in apps/site (port 3000, status 200). The one in apps/api did not answer: it needs a key."]);
    const compose = 'x-service: &service\n  build: .\nservices:\n  gate:\n    <<: *service\n    command: [node, dist/gate.js]\n    depends_on:\n      db:\n        condition: healthy\n  migrate:\n    command: node migrate.js\n  db:\n    image: postgres\n';
    const files = tree({ 'compose.yml': compose, 'vercel.json': '{}', 'api/_lib/x.js': '', 'api/pay.js': '' });
    expect(spokenOf(files, '')).toEqual(['compose.yml:4 names the service gate', "api/pay.js is one of its Vercel functions, which only that host's own tools run"]);
    expect(answersSaid([page], [], spokenOf(files, ''))[0]).toContain("No server of the project's own was found to start; compose.yml:4 names the service gate");
    const server = by({ 'package.json': pkg() }, '', ['node', 'server.js']);
    expect(answersSaid([server], [], [])).toEqual([]);
    expect(answersSaid([server, page], [], [])).toEqual(["What answered in apps/site was vite's page server, not a server of the project's own."]);
  });
});
