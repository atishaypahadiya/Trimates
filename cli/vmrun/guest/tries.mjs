// Puts one design edit at a time into the app's files, each on the files as they were before any.
//   take <app> <recipe>              what the files of all edits are before any, to standard output
//   put <app> <recipe> <first> <n>   those files back, checked, and then the files of edit n; none with n = none
// Runs as the app's user, so it can write nothing that the app cannot.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [what, app, recipeFile, firstFile, n] = process.argv.slice(2);
const { tries } = JSON.parse(readFileSync(recipeFile, 'utf8'));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

// undefined where nothing is there. The app ran between two edits, and may have put a link where a file was.
function place(path) {
  const parts = path.split('/');
  let at = app;
  for (const [i, part] of parts.entries()) {
    at = join(at, part);
    const s = lstatSync(at, { throwIfNoEntry: false });
    if (!s) return undefined;
    if (i < parts.length - 1 ? !s.isDirectory() : !s.isFile() || s.nlink !== 1) throw new Error('not a plain file');
  }
  return at;
}
const read = (path) => {
  const at = place(path);
  return at && readFileSync(at);
};
function remove(path) {
  rmSync(join(app, path));
  // Only folders left empty, as one the edit made is.
  for (let dir = dirname(path); dir !== '.'; dir = dirname(dir)) {
    try {
      rmdirSync(join(app, dir));
    } catch {
      return;
    }
  }
}
function write(path, bytes, mode) {
  place(path);
  mkdirSync(dirname(join(app, path)), { recursive: true });
  writeFileSync(join(app, path), bytes, mode === undefined ? {} : { mode });
}

const paths = [...new Set(tries.flat().map((f) => f.path))];
if (what === 'take') {
  const first = {};
  for (const path of paths) {
    const bytes = read(path);
    first[path] = bytes ? { sha256: digest(bytes), mode: lstatSync(join(app, path)).mode & 0o777, text: bytes.toString('base64') } : null;
  }
  process.stdout.write(JSON.stringify(first));
} else {
  const first = JSON.parse(readFileSync(firstFile, 'utf8'));
  for (const path of paths) {
    const now = read(path);
    if (first[path] === null) {
      if (now) remove(path);
      if (read(path)) throw new Error('still there');
    } else {
      if (!now || digest(now) !== first[path].sha256) write(path, Buffer.from(first[path].text, 'base64'), first[path].mode);
      if (digest(read(path)) !== first[path].sha256) throw new Error('not the same again');
    }
  }
  for (const f of n === 'none' ? [] : tries[Number(n)]) {
    if (f.content === null) remove(f.path);
    else write(f.path, f.content);
  }
}
