// Which of these settings no installed package names: node named.mjs <folder> <home> <names as JSON>, as the app's own user. A setting that
// nothing names had no part in what the app answered. What could not be read counts as naming all of them.
import { closeSync, constants, existsSync, fstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOST_BYTES = 128 * 1024 * 1024;
const MS = 60_000;
// Read by nobody when the app runs.
const NOT_RUN = /(?:\.map|\.md|\.markdown|\.d\.[cm]?ts|\.(?:png|jpe?g|gif|webp|avif|ico|icns|svg|woff2?|ttf|otf|eot|mp[34]|webm|wav|pdf))$/i;
// Code may be in them, and they are not opened.
const PACKED = /\.(?:zip|tgz|tar|gz|br|xz|zst|bz2|7z|asar|jar)$/i;
const ASKED = /^[A-Za-z_]\w{3,63}$/;

// The name, or its start where the rest is put to it or taken from a list: 'COMPOSE_' in startsWith('COMPOSE_').
export const mentions = (name) => {
  const words = name.split('_');
  const starts = words.slice(0, -1).map((_, i) => `${words.slice(0, i + 1).join('_')}_`).filter((s) => s.replaceAll('_', ''));
  return new RegExp([name, ...starts.map((s) => `${s}(?![a-z0-9_])`)].join('|'), 'i');
};

function installed(root) {
  const out = [];
  const dirs = [root];
  while (dirs.length) {
    const dir = dirs.pop();
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const at = join(dir, e.name);
      // Packages kept in archives, or somewhere else, are not read.
      if (/^\.pnp\.c?js$/.test(e.name) || (e.name === 'node_modules' && !e.isDirectory())) return null;
      if (e.name === 'node_modules') out.push(at);
      else if (e.isDirectory() && e.name !== '.git') dirs.push(at);
    }
  }
  return out;
}

// A link to nothing leads nowhere: no code comes of it.
function leadsOut(link, top) {
  try {
    return !(realpathSync(link) + sep).startsWith(top);
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}

// The project's code owns these files and may still run: what is opened is no link and no pipe, and is measured once open.
function textOf(at) {
  const fd = openSync(at, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = fstatSync(fd);
    return s.isFile() && s.size <= MOST_BYTES ? readFileSync(fd, 'latin1') : undefined;
  } finally {
    closeSync(fd);
  }
}

// Packages put beside the project, as by npm install --global or npx. Corepack keeps only package managers.
function elsewhere(home) {
  const dirs = [home];
  while (dirs.length) {
    const dir = dirs.pop();
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules') return true;
      if (e.isDirectory() && e.name !== 'corepack') dirs.push(join(dir, e.name));
    }
  }
  return false;
}

export function unnamed(root, names, { now = Date.now, ms = MS, home, tell = () => {} } = {}) {
  const none = (why) => { tell(why); return []; };
  const end = now() + ms;
  let left = [...new Set(names)].filter((n) => ASKED.test(n)).map((name) => ({ name, re: mentions(name) }));
  try {
    const top = realpathSync(root) + sep;
    if (home && existsSync(home) && elsewhere(home)) return none('packages lie outside the project as well');
    const dirs = installed(root);
    if (!dirs?.length) return none(dirs ? 'no installed packages were found' : 'the packages are kept in archives or behind a link');
    while (dirs.length && left.length) {
      const dir = dirs.pop();
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const at = join(dir, e.name);
        if (e.isDirectory()) { dirs.push(at); continue; }
        // A link inside leads to another package here, or to the project's own code, which is read on the Mac.
        if (e.isSymbolicLink() && leadsOut(at, top)) return none('a link leads out of the project');
        if (!e.isFile() || NOT_RUN.test(e.name)) continue;
        if (PACKED.test(e.name)) return none('a packed file is among the packages');
        if (now() > end) return none('there was no time to read them all');
        const text = textOf(at);
        if (text === undefined) return none('a file is too large or no plain file');
        left = left.filter(({ re }) => !re.test(text));
      }
    }
  } catch {
    return none('a file or folder could not be read');
  }
  tell(`${left.length} of ${names.length} settings are named by no package`);
  return left.map(({ name }) => name);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , root, home, names] = process.argv;
  process.stdout.write(JSON.stringify(unnamed(root, JSON.parse(names), { home, tell: (why) => console.error(`guest: settings that no package names: ${why}`) })));
}
