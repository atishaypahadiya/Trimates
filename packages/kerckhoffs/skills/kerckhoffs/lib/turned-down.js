// Checks that were wrong in more than half of the reports read against the
// code of public projects, with at least 10 read. Until one does better on
// projects it has never seen, it says where to look and leaves the verdict to
// a person (docs/explanation/how-sure.md). What was seen on the running app
// stays a problem, and so does what the code of a Hono or Fastify app settles.

import { reasonOf } from './reasons.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isSettled } from './app/weigh.js';
import { byHand } from './by-hand.js';

// wrong, read, and what most often made it wrong.
const DOWN = {
  'client-derived-value': [9, 11, 'a check further on, or a field the caller is meant to choose'],
  'cookie-flags': [12, 21, 'flags that a shared wrapper or a plugin adds'],
  'cors-origin': [11, 20, 'a sign-in that never travels in a cookie, so another site gains nothing'],
  csrf: [44, 50, 'a session cookie set to SameSite=Lax, which another site cannot send along'],
  'dockerfile-copies-env': [16, 28, 'a file that stays in a build stage and never reaches the final image'],
  'dynamic-eval': [26, 29, "a tool or library kept in the repository, run only on the developer's own code"],
  'html-sink': [57, 60, 'HTML that is escaped first, or that the project wrote itself'],
  'input-bounds': [50, 65, 'a schema of what the app answers, not of what it is sent'],
  'live-key-in-tests': [8, 13, 'a made-up key'],
  'mass-assignment': [12, 15, 'a write that names its fields one by one'],
  'missing-package': [40, 60, 'a package that another lockfile in the repository resolves'],
  'object-ownership': [11, 12, 'a check of the owner that was not seen'],
  'secret-fallback': [36, 60, 'a value that is no secret, or a fallback that production refuses'],
  'secret-in-history': [11, 13, 'a made-up key in an old test or example'],
  'secret-in-log': [49, 60, 'a record id or another value that is no credential'],
  'secret-public-prefix': [7, 10, 'a name that sounds like a secret on a value that is not one'],
  'shell-exec': [59, 60, "a command built only from the developer's own values"],
  'sql-concat': [55, 60, 'a value fixed in the code, or set by whoever runs the app'],
  'unauthenticated-write': [28, 34, 'a check of the caller that was not seen'],
  'unsafe-url-scheme': [60, 60, 'an address the app builds itself'],
};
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
    f.message = `Good practice, not a problem: ${f.message}`;
    f.kerckhoffs = { ...f.kerckhoffs, goodPractice: true };
    return f;
  }
  if (f.detection.includes('live') || isSettled(f)) return f;
  f.kerckhoffs ??= {};
  const [wrong, read, cause] = DOWN[f.check] ?? [];
  if (read) return byHand(f, reasonOf(f) ?? `${wrong} of ${read} reports of this check on public projects were wrong when read against the code, most often because of ${cause}`);
  if (f.check === 'secret-in-repo') return doubtOfKept(f);
  const seen = root && NEEDS_CALLER.has(f.check) ? callerCheck(root, f) : null;
  if (!seen) return f;
  byHand(f, `${seen} looks like the check of who is calling that this says is missing`);
  f.kerckhoffs.byHand.seen = seen;
  return f;
}
