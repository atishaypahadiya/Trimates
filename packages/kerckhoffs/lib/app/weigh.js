// How sure a finding on a Hono or Fastify app is. Every check here has been
// measured on projects it was not written for, and one that was wrong too often
// says "check this by hand" and not "error", until its own number earns more.
// Findings on Express and Next.js go through here unchanged.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { projectOf } from '../refs.js';
import { currentScan } from '../scope.js';
import { apps } from './index.js';

// Checks below the bar, and what each is unsure of.
export const UNSURE = {
  'auth-rate-limit': 'a limiter may be made in a way this reader does not follow, and some sign-in routes take nothing that can be guessed',
  'client-derived-value': 'the value may be checked further on, or the caller may be somebody who is allowed to choose it',
  'costly-unlimited': 'a guard or a limit may stand in front in a way this reader does not follow',
  csrf: 'whether another site can really send this request turns on cookie attributes, content types and proxies that are often set outside the code that was read',
  'object-ownership': 'some records are meant for more than their owner, and code does not always say which',
  'error-detail': 'the error may be one whose words the app wrote itself',
  'input-bounds': 'the bounds may be checked somewhere else, or the numbers may be in what the app answers and not in what it is sent',
  'mass-assignment': 'the body may be kept as one value and not as the fields of a row',
  'unauthenticated-write': 'a check of who is calling may stand in front in a way this reader does not follow',
  'deny-by-default': 'a route may be open on purpose, and code seldom says so',
  'flow-order': 'a row called paid may be marked by hand, or by a payment confirmed in a way this reader does not follow',
  'limiter-spoofable-key': 'something in front may write or check that value, or a second limit may count by something else, in a way this reader does not follow',
  'limiter-unmounted': 'a limiter may be used from code that was not read',
  ssrf: 'an address may be checked in a way this reader does not follow',
};

export const NAMES = { hono: 'Hono', fastify: 'Fastify' };
// The framework of the project a file is in, for a finding that names no route.
export const frameworkAt = (root, file) => { const a = apps(root); return a.projects.has(projectOf(root, file) ?? '.') ? NAMES[a.used[0]] ?? null : null; };

// A route in a Hono or Fastify package that no app read there adds. With no
// Express, Next.js or the like in the package, their reader cannot be sure of it.
const UNREACHED = 'no app that was read adds this route, so what runs before it is not known';
// Or a server that takes routes as Express does.
const OTHERS = /^(?:next|connect|router|polka|restify|hyper-express|ultimate-express|find-my-way|koa|@?koa[-/]router|@nestjs\/.+|(?:@types\/)?express(?:-.+)?)$/;
const others = new WeakMap();
function hasOthers(scan, project) {
  if (!others.has(scan)) others.set(scan, new Map());
  const known = others.get(scan);
  if (!known.has(project)) {
    // A workspace's root may hold the dependencies of the packages in it.
    let found = false;
    for (let dir = project; !found; dir = posix.dirname(dir)) {
      const at = join(scan.root, dir, 'package.json');
      if (existsSync(at)) try { const m = JSON.parse(readFileSync(at, 'utf8')); found = Object.entries({ ...m.dependencies, ...m.devDependencies, ...m.peerDependencies, ...m.optionalDependencies }).some(([d, v]) => OTHERS.test(d) || OTHERS.test(/^npm:(@?[^@]+)/.exec(v)?.[1] ?? '')); } catch { found = true; }
      if (dir === '.' || dir === '/') break;
    }
    known.set(project, found);
  }
  return known.get(project);
}
// Whether a package has a server that is not followed here.
export const servesOtherwise = (root, project) => hasOthers(currentScan() ?? { root }, project);
function unreached(f) {
  const scan = currentScan();
  const file = f.where.locations?.[0]?.file;
  if (!scan || !file || !f.where.endpoints?.length) return null;
  const framework = frameworkAt(scan.root, file);
  return framework && !hasOthers(scan, projectOf(scan.root, file) ?? '.') ? framework : null;
}

const placeless = (f) => { const scan = currentScan(); const at = f.where.locations?.[0]; const ends = f.where.endpoints; return !!scan && !!at && !!ends?.length && apps(scan.root).routes.some((r) => r.unplaced && r.file === at.file && r.path === ends[0].route); };

// What the code of a Hono or Fastify app settles: measured apart, so lib/turned-down.js leaves it.
const settled = new WeakSet();
export const isSettled = (f) => settled.has(f);

// framework: null for a finding on a framework that is not read here.
// doubt: what this one finding is unsure of, in a check that is sure enough;
// false where the code settles it in a check that otherwise is not.
export function weigh(framework, f, doubt = null) {
  if (framework && placeless(f)) f.message += ' The code that mounts its router was not reached, so there may be more in front of this address.';
  const stray = framework ? null : unreached(f);
  if (!framework && !stray) return f;
  const why = stray ? UNREACHED : doubt === false ? null : doubt ?? UNSURE[f.check];
  if (!why) { settled.add(f); return f; }
  f.severity = 'info';
  f.message = `Check by hand: ${f.message} This is not counted as a problem: ${why}.`;
  f.kerckhoffs.byHand = { framework: framework ?? stray, why };
  return f;
}

// Seen on the running app: no longer in doubt.
export function assure(f) {
  f.message = f.message.replace(/^Check by hand: /, '').replace(/ This is not counted as a problem: [^]*$/, '');
  delete f.kerckhoffs.byHand;
  delete f.kerckhoffs.aside;
}
