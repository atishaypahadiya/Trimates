// What serves a file, and how an advice on it is put: in the words of that
// framework, or in none where several could be meant.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { projectOf } from './refs.js';
import { currentScan } from './scope.js';
import { frameworkAt } from './app/weigh.js';

const SERVERS = { express: 'Express', hono: 'Hono', fastify: 'Fastify', '@nestjs/core': 'NestJS', next: 'Next.js', koa: 'Koa', '@hapi/hapi': 'hapi', restify: 'restify', polka: 'Polka', elysia: 'Elysia' };
const found = new WeakMap();
function inPackage(root, project) {
  // A workspace's root may hold the dependencies of the packages in it.
  for (let dir = project; ; dir = posix.dirname(dir)) {
    const at = join(root, dir, 'package.json');
    if (existsSync(at)) try {
      const m = JSON.parse(readFileSync(at, 'utf8'));
      const names = Object.keys(SERVERS).filter((d) => Object.hasOwn({ ...m.dependencies, ...m.devDependencies, ...m.peerDependencies }, d));
      // Nest runs on Express or Fastify, and its routes are written for neither.
      if (names.includes('@nestjs/core')) return names.includes('next') ? null : 'NestJS';
      if (names.length) return names.length === 1 ? SERVERS[names[0]] : null;
    } catch { return null; }
    if (dir === '.' || dir === '/') return null;
  }
}
export function servedBy(root, file) {
  const followed = frameworkAt(root, file);
  if (followed) return followed;
  const scan = currentScan();
  const project = projectOf(root, file) ?? '.';
  if (!scan) return inPackage(root, project);
  if (!found.has(scan)) found.set(scan, new Map());
  const known = found.get(scan);
  if (!known.has(project)) known.set(project, inPackage(root, project));
  return known.get(project);
}

const LIMITERS = {
  Express: ' express-rate-limit does this, by req.ip unless told otherwise, so set trust proxy right.',
  Hono: ' hono-rate-limiter does this: its keyGenerator must give an address that the client cannot write itself.',
  Fastify: ' @fastify/rate-limit does this, with config.rateLimit on the route and trustProxy set right.',
  NestJS: ' @nestjs/throttler does this, with its guard in front of the route and @Throttle on it.',
};
export const limiterFor = (by) => LIMITERS[by] ?? '';

const ANSWERS = {
  Express: (body) => `res.status(500).json(${body});`,
  Hono: (body) => `return c.json(${body}, 500);`,
  Fastify: (body) => `return reply.code(500).send(${body});`,
  NestJS: (body) => `throw new InternalServerErrorException(${body});`,
};
export const failsWith = (by, body) => ANSWERS[by]?.(body) ?? `then answer 500 with ${body}.`;

const REDIRECTS = { Express: (to) => `res.redirect(${to});`, Hono: (to) => `return c.redirect(${to});`, Fastify: (to) => `return reply.redirect(${to});` };
export const sendsTo = (by, to) => REDIRECTS[by]?.(to) ?? `then redirect to ${to}.`;

const MOUNTS = { Express: 'app.use(requireUser) before the routes', Hono: "app.use('*', requireUser) before the routes", Fastify: "app.addHook('onRequest', requireUser) before the routes", NestJS: 'the guard as APP_GUARD' };
export const mountedFirst = (by) => (MOUNTS[by] ? `${MOUNTS[by]}, or ` : '');
