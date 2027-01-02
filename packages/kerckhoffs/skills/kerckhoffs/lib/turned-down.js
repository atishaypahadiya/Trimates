// Checks that were wrong in more than half of the reports read against the
// code of public projects, with at least 10 read. Until one does better on
// projects it has never seen, it says where to look and leaves the verdict to
// a person (docs/explanation/how-sure.md). What was seen on the running app
// stays a problem, and so does what the code of a Hono or Fastify app settles.

import { isPlain, reasonOf, wordsOf } from './reasons.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isSettled } from './app/weigh.js';
import { byHand } from './by-hand.js';
import { leftOpen } from './open-part.js';
import { partsOf, reword, say } from './said.js';

// Of the reports read, how many were wrong, and what is open of one of them where
// the check itself kept no reason. Said of the one finding, so it holds for each:
// what was most often wrong in others is no reason to doubt this one.
const reads = (f, re) => re.test(f.message);
const DOWN = {
  'client-derived-value': [9, 11, () => 'whether whoever gets this far may choose it was not followed'],
  'cookie-flags': [12, 21, cookie],
  'cors-origin': [11, 20, () => 'whether the sign-in travels in a cookie that a browser sends along from another site was not followed'],
  csrf: [44, 50, () => 'a browser sends no cookie that is SameSite Lax or Strict with such a request, and which of them the cookie here is was not settled'],
  'dockerfile-copies-env': [16, 28, () => 'who can pull the image, and whether a value in that file opens anything, the code does not say'],
  'dynamic-eval': [26, 29, () => 'where the text comes from was not followed'],
  'html-sink': [57, 60, () => 'where the value comes from was not followed'],
  'input-bounds': [50, 65, (f) => (reads(f, /\bthe schema at line\b/) ? 'whether a request is read with this schema, and what is done with the number, was not followed' : 'what is done with the number, and whether something further on refuses it, was not followed')],
  'live-key-in-tests': [8, 13, () => 'a made-up key can look just like this, and only the one who issued it can tell'],
  'mass-assignment': [12, 15, () => 'which of the fields the table takes, and whether a caller gains by one of them, was not followed'],
  'missing-package': [40, 60, () => 'whether the name is found in another way where this is built was not followed'],
  'object-ownership': [11, 12, () => 'whether the record belongs to one user, or is there for others too, the code that was read does not say'],
  'secret-fallback': [36, 60, () => 'whether the app is ever started without the setting was not seen'],
  'secret-in-history': [11, 13, () => 'whether it was a real key, and still opens anything, only the one who issued it can tell'],
  'secret-in-log': [49, 60, () => 'that it is a secret is read from its name, and what the value is was not followed'],
  'secret-public-prefix': [7, 10, () => 'that it is a secret is read from its name, and what the value is was not seen'],
  'shell-exec': [59, 60, () => 'where the value comes from was not followed'],
  'sql-concat': [55, 60, () => 'where the value comes from was not followed'],
  'unauthenticated-write': [28, 34, () => 'whether the host, or a proxy in front of the app, asks who is calling cannot be seen in the code'],
  'unsafe-url-scheme': [60, 60, () => 'where the address comes from was not followed'],
};
// Each flag that is missing counts only together with something the code of the app does not show.
function cookie(f) {
  const lacks = / without ([^.:]*)/.exec(f.message)?.[1] ?? '';
  const needs = [
    [/\bSecure\b(?!-)/.test(lacks.replace(/__\w+-/g, '')), 'whether the site is ever reached over plain HTTP'],
    [/__Host-/.test(lacks), 'whether somebody else runs a page on a subdomain beside it'],
    [/SameSite/.test(lacks), 'whether a browser that takes a cookie without SameSite for Lax is the only kind in use'],
  ].filter(([is]) => is).map(([, says]) => says);
  return needs.length ? `${needs.length > 1 ? `${needs.slice(0, -1).join(', ')} and ${needs.at(-1)}` : needs[0]}, which is what would make it count, the code does not say` : 'whether a proxy in front of the app adds what is missing the code does not say';
}
export const MEASURED = Object.fromEntries(Object.entries(DOWN).map(([c, [wrong, read]]) => [c, { wrong, read }]));
export const TURNED_DOWN = Object.keys(DOWN);

// Worth doing, and nobody is harmed today where it is not done.
const PRACTICE = new Set(['brief-missing', 'lockfile-missing', 'nosniff', 'referrer-policy', 'stack-headers']);

// Words of a check of who is calling. Where a file has one, a report that such
// a check is missing was wrong 6 times of 6 on projects the rule was not made from.
const CALLER = /\b(?:401|403)\b|unauthori[sz]ed|forbidden|(?:require|check|verify|ensure|assert|is)_?(?:auth|admin|session|user|token|role|signed|owner)|auth(?:enticate|Middleware|Guard)|jwt|bearer|getSession|getUser|currentUser/i;
const NEEDS_CALLER = new Set(['client-only-auth', 'deny-by-default']);
const blank = (s) => s.replace(/[^\n]/g, ' ');
// The auth middleware that deny-by-default names first covers other routes:
// each open route must have such words in its own code.
function eachHas(root, f) {
  let first = null;
  for (const { file, line } of f.where.locations.slice(1)) {
    let lines;
    try { lines = readFileSync(join(root, file), 'utf8').replace(/\/\*[^]*?\*\//g, blank).replace(/(^|\s)\/\/.*$/gm, blank).split('\n'); } catch { return null; }
    let at = -1;
    for (let k = line - 1, open = 0; k < lines.length; k++) {
      if (CALLER.test(lines[k])) { at = k + 1; break; }
      open += (lines[k].match(/[({]/g)?.length ?? 0) - (lines[k].match(/[)}]/g)?.length ?? 0);
      if (open <= 0) break;
    }
    if (at < 0) return null;
    first ??= `${file}:${at}`;
  }
  return first;
}
function callerCheck(root, f) {
  if (f.check === 'deny-by-default') return eachHas(root, f);
  for (const { file } of f.where.locations ?? []) {
    let text;
    try { text = readFileSync(join(root, file), 'utf8'); } catch { continue; }
    const code = text.replace(/\/\*[^]*?\*\//g, blank).replace(/(^|\s)\/\/.*$/gm, blank).replace(/^\s*import\b[^;\n]*$/gm, blank);
    const line = code.split('\n').findIndex((l) => CALLER.test(l)) + 1;
    if (line) return `${file}:${line}`;
  }
  return null;
}

// Of the reports read on projects the rule was not made from, these two kinds
// were right in 1 of 23, and the others in 3 of 8.
const ASIDE = /(?:^|\/)(?:tests?|__tests__|spec|examples?|samples?|docs?|fixtures?|mocks?|seeds?|e2e|scripts?)\/|\.(?:test|spec)\.[a-z]+$|\.mdx?$/i;
function doubtOfKept(f) {
  if (f.kerckhoffs.basis === 'name') return byHand(f, reasonOf(f) ?? 'only its name says it is a secret, and such a value is most often a default for a database on the developer\'s own machine');
  const file = f.where.locations?.[0]?.file ?? '';
  return ASIDE.test(file) ? byHand(f, reasonOf(f) ?? 'a key in a test, an example, a script or a document is most often made up') : f;
}

export function turnDown(f, root = null) {
  if (f.severity === 'info') return f;
  if (PRACTICE.has(f.check)) {
    f.severity = 'info';
    say(f, [['lead', 'Good practice, not a problem: '], ...partsOf(f)]);
    f.kerckhoffs = { ...f.kerckhoffs, goodPractice: true };
    return f;
  }
  if (f.detection.includes('live') || isSettled(f)) return f;
  f.kerckhoffs ??= {};
  // A value from the request with nothing on the way is a fault in any check.
  if (isPlain(f)) return f;
  const [, , open] = DOWN[f.check] ?? [];
  if (open) {
    const { seen, harm } = wordsOf(f) ?? {};
    const why = reasonOf(f) ?? open(f);
    if (seen) reword(f, seen);
    return leftOpen(f, why, harm);
  }
  if (f.check === 'secret-in-repo') return doubtOfKept(f);
  const seen = root && NEEDS_CALLER.has(f.check) ? callerCheck(root, f) : null;
  if (!seen) return f;
  byHand(f, f.check === 'deny-by-default' ? `each route that is open has words of a sign-in or a refusal in its own code, the first at ${seen}, and what they do was not judged` : `${seen} looks like the check of who is calling that this says is missing`);
  f.kerckhoffs.byHand.seen = seen;
  return f;
}
