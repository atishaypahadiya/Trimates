import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { HOME_SECRETS } from '../tools/paths.js';

// The macOS sandbox profile every program Trimates hands work to runs in: coding agents and inspectors.

const OPEN = '/usr/bin/open';

// Seatbelt's quoting: a path is a string literal.
const quote = (path: string) => `"${path.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
// A path as the start of a Seatbelt regular expression.
const literal = (path: string) => path.replace(/[\\^$.|?*+()[\]{}"]/g, (c) => `\\${c}`);
const real = (paths: string[]) => [
  ...new Set(
    paths.flatMap((p) => {
      try {
        return [realpathSync.native(p)];
      } catch {
        return [];
      }
    }),
  ),
];

// Where any program may write: devices (script's terminal among them) and the temporary folders.
const SCRATCH = ['/dev', '/private/tmp', '/private/var/tmp', '/private/var/folders'];
// Seatbelt's regular expressions have no flag to ignore case, and the disk ignores it: .ENV opens the same
// file as .env would. Each letter becomes both of its cases.
export const nocase = (re: string) => re.replace(/\\.|[a-z]/gi, (c) => (c.length === 2 ? c : `[${c.toLowerCase()}${c.toUpperCase()}]`));
// File names that hold credentials wherever they are, as src/tools/paths.ts names them, one path part each.
export const SECRET_PARTS = ['\\.env(\\.[^/]*)?', '[^/]*\\.pem', '[^/]*\\.key', '[^/]*\\.p12', '[^/]*\\.pfx', '[^/]*credentials[^/]*\\.json', '[^/]*secret[^/]*', 'id_(rsa|dsa|ecdsa|ed25519)'].map(nocase);
// In an agent's own folder it keeps its sessions and logs, but not what it would load next time it starts:
// settings, MCP servers, hooks, instructions, extensions, at any depth.
const CONFIG = nocase('(.*/)?([^/]*\\.(json|jsonc|toml|ya?ml|md|sh|env)|(extensions|skills|plugins|hooks|commands|workflows|rules|agents)(/.*)?)');

export type Fence = {
  // Folders nothing may be written in: the project and Trimates' own home.
  protect: string[];
  // Links kept from being removed or swapped, guarded as themselves and not where they lead: each leads where
  // a fence cannot refuse writes, /dev/null or the home folder, and someone's git reads through it.
  links?: string[];
  home: string;
  // The agent's own folders under the home folder, where it may write all but its configuration.
  state?: string[];
  // Credentials the agent itself must read to sign in, left readable for it alone.
  ownSecrets?: string[];
  // Folders it may neither read nor write in: Trimates' home, with saved conversations.
  hide?: string[];
  // Folders it may write in though they are not scratch: a fix run's own checkout. Inside them it still may not
  // write a .git at any depth, a file named as a credential, or a link of either kind, and the protected folders
  // still win.
  writable?: string[];
  // Folders whose files it may read whatever their names, a scanner's project and its own code among them.
  // The home folder's credential folders and the hidden ones stay refused inside them.
  readable?: string[];
  // Example env files it may read though every other env file stays refused, each by its own path: Erlang's
  // alone, chosen by suffix in src/inspectors/env-examples.ts, never a link. Its report names no value in them.
  envExamples?: string[];
  // Source files closed only for the word "secret" in their path, and the folders of that name on the way to them, each by
  // its own path (src/inspectors/secret-sources.ts).
  sources?: string[];
  // No network at all, and no way round it through another app: no Apple events, no pasteboard.
  offline?: boolean;
  // As offline, but for connections out to this one port on this computer: the page an inspector of pages
  // loads, and nothing else there or anywhere.
  onlyPort?: number;
  // The only programs it may start, by path; any other is refused. Left out, it may start any.
  exec?: string[];
  // With exec, the folders any program inside of which it may start too: a browser and its helpers.
  execUnder?: string[];
  // No link of either kind made anywhere: one could point what Trimates reads afterwards at a credential.
  noLinks?: boolean;
};

// Every folder above each path, up to the root, less those inside one of the paths themselves.
// A path as Seatbelt will see it: real where it exists, and otherwise the real folder above it with the rest
// as named, so a folder not there yet is kept from being made.
export function settled(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(settled(up), basename(path));
  }
}

// What a protected path guards: where it leads; each link met on the way there as itself, those its targets
// pass through too, since a link guarded only where it leads could be removed and a folder of the fenced
// program's own put in its place; and a path not there yet, where it would be made. One inside another says
// nothing more.
function guardPaths(paths: string[]): string[] {
  const out = new Set<string>();
  for (const p of paths) {
    if (!p.startsWith('/')) continue;
    out.add(settled(p));
    linksOnTheWay(p, out);
  }
  return [...out].filter((p) => ![...out].some((q) => q !== p && p.startsWith(`${q === '/' ? '' : q}/`)));
}

// One part at a time, as the kernel goes: a link's target takes the place of the link, and .. climbs from
// where the path has really got to, not from its text. Each link met is guarded as itself, and the end too.
function linksOnTheWay(path: string, out: Set<string>, keepEnd = true): string {
  const pending = path.split('/').filter(Boolean);
  let at = '/';
  // The kernel gives up on a chain this long, so nothing past it is reached.
  for (let hops = 0; pending.length > 0; ) {
    const part = pending.shift()!;
    if (part === '.') continue;
    if (part === '..') {
      at = dirname(at);
      continue;
    }
    const here = join(at, part);
    let target: string | undefined;
    try {
      if (lstatSync(here).isSymbolicLink()) target = readlinkSync(here);
    } catch {}
    if (target === undefined) {
      at = here;
      continue;
    }
    out.add(here);
    if (++hops > 40) return at;
    if (target.startsWith('/')) at = '/';
    pending.unshift(...target.split('/').filter(Boolean));
  }
  if (keepEnd) out.add(at);
  return at;
}

// A link guarded as itself, where it is, not where it leads: each link on the way to it, it, and each link its
// chain passes through, but never the end, which is what cannot be guarded.
function asThemselves(links: string[]): string[] {
  const out = new Set<string>();
  for (const l of links) {
    if (!l.startsWith('/') || l === '/') continue;
    out.add(join(linksOnTheWay(dirname(l), out, false), basename(l)));
    linksOnTheWay(l, out, false);
  }
  return [...out];
}

const above = (paths: string[]) => {
  const out = new Set<string>();
  for (const p of paths) for (let d = dirname(p); !out.has(d); d = dirname(d)) out.add(d);
  return [...out].filter((d) => !paths.some((p) => d === p || d.startsWith(`${p}/`)));
};

const execAllowed = (fence: Fence) =>
  [...new Set([...(fence.exec ?? []), ...real(fence.exec ?? [])])].map((p) => ` (literal ${quote(p)})`).join('') + real(fence.execUnder ?? []).map((p) => ` (subpath ${quote(p)})`).join('');

// Writing is refused everywhere but the scratch folders and the agent's own; inside the protected folders
// even those give way. Reading is refused for every credential Trimates' own tools refuse. Later rules win,
// so each one narrows the one before. Paths are resolved first: Seatbelt sees the real path an access goes
// to, so a link cannot get around it.
export function fenceProfile(fence: Fence): string {
  const home = real([fence.home])[0] ?? fence.home;
  const protect = guardPaths(fence.protect);
  const state = real((fence.state ?? []).map((s) => join(home, s)));
  const writable = real(fence.writable ?? []);
  const own = new Set(fence.ownSecrets ?? []);
  const secrets = HOME_SECRETS.filter((s) => !own.has(s)).map((s) => join(home, s));
  const subpaths = (paths: string[]) => paths.map((p) => ` (subpath ${quote(p)})`).join('');
  // Credential names count under the home folder and the project; nowhere else, so the system's own
  // certificate bundle stays readable.
  const roots = [home, ...protect.filter((p) => p !== home && !p.startsWith(`${home}/`))];
  const names = roots.flatMap((root) => SECRET_PARTS.map((part) => ` (regex #"^${literal(root)}/(.*/)?${part}(/.*)?$")`)).join('');
  // Each file as named, not resolved: resolving would turn a link to .env into a rule that allows .env.
  const examples = [...(fence.envExamples ?? []), ...(fence.sources ?? [])].map((p) => ` (literal ${quote(p)})`).join('');
  // A hidden folder is not written in either: a file moved out of it could be read where it lands.
  const hidden = real(fence.hide ?? []);
  const guarded = [...new Set([...protect, ...hidden, ...asThemselves(fence.links ?? []).filter((l) => !protect.some((p) => l === p || l.startsWith(`${p}/`)))])];
  // Seatbelt judges a write by the path it goes to at that moment, so a folder above a guarded one that sits
  // in a scratch folder could be renamed, written in under its new name and renamed back. Each is refused as
  // itself alone, which leaves making and removing every other file beside it to go on as before.
  const fixed = above(guarded).map((p) => ` (literal ${quote(p)})`).join('');
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    `(allow file-write*${subpaths([...SCRATCH, ...state])})`,
    // A link made there could lead a later write anywhere; a hard link from elsewhere Seatbelt already refuses.
    ...(state.length ? [`(deny file-write*${state.map((p) => ` (regex #"^${literal(p)}/${CONFIG}$")`).join('')})`, `(deny file-link${subpaths(state)})`, `(deny file-write-create (require-all (require-any${subpaths(state)}) (vnode-type SYMLINK)))`] : []),
    // git reads its hooks and config from a .git, and Trimates commits what is there afterwards: a link could
    // make that commit, or what Trimates reads next, reach outside the checkout.
    ...(writable.length
      ? [
          `(allow file-write*${subpaths(writable)})`,
          `(deny file-write*${writable.map((p) => ` (regex #"^${literal(p)}/(.*/)?${nocase('\\.git')}(/.*)?$")`).join('')}${writable.flatMap((p) => SECRET_PARTS.map((part) => ` (regex #"^${literal(p)}/(.*/)?${part}(/.*)?$")`)).join('')})`,
          `(deny file-link${subpaths(writable)})`,
          `(deny file-write-create (require-all (require-any${subpaths(writable)}) (vnode-type SYMLINK)))`,
          // The checkout as itself and each folder above it: moved out and back, or swapped for one made in a
          // scratch folder, it would come back holding whatever was put in it there.
          `(deny file-write*${[...writable, ...above(writable)].map((p) => ` (literal ${quote(p)})`).join('')})`,
        ]
      : []),
    ...(guarded.length ? [`(deny file-write*${subpaths(guarded)}${fixed})`] : []),
    ...(fence.readable?.length || examples
      ? [
          `(deny file-read*${names})`,
          ...(fence.readable?.length ? [`(allow file-read*${subpaths(real(fence.readable))})`] : []),
          ...(examples ? [`(allow file-read*${examples})`] : []),
          `(deny file-read*${subpaths([...secrets, ...hidden])})`,
        ]
      : [`(deny file-read*${subpaths([...secrets, ...hidden])}${names})`]),
    // An agent that cannot find its sign-in starts a new one in the browser (seen with agy); it should fail
    // instead, for the person to sign in to it outside Trimates.
    `(deny process-exec (literal "${OPEN}"))`,
    ...(fence.offline || fence.onlyPort !== undefined ? ['(deny network*)', '(deny appleevent-send)', '(deny mach-lookup (global-name "com.apple.pasteboard.1"))'] : []),
    // A port that is not one leaves the network shut rather than reaching Seatbelt as written.
    ...(fence.onlyPort !== undefined && Number.isInteger(fence.onlyPort) && fence.onlyPort > 0 && fence.onlyPort < 65536 ? [`(allow network-outbound (remote ip "localhost:${fence.onlyPort}"))`] : []),
    // An allow with nothing in it would allow every program, so an empty list allows none.
    ...(fence.exec ? ['(deny process-exec)', ...(execAllowed(fence) ? [`(allow process-exec${execAllowed(fence)})`] : [])] : []),
    ...(fence.noLinks ? ['(deny file-link)', '(deny file-write-create (vnode-type SYMLINK))'] : []),
    // Seatbelt checks a clone against the one folder named, so a clone of a folder would carry out every file
    // the read rules keep in it; cp and copyFile fall back to copying, file by file, each checked.
    '(deny file-clone)',
    // A disk image mounted over a folder above a guarded one would stand in for it, hooks and all, without a
    // write to anything the fence guards.
    '(deny file-mount)',
    '(deny file-unmount)',
  ].join('\n');
}
