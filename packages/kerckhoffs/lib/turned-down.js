// Checks that were wrong in more than half of the reports read against the
// code of public projects, with at least 10 read. Until one does better on
// projects it has never seen, it says where to look and leaves the verdict to
// a person (docs/explanation/how-sure.md). What was seen on the running app
// stays a problem, and so does what the code of a Hono or Fastify app settles.

import { isSettled } from './app/weigh.js';

// wrong, read, and what most often made it wrong.
const DOWN = {
  'client-derived-value': [9, 11, 'a check further on, or a field the caller is meant to choose'],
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

export function turnDown(f) {
  const [wrong, read, cause] = DOWN[f.check] ?? [];
  if (!read || f.severity === 'info' || f.detection.includes('live') || isSettled(f)) return f;
  const why = `${wrong} of ${read} reports of this check on public projects were wrong when read against the code, most often because of ${cause}`;
  f.severity = 'info';
  f.message = `Check by hand: ${f.message} This is not counted as a problem: ${why}.`;
  f.kerckhoffs = { ...f.kerckhoffs, byHand: { why } };
  return f;
}
