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
  'limiter-spoofable-key': 'a proxy in front may write that header itself, and an address may be only what is left when nobody is signed in',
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

// What the code of a Hono or Fastify app settles: measured apart, so lib/turned-down.js leaves it.
const settled = new WeakSet();
export const isSettled = (f) => settled.has(f);

// What a report says is missing, and words for it. Where a route's own code has
// such a word, 24 of 40 reports were wrong and 10 right on projects the rule was
// not made from: something is there, and often it was misread.
const CALLER = /\b(?:401|403)\b|unauthori[sz]ed|forbidden/i;
const LIMIT = /rate.?limit|limiter|throttle|too many|\b429\b|lockout|attempts/i;
const LOOKS = {
  'unauthenticated-write': [new RegExp(`${CALLER.source}|(?:require|check|verify|ensure|assert|is)_?(?:auth|admin|session|user|token|role|signed)|auth(?:enticate|Middleware|Guard)|jwt|bearer`, 'i'), 'a check of who is calling'],
  'client-derived-value': [CALLER, 'a check of who is calling'],
  'auth-rate-limit': [LIMIT, 'a limit'],
  'costly-unlimited': [LIMIT, 'a limit'],
  'input-bounds': [/Math\.(?:min|max)|clamp|\.(?:min|max|positive|nonnegative)\(|minimum|maximum|isSafeInteger/i, 'a bound'],
  csrf: [/sec-fetch-site|(?:same|check|verify|valid(?:ate)?|allowed|trusted|is|assert)_?-?origins?|origin_?-?(?:guard|check|allowed)|csrf|xsrf|same_?site['"]?\s*[:=]\s*['"`](?:lax|strict)/i, 'a check of where it came from'],
  ssrf: [/169\.254|\b127\.|private_?-?(?:ip|address|host|net|range)|is_?(?:private|public|internal|safe)|loopback|link_?-?local|ipaddr|(?:allowed|blocked|trusted)_?-?(?:hosts?|domains?|origins?)|(?:host|domain)_?-?(?:allow|white|block)_?-?list|(?:guarded|safe|public)_?-?(?:fetch|lookup|request|url)|assert\w*(?:url|host)/i, 'a check of the address'],
  'limiter-spoofable-key': [/trust_?-?(?:ed)?_?-?prox|trusted_?-?(?:ip|peer|hop)|proxy_?-?(?:secret|token|key)|from_?-?proxy/i, 'a rule for which proxy to believe'],
  // Any file has the caller's id somewhere: only what stands beside the row counts.
  'object-ownership': [/\b(?:own(?:er|s|ed)?|author|creator|created|assignee|assigned|user|account|tenant|org(?:anization)?|site|team|workspace|member|rider|customer|profile)_?(?:id|by)\b|\bmine\b|\b(?:assert|ensure|require|check|is|can)_?(?:self|own\w*|member\w*|access)/i, 'a tie to the caller', 12],
};
const blank = (s) => s.replace(/[^\n]/g, ' ');
const texts = new WeakMap();
function lineWith(scan, file, words, near = null) {
  if (!texts.has(scan)) texts.set(scan, new Map());
  const known = texts.get(scan);
  if (!known.has(file)) {
    let text = '';
    try { text = readFileSync(join(scan.root, file), 'utf8'); } catch { /* a file made up while reading */ }
    known.set(file, { lines: text.replace(/\/\*[^]*?\*\//g, blank).replace(/(^|\s)\/\/.*$/gm, blank).replace(/^\s*import[^;]*?(?:from\s*)?['"][^'"\n]*['"];?/gm, blank).split('\n'), at: new Map() });
  }
  const { lines, at } = known.get(file);
  if (near) { const i = lines.findIndex((l, k) => words.test(l) && near.some(([from, to]) => from <= k + 1 && k + 1 <= to)); return i < 0 ? null : `${file}:${i + 1}`; }
  if (!at.has(words)) at.set(words, lines.findIndex((l) => words.test(l)) + 1);
  return at.get(words) ? `${file}:${at.get(words)}` : null;
}
// { at, what } where every route a report names has such a word in its own code.
function looksThere(f) {
  const scan = currentScan();
  const [words, what, within = 0] = LOOKS[f.check] ?? [];
  const ends = f.where.endpoints ?? [];
  if (!scan || !words || !ends.length) return null;
  const all = apps(scan.root).routes;
  if (within) {
    for (const l of f.where.locations ?? []) { const at = lineWith(scan, l.file, words, [[l.line - within, l.line + within]]); if (at) return { at, what }; }
    return null;
  }
  const seen = ends.map((e) => {
    const r = all.filter((q) => q.path === e.route && (q.method === e.method || q.method === 'ALL'));
    const near = r.find((q) => f.where.locations?.some((l) => l.file === q.file)) ?? r[0];
    if (!near) return null;
    for (const file of new Set([near.file, ...near.trace.events.map((q) => q.file)])) { const at = file && lineWith(scan, file, words); if (at) return at; }
    return null;
  });
  return seen.every(Boolean) ? { at: seen[0], what } : null;
}

// POST /auth/refresh takes a token that a server made, and not what a person chose.
const GIVEN = /(?:^|[/_-])(?:refresh(?:[_-]?tokens?)?|token|introspect|revoke)\/?$/i;
const NOT_GUESSED = 'what it takes is a token or a code the server made, and a limit matters only where that is short enough to guess';

// framework: null for a finding on a framework that is not read here.
// doubt: what this one finding is unsure of, in a check that is sure enough;
// false where the code settles it in a check that otherwise is not.
export function weigh(framework, f, doubt = null) {
  const stray = framework ? null : unreached(f);
  if (!framework && !stray) return f;
  const why = stray ? UNREACHED : doubt === false ? null : doubt ?? (f.check === 'auth-rate-limit' && f.where.endpoints?.length && f.where.endpoints.every((e) => GIVEN.test(e.route)) ? NOT_GUESSED : UNSURE[f.check]);
  if (!why) { settled.add(f); return f; }
  f.severity = 'info';
  const there = stray ? null : looksThere(f);
  f.message = `Check by hand: ${f.message} This is not counted as a problem: ${why}.${there ? ` Look first at ${there.at}, which is on the way of this route and looks like ${there.what}.` : ''}`;
  f.kerckhoffs.byHand = { framework: framework ?? stray, why, ...(there ? { seen: there.at } : {}) };
  return f;
}

// Seen on the running app: no longer in doubt.
export function assure(f) {
  f.message = f.message.replace(/^Check by hand: /, '').replace(/ This is not counted as a problem: [^]*$/, '');
  delete f.kerckhoffs.byHand;
}
