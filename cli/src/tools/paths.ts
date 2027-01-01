import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

// Folders and files under the home folder that hold credentials. Nothing in them is read, listed or searched.
export const HOME_SECRETS = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.config/gh/hosts.yml',
  '.config/gcloud',
  '.netrc',
  '.git-credentials',
  'Library/Keychains',
  '.npmrc',
  '.pypirc',
  '.codex',
  '.claude',
  '.claude.json',
  '.docker/config.json',
  '.kube/config',
];
// Names that hold credentials wherever they are, checked against every part of a path.
const SECRET_NAMES = [/^\.env(\..*)?$/i, /\.pem$/i, /\.key$/i, /\.p12$/i, /\.pfx$/i, /credentials.*\.json$/i, /secret/i, /^id_(rsa|dsa|ecdsa|ed25519)$/i];

export const BLOCKED = 'Blocked: sensitive credential path';

export type Where = { cwd: string; home?: string };

// ~ and relative paths, against the working directory.
export function resolvePath(path: string, { cwd, home = homedir() }: Where): string {
  if (path === '~') return home;
  if (path.startsWith('~/')) return join(home, path.slice(2));
  return isAbsolute(path) ? resolve(path) : resolve(cwd, path);
}

// The root folder already ends in the separator.
const within = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

// Whether one file or folder name is a credential's, as Trimates' tools refuse it.
export const secretName = (name: string) => SECRET_NAMES.some((re) => re.test(name));

// A name as the file system may match it: APFS folds case and compatible letters, a long s as s, and HFS+ also ignored some
// invisible characters. Folding more than either only refuses a few names nobody needs.
export const foldName = (name: string) => name.replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFKC').toUpperCase().toLowerCase();
export const secretByAnySpelling = (name: string) => [name, name.normalize('NFC'), foldName(name)].some(secretName);

function named(path: string, home: string): boolean {
  if (HOME_SECRETS.some((s) => within(path, join(home, s)))) return true;
  return path.split(sep).some((part) => SECRET_NAMES.some((re) => re.test(part)));
}

// Whether a path is a credential, as written and, when it exists, where a symlink leads.
export function isSecret(path: string, home = homedir()): boolean {
  const abs = resolve(path);
  if (named(abs, home)) return true;
  try {
    return named(realpathSync.native(abs), home);
  } catch {
    return false;
  }
}

// A directory a whole-tree search from would reach a credential folder: the home folder or any folder above
// one of them, such as ~/.config or ~/Library.
export function holdsSecrets(dir: string, home = homedir()): boolean {
  const abs = resolve(dir);
  let real = abs;
  try {
    real = realpathSync.native(abs);
  } catch {}
  return [abs, real].some((d) => HOME_SECRETS.some((s) => within(join(home, s), d)) || within(home, d));
}

// For the screen: the home folder as ~.
// A path or name can hold anything but NUL, a new line included. Where one goes into what the model reads as
// instructions, each control character becomes ?, so it stays one line and cannot start a line of its own.
export const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '?');
// The same for a name put inside a quoted or longer sentence: it cannot close the quotes, nor fill the line.
export const asData = (text: string, most = 120) => {
  const said = oneLine(text).replaceAll('"', "'");
  return said.length > most ? `${said.slice(0, most - 1)}…` : said;
};

export function tidy(path: string, home = homedir()): string {
  return within(path, home) ? `~${path.slice(home.length)}` : path;
}

// What a search skips by name: the same patterns as globs, for rg and grep.
export const SECRET_GLOBS = ['.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx', '*credentials*.json', '*secret*', '*Secret*', '*SECRET*', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519'];

// The project a folder is in: the nearest folder above it with a .git, or the folder itself.
export function projectRoot(dir: string): string {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return d;
    if (dirname(d) === d) return dir;
  }
}
