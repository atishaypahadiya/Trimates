// Whether this process stands in a copy of an app that is thrown away after.
// Only the launcher that made the copy can know, so nothing here looks for
// signs of a virtual machine: the launcher leaves a word in a file that is
// root's own, and hands over the same word. Anything else is a refusal.

import { lstatSync, readFileSync } from 'node:fs';

export const COPY_WORD = '/run/trimates/copy';
const WORD = /^[0-9a-f]{32}$/;

// Null where the word holds, or why it does not.
export function notACopy(word, { at = COPY_WORD, stat = lstatSync, read = (f) => readFileSync(f, 'utf8'), uid = process.getuid?.() } = {}) {
  if (!WORD.test(word ?? '')) return 'the word given is none of a launcher\'s';
  if (uid === undefined || uid === 0) return 'it is for a user other than root, who could have written the word';
  try {
    for (const [path, is] of [[at.slice(0, at.lastIndexOf('/')) || '/', 'isDirectory'], [at, 'isFile']]) {
      const s = stat(path);
      if (!s[is]() || s.uid !== 0 || s.mode & 0o022) return `${path} is not root's alone`;
    }
    return read(at).trim() === word ? null : `the word given is not the one in ${at}`;
  } catch { return `there is no ${at} that can be read, which the launcher of a copy leaves`; }
}
