import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { InspectorAdapter } from './types.js';

// The inspectors packed into Trimates' npm package, one folder each, beside dist/. A source checkout has them
// once npm run bundle has made them.
export const BUNDLED_INSPECTORS = fileURLToPath(new URL('../../inspectors/', import.meta.url));

// The one way to run another copy of an inspector: a variable naming its entry script, for working on the
// inspector itself. PATH is never searched, so an unrelated program of the same name is never run.
export const overrideVar = (adapter: Pick<InspectorAdapter, 'id'>) => `TRIMATES_${adapter.id.toUpperCase()}`;

export type Located = { path: string; source: 'bundled' | 'override' } | { error: string };

// A script node can read: one that cannot be read is as good as none.
const isFile = (p: string) => {
  try {
    accessSync(p, constants.R_OK);
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

export function locate(adapter: Pick<InspectorAdapter, 'id' | 'name' | 'entry'>, env: NodeJS.ProcessEnv, bundled = BUNDLED_INSPECTORS): Located {
  const name = overrideVar(adapter);
  const given = env[name];
  if (given !== undefined && given !== '') {
    if (!isAbsolute(given)) return { error: `${name} is set to ${given}, which is not an absolute path; it names the ${adapter.name} script to run instead of the bundled one` };
    if (!isFile(given)) return { error: `${name} is set to ${given}, which is not a file Trimates can read; it names the ${adapter.name} script to run instead of the bundled one` };
    return { path: given, source: 'override' };
  }
  const path = join(bundled, adapter.id, adapter.entry);
  if (!isFile(path)) return { error: `the copy of ${adapter.name} bundled with Trimates is missing (${path}); reinstalling Trimates puts it back, and in a source checkout npm run bundle makes it` };
  return { path, source: 'bundled' };
}

// How a located inspector is started: every one is a Node script, run by the node running Trimates with its
// real path, which is how the script knows it was started as a command (Itten compares the two).
export function startOf(path: string, node = process.execPath): string[] | undefined {
  try {
    return [node, realpathSync.native(path)];
  } catch {
    return undefined;
  }
}
