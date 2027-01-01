// Whether a lockfile was left behind by the package.json beside it, or beside a
// newer lockfile: what it pins is then not what an install puts in place.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { within } from './env.js';
import { decode } from './isolate.js';
import { satisfies } from './semver.js';

const dirOf = (f) => (posix.dirname(f) === '.' ? '' : `${posix.dirname(f)}/`);

function asked(root, file) {
  const path = join(root, `${dirOf(file)}package.json`);
  if (!within(root, path)) return [];
  try {
    const pkg = JSON.parse(decode(readFileSync(path)));
    return Object.entries({ ...pkg.devDependencies, ...pkg.optionalDependencies, ...pkg.dependencies }).filter(([, range]) => typeof range === 'string');
  } catch { return []; }
}

// The first package that package.json asks for and no pin of the lockfile
// answers: { name, range, pinned }, or null. A name that the lockfile does not
// hold is left out, as an optional one may be.
function unmet(wants, packages) {
  for (const [name, range] of wants) {
    const pins = packages.filter((p) => p.name === name).map((p) => p.version);
    if (pins.length && pins.every((v) => satisfies(v, range) === false)) return { name, range, pinned: pins[0] };
  }
  return null;
}

// Why lock is out of date, in words, or null. locks: every lockfile that was
// found, as lockfilesOf gives them.
export function staleness(root, lock, locks) {
  const wants = asked(root, lock.file);
  const behind = wants.length && lock.packages ? unmet(wants, lock.packages) : null;
  if (!behind) return null;
  const says = `${dirOf(lock.file)}package.json asks for ${behind.name} ${behind.range} and this lockfile holds ${behind.pinned}, so the lockfile is out of date`;
  const other = locks.find((l) => l !== lock && dirOf(l.file) === dirOf(lock.file) && l.packages?.some((p) => p.name === behind.name) && !unmet(wants, l.packages));
  return other ? `${says}, and ${other.file} beside it answers package.json. Delete this one if nothing installs from it` : `${says}, and the next install that may write it puts other versions in place`;
}
