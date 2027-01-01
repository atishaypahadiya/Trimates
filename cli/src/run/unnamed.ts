import { turnedName } from './full-strength.js';
import type { Files } from './shipped-settings.js';

// Read by Node, its libraries or the system itself, whatever the app and its packages name.
const BY_SYSTEM = /^(?:TZ|TZDIR|LANG|LANGUAGE|LC_\w+|LD_\w+|DYLD_\w+|NODE_\w+|NODE|UV_\w+|SSL_\w+|OPENSSL_\w+|SSLKEYLOGFILE|NPM_\w+|YARN_\w+|PNPM_\w+|COREPACK_\w+|MALLOC_\w+|GLIBC_\w+|ICU_\w+|PATH|HOME|USER|SHELL|PWD|TMP|TEMP|TMPDIR|HOSTNAME|RES_OPTIONS|LOCALDOMAIN|(?:HTTPS?|ALL|NO)_PROXY|PG\w+)$/i;
// What holds no setting's name that anything acts on: pictures, sounds, fonts and text for people.
const SAYS_NOTHING = /(?:\.(?:png|jpe?g|gif|webp|avif|ico|icns|svg|woff2?|ttf|otf|eot|mp[34]|webm|wav|mov|pdf|mdx?|markdown)|(?:^|\/)LICENSE[^/]*)$/i;

const mentions = (name: string): RegExp => {
  const words = name.split('_');
  const starts = words.slice(0, -1).map((_, i) => `${words.slice(0, i + 1).join('_')}_`).filter((s) => s.replaceAll('_', ''));
  return new RegExp([name, ...starts.map((s) => `${s}(?![a-z0-9_])`)].join('|'), 'i');
};

// An env file gives the setting its value, which says nothing of its use; put into another value there, it is used.
const ENV_FILE = /(?:^|\/)\.env[^/]*$/i;
const putInto = (name: string): RegExp => new RegExp(`^[^#\\n=]*=[^\\n]*\\b${name}\\b`, 'im');

// The settings that nothing names: no file of the whole project (code, tests, scripts, compose files, workflows; the other
// apps of the repository too), and none of its packages, as vmrun/guest/named.mjs read them in the VM. What could not be
// read counts as naming it.
export function freeIn(files: Files & { missing?: boolean }, unnamed: ReadonlySet<string>): (name: string) => boolean {
  const known = new Map<string, boolean>();
  const ask = (name: string) => {
    if (files.missing || !/^\w+$/.test(name) || !unnamed.has(name) || BY_SYSTEM.test(name)) return false;
    const turned = turnedName(name);
    const words = [mentions(name), ...(turned ? [mentions(turned)] : [])];
    const read = files.files.filter((f) => !SAYS_NOTHING.test(f));
    files.load?.(read);
    return !read.some((f) => {
      const text = files.read(f);
      return text === undefined || (ENV_FILE.test(f) ? putInto(name).test(text) : words.some((w) => w.test(text)));
    });
  };
  return (name) => {
    if (!known.has(name)) known.set(name, ask(name));
    return known.get(name)!;
  };
}
