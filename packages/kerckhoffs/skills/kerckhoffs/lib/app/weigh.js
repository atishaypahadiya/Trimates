// How sure a finding on a Hono or Fastify app is. Every check here has been
// measured on projects it was not written for, and one that was wrong too often
// says "check this by hand" and not "error", until its own number earns more.
// Findings on Express and Next.js never pass through here.

import { projectOf } from '../refs.js';
import { apps } from './index.js';

// Checks below the bar, and what each is unsure of.
export const UNSURE = {
  csrf: 'whether another site can really send this request turns on cookie attributes, content types and proxies that are often set outside the code that was read',
  'object-ownership': 'some records are meant for more than their owner, and code does not always say which',
  'flow-order': 'a row called paid may be marked by hand, or by a payment confirmed in a way this reader does not follow',
  'limiter-unmounted': 'a limiter may be used from code that was not read',
  ssrf: 'an address may be checked in a way this reader does not follow',
};

export const NAMES = { hono: 'Hono', fastify: 'Fastify' };
// The framework of the project a file is in, for a finding that names no route.
export const frameworkAt = (root, file) => { const a = apps(root); return a.projects.has(projectOf(root, file) ?? '.') ? NAMES[a.used[0]] ?? null : null; };

// framework: null for a finding on a framework that is not read here.
// doubt: what this one finding is unsure of, in a check that is sure enough.
export function weigh(framework, f, doubt = null) {
  if (!framework) return f;
  const why = doubt ?? UNSURE[f.check];
  if (!why) return f;
  f.severity = 'info';
  f.message = `Check by hand: ${f.message} This is not counted as a problem: ${why}.`;
  f.kerckhoffs.byHand = { framework, why };
  return f;
}

// Seen on the running app: no longer in doubt.
export function assure(f) {
  f.message = f.message.replace(/^Check by hand: /, '').replace(/ This is not counted as a problem: [^]*$/, '');
  delete f.kerckhoffs.byHand;
}
