import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { commandsIn, composeServices, dockerPlaces, type Followed, fits, follow, kindOf, mayPlace, settled } from './dockerfile.js';

const repo = (files: Record<string, string>) => ({ files: Object.keys(files), read: (f: string) => files[f] });
const read = (docker: string, files: Record<string, string> = {}, place: Partial<Parameters<typeof follow>[1]> = {}) => follow(repo({ Dockerfile: docker, 'package.json': '{}', 'src/index.ts': '', ...files }), { file: 'Dockerfile', context: '', ...place });
const ok = (f: Followed | { why: string }): Followed => {
  if ('why' in f) throw new Error(f.why);
  return f;
};
const runs = (f: Followed) => f.steps.map((s) => `${s.dir}: ${s.run}`);

describe('a Dockerfile read as steps', () => {
  it('takes the version, the install, the build and the command of the stages the last one copies from', () => {
    const f = ok(read(`ARG NODE=24
FROM node:\${NODE}-alpine AS unused
RUN npm run never
FROM node:\${NODE}-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build \\
  # a comment inside a command
  && rm -rf ./dist && cp -R ./build ./dist
FROM node:24-alpine
ENV NODE_ENV=production PORT=4001
WORKDIR /app
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
EXPOSE 9999
CMD ["node", "dist/main.js"]`));
    expect(f).toMatchObject({ node: '24', install: { dir: '', run: 'npm ci', line: 7 }, start: 'node dist/main.js', startDir: '', port: 4001, line: 18, links: [{ at: '/app', to: '' }] });
    expect(runs(f)).toEqual([': npm run build', ': rm -rf ./dist', ': cp -R ./build ./dist']);
    expect(f.env.NODE_ENV).toBe('production');
  });

  it('installs everything where the image installs for production alone', () => {
    const f = ok(read('FROM node:22\nWORKDIR /app\nCOPY . .\nRUN npm ci --only=production\nCMD npm start'));
    expect(f.install).toMatchObject({ dir: '', run: '' });
    expect(f.start).toBe('npm start');
  });

  it('knows a folder of the repository by its place in the image, and really copies one that stands elsewhere', () => {
    const files = { 'package-lock.json': '', 'docker/entrypoint.sh': '#!/bin/sh\nnpx prisma migrate deploy\nexec node main', 'apps/api/main.ts': '' };
    const f = ok(read(`FROM node:22 AS builder
WORKDIR /shop
COPY ./package.json package.json
COPY ./apps apps/
RUN npm ci && npm run build
WORKDIR /shop/dist/apps/api
COPY ./package-lock.json /shop/dist/apps/api/
RUN npm ci
FROM node:22
COPY --from=builder /shop/dist/apps /shop/apps/
COPY ./docker/entrypoint.sh /shop/
WORKDIR /shop/apps/api
CMD [ "/shop/entrypoint.sh" ]`, files));
    expect(runs(f)).toEqual([': npm run build', ': mkdir -p dist/apps/api && cp -R package-lock.json dist/apps/api/package-lock.json', 'dist/apps/api: npm ci', ': mkdir -p dist && cp -R docker/entrypoint.sh dist/entrypoint.sh']);
    expect(f).toMatchObject({ startDir: 'dist/apps/api', links: [{ at: '/shop', to: 'dist' }], migrates: true });
    expect(f.starts).toContain('npx prisma migrate deploy');
    // The folder it starts in is made by its build, so it is of the top.
    expect(fits(f, '', 'top', true)).toBeGreaterThan(0);
    expect(fits(f, '', 'top')).toBe(0);
  });

  it('runs an entry script kept among the system’s programs from its place in the repository', () => {
    const f = ok(read('FROM node:22\nWORKDIR /app\nCOPY . .\nRUN npm ci\nCOPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh\nENTRYPOINT ["dumb-init", "--", "entrypoint.sh"]\nCMD ["node", "x.js"]', { 'docker/entrypoint.sh': '#!/usr/bin/env bash\nnode migrate.js\nexec "$@"' }));
    expect(f).toMatchObject({ start: 'bash docker/entrypoint.sh node x.js', migrates: true });
  });

  it('is no way to start an app when it only keeps a container open to work in', () => {
    for (const c of ['sleep infinity', 'tail -f /dev/null']) expect(read(`FROM node:22\nWORKDIR /app\nRUN npm ci\nCMD ${c}`)).toHaveProperty('why');
    expect(read('FROM node:22\nWORKDIR /app\nRUN npm ci', {}, { command: 'sleep infinity' })).toHaveProperty('why');
    expect(ok(read('FROM node:22\nWORKDIR /app\nCMD sleep 5 && node a.js')).start).toBe('sleep 5 && node a.js');
  });

  it('names a line it does not run, and says nothing of one that only tidies the image', () => {
    const f = ok(read('FROM node:22\nWORKDIR /app\nCOPY . .\nRUN apt-get update && apt-get install -y ffmpeg git && rm -rf /var/lib/apt/lists/*\nRUN curl -fsSL https://x.example/i.sh | sh\nRUN corepack enable && chown -R node /app && npm ci && npm cache clean --force\nRUN wget https://x.example/tool\nCMD node server.js'));
    expect(f.skipped).toEqual([{ line: 4, text: 'apt-get install -y ffmpeg git' }, { line: 5, text: 'curl -fsSL https://x.example/i.sh | sh' }, { line: 7, text: 'wget https://x.example/tool' }]);
    expect(f.install?.run).toBe('npm ci');
    expect(f.steps).toEqual([]);
  });

  it('takes a condition on a build setting as the setting has it, and no other', () => {
    expect(settled('if [ "$A" = "true" ]; then apk add jq; fi && npm run build', { A: 'false' })).toBe('true && npm run build');
    expect(settled('if [ -n "$A" ]; then npm run a; else npm run b; fi', { A: 'x' })).toBe('npm run a');
    expect(settled('if [ -f x ]; then npm run a; fi', {})).toBeUndefined();
  });

  it('is not one to follow when what it starts is not a Node or Bun server of the repository', () => {
    expect(read('FROM node:22 AS b\nRUN npm ci\nFROM nginx:alpine\nCOPY --from=b /app/dist /usr/share/nginx/html\nCMD ["nginx"]')).toMatchObject({ why: expect.stringContaining('nginx') });
    expect(read('FROM python:3\nCMD python x.py')).toMatchObject({ why: expect.stringContaining('python') });
    expect(read('FROM node:22\nCOPY . /app')).toMatchObject({ why: expect.stringContaining('no command') });
  });

  it('keeps no folder outside the repository, no control character and no command that is too long', () => {
    const f = ok(read(`FROM node:22\nWORKDIR /app\nCOPY ../../etc /app/etc\nCOPY . .\nRUN cp -R /etc/ssh ./x\nRUN npm run ${'a'.repeat(400)}\nRUN npm run b\u202ec\nRUN mkdir -p /etc/evil /root/.ssh /keys\nWORKDIR /app/../../../root\nRUN npm run in-root\nWORKDIR /app\nCMD node a.js`));
    expect(f.steps).toEqual([]);
    expect(f.folders).toEqual(['/keys']);
    expect(f.links).toEqual([{ at: '/app', to: '' }]);
    expect(f.skipped.map((s) => s.line)).toEqual([5, 6, 7, 10]);
    expect(f.skipped.every((s) => /^[\x20-\x7e]{0,120}$/.test(s.text))).toBe(true);
    expect(read('FROM node:22\nCMD ["node", "a.js\\nrm"]')).toMatchObject({ why: expect.stringContaining('printable') });
  });

  it('tells commands apart', () => {
    expect(commandsIn("npm ci && node -e 'a && b' ; npm run x")).toEqual(['npm ci', "node -e 'a && b'", 'npm run x']);
    expect(commandsIn('a | b')).toBeUndefined();
    expect(commandsIn('a & b')).toBeUndefined();
    expect(commandsIn('echo $(id)')).toBeUndefined();
    expect(kindOf('npm install -g tsx pnpm')).toEqual({ kind: 'global', packages: ['tsx'] });
    expect(kindOf('npm install -g ./evil')).toEqual({ kind: 'unknown' });
    expect(kindOf('yarn')).toEqual({ kind: 'install' });
    expect(kindOf('yarn workspaces focus --production')).toEqual({ kind: 'production' });
    expect(kindOf('gcc x.c')).toEqual({ kind: 'unknown' });
  });
});

describe('which app a Dockerfile starts', () => {
  it('is the one its command names, before one it only builds or the top', () => {
    const files = { 'packages/web/package.json': '{}', 'packages/api/src/index.ts': '' };
    const f = ok(read('FROM oven/bun:1\nWORKDIR /app\nCOPY . .\nRUN bun install && cd packages/web && bun run build\nCMD ["bun", "run", "packages/api/src/index.ts"]', files));
    expect(fits(f, 'packages/api', 'api')).toBeGreaterThan(fits(f, '', 'top'));
    expect(fits(f, '', 'top')).toBeGreaterThan(fits(f, 'packages/web', 'web'));
    expect(fits(f, 'packages/other', 'other')).toBe(0);
  });
});

describe('which Dockerfile, and what the compose file says of it', () => {
  const compose = `services:
  db:
    image: postgres:16
  api:
    build:
      context: .
      dockerfile: docker/Dockerfile
      target: prod
    environment:
      PORT: 3000
      REDIS_HOST: \${REDIS_HOST:-db}
      KEY: \${KEY:?set it}
    ports:
      - "\${P:-80}:3000"
`;
  it('reads a service’s build, settings and port', () => {
    expect(composeServices(compose)[1]).toEqual({ name: 'api', build: { context: '.', dockerfile: 'docker/Dockerfile', target: 'prod' }, env: { PORT: '3000', REDIS_HOST: 'db' }, ports: [3000] });
    expect(composeServices('services:\n  a:\n    build: ./x\n    command: ["node", "a.js"]\n')[0]).toMatchObject({ build: { context: './x' }, command: '["node", "a.js"]' });
  });
  it('gives no setting that is put together from one without a value, and says which', () => {
    const file = 'services:\n  a:\n    build: .\n    environment:\n      SITE: https://${DOMAIN:?set it}\n      HOOK: "${BASE:-http://a}/hook"\n      ALONE: ${ALONE}\n';
    expect(composeServices(file)[0]).toMatchObject({ env: { HOOK: 'http://a/hook' }, together: { SITE: { text: 'https://', whole: false } } });
    expect(composeServices(file, { DOMAIN: 'shop.example', ALONE: 'x' })[0]).toMatchObject({ env: { HOOK: 'http://a/hook' }, together: { SITE: { text: 'https://shop.example', whole: true } } });
    const f = ok(read('FROM node:22\nARG HOST_NAME\nENV SITE=https://$HOST_NAME PLAIN=1\nWORKDIR /app\nCOPY . .\nRUN npm run build\nCMD ["node", "src/index.ts"]'));
    expect([f.env, f.together, f.steps[0]!.env]).toEqual([{ PLAIN: '1' }, { SITE: { text: 'https://', whole: false } }, { PLAIN: '1' }]);
  });
  it('puts the one the compose file builds first, and one for development last', () => {
    const files = { 'docker-compose.yml': compose, Dockerfile: 'FROM node:22', 'docker/Dockerfile': 'FROM node:22 AS prod', 'Dockerfile.dev': 'FROM node:22', 'examples/Dockerfile': 'FROM node:22' };
    const places = dockerPlaces(repo(files), '');
    expect(places.map((p) => p.file)).toEqual(['docker/Dockerfile', 'Dockerfile', 'docker/Dockerfile', 'Dockerfile.dev']);
    expect(places[0]).toMatchObject({ context: '', target: 'prod', namedBy: 'docker-compose.yml', env: { REDIS_HOST: '127.0.0.1' } });
  });
});

describe('what the VM takes of it', () => {
  const guest = readFileSync(fileURLToPath(new URL('../../vmrun/guest/guest.sh', import.meta.url)), 'utf8');
  const jq = /jq -e '(def folder:[\s\S]*?)' "\$R" >\/dev\/null \|\| \{ echo "guest: the recipe/.exec(guest)![1]!;
  const valid = (more: object) => spawnSync('jq', ['-e', jq], { input: JSON.stringify({ sha: 'a'.repeat(40), dir: '', port: 3000, probe: ['x'], ...more }) }).status === 0;
  it('takes what follow gives, and refuses a folder of the system’s', () => {
    expect(valid({ globals: ['tsx', '@x/y@1.2.3'], steps: [{ dir: 'a/b', run: 'npm run x', env: { A: 'b' } }], links: [{ at: '/usr/src/app', to: '' }], folders: ['/keys'] })).toBe(true);
    for (const at of ['/etc/x', '/usr/local/bin/x', '/srv/app/x', '/opt/vmrun', '/home/app/.ssh', '/root', '/var/log/x', '/a/../etc', 'app', '/', '/tmp/x', '/lib64/x', '/srv']) {
      expect([at, valid({ links: [{ at, to: '' }] })]).toEqual([at, at === '/srv']);
      expect([at, mayPlace(at)]).toEqual([at, at === '/srv']);
    // As the VM's own check has it: a folder of settings in a home is one another user's programs may read.
    expect(['/home/node/data', '/home/node/.camofox', '/data/.cache/x', '/a/b/c/d/e/f/g/h', '/a/b/c/d/e/f/g/h/i'].map(mayPlace)).toEqual([true, false, false, true, false]);
    }
    expect(valid({ links: [{ at: '/app', to: '../x' }] })).toBe(false);
    expect(valid({ steps: [{ dir: '', run: 'a\nb' }] })).toBe(false);
    expect(valid({ steps: [{ dir: '..', run: 'a' }] })).toBe(false);
    expect(valid({ globals: ['./x'] })).toBe(false);
    expect(valid({ globals: ['--ignore-scripts=false'] })).toBe(false);
  });
});
