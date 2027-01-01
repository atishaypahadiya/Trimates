import { posix } from 'node:path';
import { SECRET } from './env-shape.js';
import { NODE_PINNED, type NodeMajor } from './node-major.js';

// A project's own Dockerfile read as a list of steps, for the VM to take in its one copy of the repository. No image is
// downloaded and Docker never runs: the base image gives the Node or Bun version, COPY says which folder of the
// repository stands where, and only the commands that install, build, generate or start are kept.
// The repository is untrusted: each path and command kept here is checked, and all of it runs behind the VM's wall.
export type DockerStep = { dir: string; run: string; line: number; env?: Record<string, string> };
export type Followed = {
  file: string;
  // The line that starts the server.
  line: number;
  // The file that says this is the Dockerfile to use, when one does.
  namedBy?: string;
  node?: NodeMajor;
  bun?: true;
  install?: DockerStep;
  // Packages it installs for the whole machine, which its commands then call by name.
  globals: string[];
  steps: DockerStep[];
  env: Record<string, string>;
  // Settings its files put together from others, which only a sample gives a value or nothing does. Not whole, what is
  // left of one is no value to give.
  together?: Record<string, Together>;
  start: string;
  startDir: string;
  port?: number;
  // Where the image has a folder of the repository, for scripts that name it by its place there; and empty folders it makes.
  links: { at: string; to: string }[];
  folders: string[];
  // Folders its last stage takes from another stage, and where they lie then, both by their place in the repository.
  copied: { from: string; to: string }[];
  skipped: { line: number; text: string }[];
  // What it starts with, its entry script's text included, and what it builds: for telling which app it is for.
  starts: string;
  builds: string;
  // Its own start runs the migrations.
  migrates: boolean;
};
export type DockerRepo = { files: string[]; read: (rel: string) => string | undefined };
export type Together = { text: string; whole: boolean };
export type DockerPlace = { file: string; context: string; target?: string; namedBy?: string; env?: Record<string, string>; together?: Record<string, Together>; command?: string; port?: number };

type Instruction = { op: string; args: string; line: number };
type Stage = { name?: string; from: string; base?: number; at: number; list: Instruction[] };
type Mapping = { at: string; to: string };
// copies: files the steps copy to a place of their own, by that place, with where the repository has them.
type Place = { dirs: Mapping[]; files: Map<string, string>; copies: Map<string, string>; cwd: string; vars: Record<string, string>; env: Record<string, string>; unfilled: Set<string> };

const MAX_LINES = 2000;
const MAX_TEXT = 256 * 1024;
const MAX_STEPS = 20;
const COMMAND = /^[\x20-\x7e]{1,300}$/;
const FOLDER = /^(?:|(?=.{1,120}$)[A-Za-z0-9._@-]+(?:\/[A-Za-z0-9._@-]+)*)$/;
const PACKAGE = /^(?:@[\w.-]{1,60}\/)?[\w.-]{1,100}(?:@[\w.^~-]{1,40})?$/;
const SETTING = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
// Where an image may keep an app; anywhere else in the VM is the system's own.
const PLACE = /^\/(?:app|apps|code|data|config|keys|media|project|repo|server|service|src|web|workspace|work|build|dockerbuild|srv\/[\w.-]+|opt\/[\w.-]+|home\/[\w.-]+|usr\/(?:src|app)|var\/(?:www|app|lib\/app)|[A-Za-z][\w-]*)(?:\/[\w.@-]+)*$/;
const SYSTEM = /^\/(?:bin|boot|dev|etc|lib|lib64|lost\+found|media\/|mnt|proc|root|run|sbin|snap|sys|tmp|usr(?!\/(?:src|app)(?:\/|$))|var(?!\/(?:www|app|lib\/app)(?:\/|$))|home\/app(?:\/|$)|opt\/vmrun|srv\/(?:app|browser|probe|mirror|github|given|carry)(?:\/|$))/;
// No name in it starts with a dot, as the VM's own check has it: those hold a user's settings.
export const mayPlace = (path: string) => PLACE.test(path) && /^(?:\/[A-Za-z0-9_@][^/]*){1,8}$/.test(path) && !SYSTEM.test(`${path}/`) && !path.split('/').some((p) => p === '..' || p === '.') && path.length <= 120;

const clean = (path: string) => posix.normalize(path).replace(/^(?:\.\/)+|\/+$/g, '').replace(/^\.$/, '');
const inside = (path: string, dir: string) => dir === '' || dir === '/' || path === dir || path.startsWith(`${dir}/`);
const quote = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

export function instructions(text: string): Instruction[] {
  const out: Instruction[] = [];
  if (text.length > MAX_TEXT) return out;
  const lines = text.split(/\r?\n/).slice(0, MAX_LINES);
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(?:#|$)/.test(lines[i]!)) continue;
    const from = i;
    let whole = '';
    for (;;) {
      const l = lines[i] ?? '';
      // Docker drops a comment line inside a command that goes on.
      const comment = i > from && /^\s*#/.test(l);
      const more = /\\\s*$/.test(l);
      if (!comment) whole += `${l.replace(/\\\s*$/, '').trim()} `;
      if ((!more && !comment) || i + 1 >= lines.length) break;
      i++;
    }
    const m = /^\s*([A-Za-z]+)\s+([\s\S]*)$/.exec(whole);
    if (!m) continue;
    const args = m[2]!.trim();
    out.push({ op: m[1]!.toUpperCase(), args, line: from + 1 });
    const heredoc = /^(?:RUN|COPY)$/i.test(m[1]!) ? /<<-?\s*(["']?)(\w+)\1/.exec(args)?.[2] : undefined;
    if (heredoc) while (i + 1 < lines.length && lines[++i]!.trim() !== heredoc);
  }
  return out;
}

// $NAME, ${NAME}, ${NAME:-word} and ${NAME:+word}; undefined for any other form.
function expand(text: string, vars: Record<string, string>): string | undefined {
  let bad = false;
  const said = text.replace(/\$(?:\{([A-Za-z_]\w*)(?::([-+?])([^{}]*))?\}|([A-Za-z_]\w*)|(.))/g, (_, a: string | undefined, how: string | undefined, word: string | undefined, b: string | undefined, other: string | undefined) => {
    if (other !== undefined) {
      bad = true;
      return '';
    }
    const v = vars[(a ?? b)!] ?? '';
    return how === '-' ? v || word! : how === '+' ? (v ? word! : '') : v;
  });
  return bad ? undefined : said;
}

// Whether a text put together from settings lacks one of them: "https://" from https://$DOMAIN is no address.
const lacks = (text: string, vars: Record<string, string>) => {
  const refs = [...text.matchAll(/\$(?:\{[A-Za-z_]\w*(?::[-+?][^{}]*)?\}|[A-Za-z_]\w*)/g)].map((m) => m[0]);
  return refs.some((r) => r !== text.trim() && !r.includes(':+') && !expand(r, vars));
};

export function words(text: string): string[] | undefined {
  const out: string[] = [];
  let word: string | undefined;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "'" || c === '"') {
      const end = text.indexOf(c, i + 1);
      if (end < 0) return undefined;
      word = (word ?? '') + text.slice(i + 1, end);
      i = end;
    } else if (/\s/.test(c)) {
      if (word !== undefined) out.push(word);
      word = undefined;
    } else if (c === '\\' && i + 1 < text.length) word = (word ?? '') + text[++i]!;
    else word = (word ?? '') + c;
  }
  return word === undefined ? out : [...out, word];
}

function pairs(args: string): [string, string][] {
  const first = /^([A-Za-z_]\w*)\s+(.+)$/.exec(args);
  if (first && !/^[A-Za-z_]\w*=/.test(args)) return [[first[1]!, words(first[2]!)?.join(' ') ?? '']];
  return (words(args) ?? []).flatMap((w): [string, string][] => {
    const i = w.indexOf('=');
    return i > 0 ? [[w.slice(0, i), w.slice(i + 1)]] : [[w, '']];
  });
}

// A shell line at its own && and ;, or undefined where it holds anything more than one command after another.
export function commandsIn(line: string): string[] | undefined {
  const out: string[] = [];
  let from = 0;
  let quoted: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '\\' && quoted === '"') i++;
      else if (c === quoted) quoted = undefined;
      continue;
    }
    if (c === '\\') i++;
    else if (c === "'" || c === '"') quoted = c;
    else if (c === '`' || c === '(' || c === ')' || c === '|' || (c === '&' && line[i + 1] !== '&' && line[i - 1] !== '>')) return undefined;
    else if (c === ';' || (c === '&' && line[i + 1] === '&')) {
      out.push(line.slice(from, i));
      if (c === '&') i++;
      from = i + 1;
    }
  }
  if (quoted) return undefined;
  const all = [...out, line.slice(from)].map((s) => s.trim()).filter(Boolean);
  return all.some((s) => /^(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|function|\{|\})\b|^[{}]/.test(s)) ? undefined : all;
}

// if [ … ]; then …; fi on a build setting, taken as the setting's own value has it: undefined where the test is another.
export function settled(line: string, vars: Record<string, string>): string | undefined {
  let said = line;
  for (let i = 0; i < 10; i++) {
    const m = /(^|&&\s*|;\s*)if\s+\[\[?\s+([^\]]{1,200}?)\s+\]\]?\s*;\s*then\s+((?:(?!\bif\s)[\s\S])*?);?\s*(?:else\s+((?:(?!\bif\s)[\s\S])*?);?\s*)?\bfi\b/.exec(said);
    if (!m) return said;
    const w = words(m[2]!)?.map((x) => expand(x, vars));
    if (!w || w.some((x) => x === undefined)) return undefined;
    const yes = w.length === 2 && w[0] === '-n' ? w[1] !== '' : w.length === 2 && w[0] === '-z' ? w[1] === '' : w.length === 3 && /^==?$/.test(w[1]!) ? w[0] === w[2] : w.length === 3 && w[1] === '!=' ? w[0] !== w[2] : undefined;
    if (yes === undefined) return undefined;
    said = `${said.slice(0, m.index)}${m[1]}${(yes ? m[3]! : (m[4] ?? '')).trim() || 'true'}${said.slice(m.index + m[0].length)}`;
  }
  return undefined;
}

const PM = /^(?:npm|pnpm|yarn|bun)$/;
const PRODUCTION = /(?:^|\s)(?:--omit[= ]dev|--only[= ]prod(?:uction)?|--prod(?:uction)?(?:=true)?|-P)(?=\s|$)/;
// Tidying an image, setting up its users or its package managers: nothing the VM lacks for being left out.
const HOUSEKEEPING = /^(?:chown|chmod|chgrp|adduser|addgroup|useradd|groupadd|usermod|corepack|set|true|:|test|\[|ls|cat|pwd|whoami|sync|update-ca-certificates|locale-gen)\b|^(?:npm|yarn|pnpm|bun)\s+(?:config|cache|prune|store|set|--version|-v|pm\s+cache)\b|^(?:apt-get|apt)\s+(?:-\S+\s+)*(?:update|clean|autoclean|autoremove|purge|remove|upgrade)\b|^apk\s+(?:-\S+\s+)*(?:update|upgrade|del|cache)\b|^(?:node|npm|npx|yarn|pnpm|bun)\s+(?:--version|-v)\s*$/;
// System packages the VM has already, or that only an image needs.
const HAS_ALREADY = /^(?:dumb-init|tini|ca-certificates|curl|wget|tzdata|bash|git|openssl|python3?|py3-setuptools|make|g\+\+|gcc|musl-dev|build-base|build-essential|libc6-compat|gcompat|libstdc\+\+|procps|gnupg|unzip|tar|jq|su-exec|gosu|node-gyp)(?:=.*)?$/;
const RUNNERS = /^(?:npm|npx|pnpm|pnpx|yarn|bun|bunx|node|tsc|tsx|ts-node|turbo|nx|vite|next|nest|esbuild|rollup|webpack|prisma)$/;
const FILES = /^(?:cp|mv|mkdir|rm|touch|ln|sed|envsubst|echo|printf|install)$/;

type Kind = { kind: 'install' | 'production' | 'step' | 'files' | 'nothing' | 'unknown' } | { kind: 'global'; packages: string[] } | { kind: 'cd'; to: string };
export function kindOf(command: string): Kind {
  const all = words(command);
  if (!all?.length) return { kind: 'unknown' };
  let w = all;
  while (w.length > 1 && /^[A-Za-z_]\w*=/.test(w[0]!)) w = w.slice(1);
  const [p, ...rest] = w as [string, ...string[]];
  const said = w.join(' ');
  if (p === 'cd') return rest.length === 1 ? { kind: 'cd', to: rest[0]! } : { kind: 'unknown' };
  const system = /^(?:apt-get|apt|apk)$/.test(p) ? rest.filter((x) => !x.startsWith('-')) : [];
  if (/^(?:install|add)$/.test(system[0] ?? '') && system.slice(1).every((x) => HAS_ALREADY.test(x) || /^\d?>/.test(x))) return { kind: 'nothing' };
  if (HOUSEKEEPING.test(said) || (/^(?:echo|printf)$/.test(p) && !command.includes('>'))) return { kind: 'nothing' };
  if (PM.test(p)) {
    const names = rest.filter((x) => !x.startsWith('-'));
    const flags = rest.filter((x) => x.startsWith('-'));
    const global = flags.some((f) => f === '-g' || f === '--global') || (p === 'yarn' && names[0] === 'global');
    if (global) {
      const packages = names.slice(p === 'yarn' ? 2 : 1).filter((x) => !/^(?:npm|pnpm|yarn|corepack|bun)(?:@|$)/.test(x));
      return packages.every((x) => PACKAGE.test(x)) ? (packages.length ? { kind: 'global', packages } : { kind: 'nothing' }) : { kind: 'unknown' };
    }
    const focus = p === 'yarn' && names[0] === 'workspaces' && names[1] === 'focus';
    if (focus || /^(?:ci|install|i|clean-install|fetch)$/.test(names[0] ?? '') || (p === 'yarn' && !names.length)) return { kind: PRODUCTION.test(` ${rest.join(' ')}`) ? 'production' : focus || names.length < 2 ? 'install' : 'step' };
    return { kind: 'step' };
  }
  if (RUNNERS.test(p) || /^\.{1,2}\/[\w./-]+$/.test(p) || (/^(?:sh|bash)$/.test(p) && rest[0] !== undefined && !rest[0].startsWith('-'))) return { kind: 'step' };
  return { kind: FILES.test(p) ? 'files' : 'unknown' };
}

function stagesOf(list: Instruction[]): { stages: Stage[]; args: Record<string, string> } {
  const args: Record<string, string> = {};
  const stages: Stage[] = [];
  for (const x of list) {
    if (x.op === 'FROM') {
      const w = (expand(x.args, args) ?? '').split(/\s+/).filter((p) => !p.startsWith('--'));
      const from = w[0] ?? '';
      const base = stages.findIndex((s) => s.name !== undefined && s.name === from.toLowerCase());
      stages.push({ from, at: x.line, list: [], ...(/^as$/i.test(w[1] ?? '') && w[2] ? { name: w[2].toLowerCase() } : {}), ...(base >= 0 ? { base } : {}) });
    } else if (!stages.length) {
      if (x.op === 'ARG') for (const [n, v] of pairs(x.args)) args[n] = expand(v, args) ?? '';
    } else stages.at(-1)!.list.push(x);
  }
  return { stages, args };
}

const NODE_IMAGE = /(?:^|\/)node:?v?(\d{1,3})?|(?:^|\/)nodejs-?(\d{1,3})?|alpine-node:(\d{1,3})/;
const BUN_IMAGE = /(?:^|\/)bun(?::|$|@|-)/;
const OTHER_IMAGE = /(?:^|\/)(?:python|golang|rust|ruby|php|openjdk|eclipse-temurin|dotnet|elixir|erlang|deno|nginx|caddy|httpd|traefik|mongo|postgres|mysql|redis)(?:$|[:@-])|(?:^|\/)(?:nginx|caddy)[\w-]*(?:$|[:@])/;

// The longest folder of the image that holds a path, and where that is in the repository.
function repoPath(p: Place, path: string): string | undefined {
  const hit = p.dirs.filter((d) => inside(path, d.at)).sort((a, b) => b.at.length - a.at.length)[0];
  if (!hit) return undefined;
  const rel = clean(posix.join(hit.to, path.slice(hit.at === '/' ? 0 : hit.at.length).replace(/^\//, '')));
  return FOLDER.test(rel) && !rel.split('/').includes('..') ? rel : undefined;
}
const held = (p: Place, path: string) => posix.resolve('/', p.cwd, path);

// A command with each place it names in the image given by its place in the copy, and no cache kept where only root writes.
const inCopy = (p: Place, dir: string, c: string) =>
  c
    .replace(/^(?:[A-Z_][A-Z0-9_]*=\/(?:root|usr|var|tmp|cache|pnpm)\S*\s+)+/, '')
    .replace(/(^|[\s=])(\/[\w./@-]+)(?=$|[\s;])/g, (all, before: string, path: string) => {
      const rel = repoPath(p, posix.normalize(path));
      return rel === undefined ? all : `${before}${posix.relative(`/${dir}`, `/${rel}`) || '.'}${path.endsWith('/') ? '/' : ''}`;
    });

// COPY a/b/c /x/b/c says that a is at /x: the endings that agree are taken off both.
function learn(p: Place, at: string, to: string): void {
  let a = at;
  let b = to;
  while (b !== '' && a !== '/' && posix.basename(a) === posix.basename(b) && a.lastIndexOf('/') > 0) {
    a = posix.dirname(a);
    b = posix.dirname(b) === '.' ? '' : posix.dirname(b);
  }
  if (a !== '/' && FOLDER.test(b) && !p.dirs.some((d) => d.at === a)) p.dirs.push({ at: a, to: b });
}

const folderOf = (dir: string) => (dir ? `mkdir -p ${quote(dir)} && ` : '');
const readOnly = (x: string) => x.replace(/\/\*+$/, '').replace(/[^/]*[*?[][^/]*$/, '');

// follow reads one Dockerfile, or says why it cannot be followed.
export function follow(repo: DockerRepo, place: DockerPlace, tracked = new Set(repo.files)): Followed | { why: string } {
  const text = repo.read(place.file);
  if (text === undefined) return { why: 'it could not be read' };
  const list = instructions(text);
  const { stages, args } = stagesOf(list);
  if (!stages.length) return { why: 'it has no FROM line' };
  const last = place.target ? stages.findIndex((s) => s.name === place.target!.toLowerCase()) : stages.length - 1;
  if (last < 0) return { why: 'it has no stage of the name its compose file asks for' };
  const folders = new Set<string>(['']);
  for (const f of repo.files) for (let d = posix.dirname(f); d !== '.' && !folders.has(d); d = posix.dirname(d)) folders.add(d);

  const copied = (s: Stage) => s.list.flatMap((x) => (x.op === 'COPY' ? (/--from=(\S+)/.exec(x.args)?.[1] ?? []) : [])).map((n) => stages.findIndex((t, i) => t.name === n.toLowerCase() || String(i) === n)).filter((i) => i >= 0);
  const used = new Set<number>();
  const visit = (i: number) => {
    if (used.has(i)) return;
    used.add(i);
    if (stages[i]!.base !== undefined) visit(stages[i]!.base!);
    copied(stages[i]!).forEach(visit);
  };
  visit(last);
  const rootImage = (i: number): string => (stages[i]!.base !== undefined ? rootImage(stages[i]!.base!) : stages[i]!.from);
  const finalImage = rootImage(last);
  if (OTHER_IMAGE.test(finalImage)) return { why: `its last stage is made from ${/^[\w./:@-]{1,60}$/.test(finalImage) ? finalImage : 'another image'}, not Node or Bun` };
  const images = [last, ...[...used].filter((i) => i !== last)].map(rootImage);
  const image = images.find((i) => NODE_IMAGE.test(i) || BUN_IMAGE.test(i));
  if (!image) return { why: 'no stage it uses is made from a Node or Bun image' };
  const major = NODE_IMAGE.exec(image)?.slice(1).find(Boolean);
  const node = major ? (NODE_PINNED.find(([, v]) => v[0] >= Number(major))?.[0] ?? '26') : undefined;

  const places = new Map<number, Place>();
  const steps: DockerStep[] = [];
  const skipped: Followed['skipped'] = [];
  const globals: string[] = [];
  const makes = new Set<string>();
  const taken: Followed['copied'] = [];
  let install: DockerStep | undefined;
  let cmd: Instruction | undefined;
  let entry: Instruction | undefined;
  let exposed: number | undefined;
  const skip = (line: number, said: string) => {
    if (skipped.length < 20) skipped.push({ line, text: said.replace(/[^\x20-\x7e]/g, '?').slice(0, 120) });
  };
  const step = (p: Place, dir: string, run: string, line: number, isInstall = false) => {
    if (!COMMAND.test(run) || !FOLDER.test(dir) || steps.length >= MAX_STEPS) return skip(line, run);
    if ([...steps, ...(install ? [install] : [])].some((s) => s.dir === dir && s.run === run)) return;
    // An install for production alone leaves out what its build needs.
    const env = Object.fromEntries(Object.entries({ ...p.vars, ...p.env }).filter(([n, v]) => SETTING.test(n) && v !== '' && !p.unfilled.has(n) && v.length <= 500 && !(isInstall && n === 'NODE_ENV') && !/^(?:PATH|HOME|PORT|HOST|HOSTNAME|NODE_OPTIONS|LD_\w+)$/.test(n)));
    const made = { dir, run, line, ...(Object.keys(env).length ? { env } : {}) };
    if (isInstall && !install && !steps.length) install = made;
    else steps.push(made);
  };

  const run = (p: Place, x: Instruction) => {
    let line = x.args.replace(/^(?:--\S+\s+)+/, '');
    if (line.startsWith('[')) {
      const a = jsonWords(line);
      if (!a) return skip(x.line, x.args);
      line = a[0] && /^(?:\/bin\/)?(?:ba)?sh$/.test(a[0]) && a[1] === '-c' && a.length === 3 ? a[2]! : a.map(quote).join(' ');
    }
    const vars = { ...p.vars, ...p.env };
    const parts = /<<-?\s*["']?\w/.test(line) ? undefined : commandsIn(settled(line, vars) ?? line);
    if (!parts) return skip(x.line, line);
    let cwd = p.cwd;
    for (const raw of parts) {
      const dir = repoPath(p, cwd);
      const c = inCopy(p, dir ?? '', raw);
      const k = kindOf(c);
      if (k.kind === 'cd') cwd = posix.resolve('/', cwd, expand(k.to, vars) ?? '.');
      else if (k.kind === 'nothing' || k.kind === 'production') {
        if (k.kind === 'production' && dir !== undefined && !install) wanted.push({ p, dir, line: x.line });
      } else if (k.kind === 'global') globals.push(...k.packages.filter((g) => !globals.includes(g)));
      else if (k.kind === 'unknown') skip(x.line, c);
      else if (k.kind === 'files') files(p, cwd, dir, c, x.line);
      else if (dir === undefined) skip(x.line, c);
      else step(p, dir, c, x.line, k.kind === 'install');
    }
  };
  const wanted: { p: Place; dir: string; line: number }[] = [];
  // cp, mv, rm and the like: kept where they stay in the repository's own copy; a folder made elsewhere is made empty.
  const files = (p: Place, cwd: string, dir: string | undefined, c: string, line: number) => {
    const w = words(c)!;
    const paths = w.slice(1).filter((a) => !a.startsWith('-') && !/^[<>]/.test(a));
    const outside = paths.filter((a) => a.startsWith('/') && repoPath(p, a) === undefined);
    if (w[0] === 'mkdir' || (w[0] === 'install' && w.includes('-d'))) {
      for (const a of paths) if (a.startsWith('/') || w[0] === 'mkdir') {
        const abs = posix.resolve('/', cwd, a);
        if (repoPath(p, abs) === undefined && mayPlace(abs)) makes.add(abs);
        else if (repoPath(p, abs) !== undefined && w[0] === 'mkdir' && dir !== undefined) step(p, '', `mkdir -p ${quote(repoPath(p, abs) || '.')}`, line);
      }
      return;
    }
    if (w[0] === 'rm' && (outside.length || paths.some((a) => /(?:^|\/)node_modules(?:\/|$)/.test(a)))) return;
    if (dir === undefined || outside.length) return skip(line, c);
    step(p, dir, c, line);
  };

  const copy = (p: Place, x: Instruction) => {
    const from = /--from=(\S+)/.exec(x.args)?.[1];
    const plain = (expand(x.args.replace(/^(?:--\S+\s+)+/, ''), { ...p.vars, ...p.env }) ?? '').trim();
    const w = plain.startsWith('[') ? jsonWords(plain) : words(plain);
    if (!w || w.length < 2 || w.some((a) => a.startsWith('<<'))) return;
    const dst = w.at(-1)!;
    const isDir = /(?:^|\/)\.?$/.test(dst) || w.length > 2;
    const to = held(p, dst);
    const other = from === undefined ? undefined : places.get(stages.findIndex((t, i) => t.name === from.toLowerCase() || String(i) === from));
    if (from !== undefined && !other) return;
    for (const src of w.slice(0, -1)) {
      const base = readOnly(src);
      const globbed = base !== src;
      const rel = other ? repoPath(other, held({ ...other, cwd: '/' }, base)) : clean(posix.join(place.context, base.replace(/^\/+/, '')));
      if (rel === undefined || !FOLDER.test(rel) || rel.split('/').includes('..')) {
        const image = other?.files.get(posix.resolve('/', src));
        if (image !== undefined) p.files.set(isDir ? posix.join(to, posix.basename(src)) : to, image);
        continue;
      }
      const file = !globbed && tracked.has(rel);
      if (!file && !globbed && !other && !folders.has(rel)) continue;
      const parent = (f: string) => (posix.dirname(f) === '.' ? '' : posix.dirname(f));
      const target = file && isDir ? posix.join(to, posix.basename(rel)) : to;
      const known = repoPath(p, target);
      if (other && p === places.get(last) && rel && !file && !globbed && taken.length < 20) taken.push({ from: rel, to: known ?? rel });
      if (known === undefined) {
        // One file into a folder of the system's, as an entry script is, says nothing of the rest of that folder.
        if (file && !mayPlace(target)) p.files.set(target, rel);
        else if (file) (posix.basename(target) === posix.basename(rel) ? learn(p, posix.dirname(target), parent(rel)) : void p.files.set(target, rel));
        else learn(p, to, rel);
      } else if (known !== rel && !inside(known, rel) && !(rel === '' && !file)) {
        // Its place in the image is not its place in the repository: here a copy is really made.
        if (file) p.copies.set(target, rel);
        const what = globbed ? `${rel ? `${rel}/` : ''}${src.slice(base.length)}` : rel;
        if (/^[\w@%+=:,./*?-]+$/.test(what)) step(p, '', file || globbed ? `${folderOf(isDir ? (repoPath(p, to) ?? '') : parent(known))}cp -R ${what} ${quote(known || '.')}` : `mkdir -p ${quote(known || '.')} && cp -R ${quote(rel)}/. ${quote(known || '.')}/`, x.line);
      }
    }
  };

  for (const i of [...used].sort((a, b) => a - b)) {
    const s = stages[i]!;
    const base = s.base !== undefined ? places.get(s.base) : undefined;
    const p: Place = { dirs: [...(base?.dirs ?? [])], files: new Map(base?.files), copies: new Map(base?.copies), cwd: base?.cwd ?? '/', vars: {}, env: { ...(base?.env ?? {}) }, unfilled: new Set(base?.unfilled) };
    places.set(i, p);
    for (const x of s.list) {
      const vars = { ...args, ...p.vars, ...p.env };
      if (x.op === 'WORKDIR') p.cwd = posix.resolve('/', p.cwd, expand(words(x.args)?.join(' ') ?? '.', vars) ?? '.');
      else if (x.op === 'ENV') for (const [n, v] of pairs(x.args)) {
        p.env[n] = expand(v, vars) ?? '';
        if (lacks(v, vars)) p.unfilled.add(n);
        else p.unfilled.delete(n);
      }
      else if (x.op === 'ARG') for (const [n, v] of pairs(x.args)) p.vars[n] = (x.args.includes('=') ? expand(v, vars) : undefined) || (args[n] ?? '');
      else if (x.op === 'COPY' || x.op === 'ADD') copy(p, x);
      else if (x.op === 'RUN') run(p, x);
      else if (x.op === 'VOLUME') for (const v of jsonWords(x.args) ?? words(x.args) ?? []) if (repoPath(p, v) === undefined && mayPlace(v)) makes.add(v);
      if (i !== last && !lineage(stages, last).includes(i)) continue;
      if (x.op === 'CMD') cmd = x;
      else if (x.op === 'ENTRYPOINT') [entry, cmd] = [x, undefined];
      else if (x.op === 'EXPOSE') exposed ??= Number(/\d{2,5}/.exec(expand(x.args, vars) ?? '')?.[0]) || undefined;
    }
  }
  // Its only install left out what is for development: the whole of it is a superset, so that is what runs.
  if (!install && wanted[0]) install = { dir: wanted[0].dir, run: '', line: wanted[0].line };

  const p = places.get(last)!;
  const started = startOf(entry, cmd, place.command, p, repo, tracked, /distroless\/nodejs|chainguard\/node|cgr\.dev\/[\w-]+\/node/.test(finalImage));
  if ('why' in started) return started;
  const env = { ...p.env, ...place.env };
  const plain = (n: string, v: string) => SETTING.test(n) && v.length <= 500 && !/^(?:PATH|HOME|NODE_OPTIONS|LD_\w+|YARN_VERSION|NODE_VERSION)$/.test(n);
  const lacking = [...p.unfilled].filter((n) => !Object.hasOwn(place.env ?? {}, n)).map((n): [string, Together] => [n, { text: p.env[n]!, whole: false }]);
  const together = Object.entries({ ...Object.fromEntries(lacking), ...place.together }).filter(([n, v]) => plain(n, v.text));
  const without = new Set(together.map(([n]) => n));
  const port = [place.port, Number(env.PORT), exposed].find((n): n is number => n !== undefined && Number.isInteger(n) && n > 0 && n < 65536);
  const links = p.dirs.filter((d) => mayPlace(d.at) && !p.dirs.some((o) => o !== d && inside(d.at, o.at))).map((d) => ({ at: d.at, to: d.to }));
  return {
    file: place.file,
    line: started.line,
    ...(place.namedBy ? { namedBy: place.namedBy } : {}),
    ...(node ? { node } : {}),
    ...(images.some((i) => BUN_IMAGE.test(i)) ? { bun: true as const } : {}),
    ...(install ? { install } : {}),
    globals: globals.slice(0, 10),
    steps,
    env: Object.fromEntries(Object.entries(env).filter(([n, v]) => plain(n, v) && !without.has(n))),
    ...(together.length ? { together: Object.fromEntries(together) } : {}),
    start: started.start,
    startDir: started.dir,
    ...(port !== undefined ? { port } : {}),
    links: links.slice(0, 10),
    folders: [...makes].filter((f) => !links.some((l) => inside(f, l.at) || inside(l.at, f))).slice(0, 10),
    copied: taken,
    skipped,
    starts: `${started.start}\n${started.script ?? ''}`,
    builds: steps.map((s) => `${s.dir}/ ${s.run}`).join('\n'),
    migrates: /migrat/i.test(`${started.start}\n${started.script ?? ''}`),
  };
}

function lineage(stages: Stage[], i: number): number[] {
  const base = stages[i]!.base;
  return base === undefined ? [i] : [i, ...lineage(stages, base)];
}

function jsonWords(text: string): string[] | undefined {
  try {
    const a = JSON.parse(text) as unknown;
    return Array.isArray(a) && a.every((x) => typeof x === 'string') ? (a as string[]) : undefined;
  } catch {
    return undefined;
  }
}

// What an image wraps its command in to pass signals on or change user: the VM's own unit does both.
function unwrapped(w: string[]): string[] {
  for (;;) {
    const name = posix.basename(w[0] ?? '');
    if (/^(?:dumb-init|tini|tini-static|catatonit)$/.test(name)) {
      const i = w.indexOf('--');
      w = i >= 0 ? w.slice(i + 1) : w.slice(1).filter((a, j, all) => !(a.startsWith('-') && all.slice(0, j).every((b) => b.startsWith('-'))));
    } else if (/^(?:gosu|su-exec)$/.test(name) && w.length > 2) w = w.slice(2);
    else if (w[0] === 'docker-entrypoint.sh' && w.length > 1) w = w.slice(1);
    else if (/^\/(?:usr\/(?:local\/)?)?bin\/(?:node|npm|npx|yarn|pnpm|bun|sh|bash|env)$/.test(w[0] ?? '')) w = [name, ...w.slice(1)];
    else return w;
  }
}

function startOf(entry: Instruction | undefined, cmd: Instruction | undefined, command: string | undefined, p: Place, repo: DockerRepo, tracked: Set<string>, bareNode: boolean): { start: string; dir: string; line: number; script?: string } | { why: string } {
  const read = (x: Instruction | undefined): string[] | string | undefined => (x === undefined ? undefined : x.args.startsWith('[') ? (jsonWords(x.args) ?? x.args) : x.args);
  const e = read(entry);
  const c = command !== undefined ? (command.startsWith('[') ? (jsonWords(command) ?? command) : command) : read(cmd);
  const line = (entry ?? cmd)?.line ?? 1;
  if (e === undefined && c === undefined) return { why: 'it has no command that starts anything' };
  const dir = repoPath(p, p.cwd) ?? '';
  const asWords = (x: string[] | string): string[] => (typeof x === 'string' ? ['sh', '-c', x] : x);
  let w = typeof e === 'string' ? asWords(e) : [...(e ?? []), ...(c === undefined ? [] : asWords(c))];
  if (bareNode && !/node$/.test(w[0] ?? '')) w = ['node', ...w];
  w = unwrapped(w);
  let script: string | undefined;
  // A script of the repository by its place in the image, given by its place in the copy.
  const there = (a: string): string | undefined => {
    if (!/^[\w./-]+$/.test(a) || !/[/.]/.test(a)) return undefined;
    const abs = posix.resolve('/', p.cwd, a);
    return [p.files.get(abs), repoPath(p, abs), p.files.get(posix.join('/usr/local/bin', a)), p.files.get(posix.join('/usr/bin', a))].find((rel) => rel !== undefined && tracked.has(rel));
  };
  const local = (rel: string) => posix.relative(`/${dir}`, `/${rel}`) || '.';
  const shell = /^(?:ba|da|a)?sh$/.test(w[0] ?? '');
  let start: string;
  if (shell && w[1] === '-c' && w[2] !== undefined) {
    start = w[2].replace(/(^|[\s;&|])(\/[\w./-]+)(?=$|[\s;&|])/g, (all, before: string, path: string) => {
      const rel = there(path);
      if (rel === undefined) return all;
      if (/\.sh$/.test(rel)) script = repo.read(rel);
      return `${before}${local(rel)}`;
    });
  } else {
    const at = shell ? 1 : 0;
    const rel = w[at] === undefined ? undefined : there(w[at]!);
    const body = rel === undefined ? undefined : repo.read(rel);
    const bang = /^#!\s*\S*?(\w+)(?:\s+(\w+))?\s*(?:\r?\n|$)/.exec(body ?? '');
    const by = bang ? (bang[1] === 'env' ? bang[2] : bang[1]) : undefined;
    if (rel !== undefined && (shell || by !== undefined || rel.endsWith('.sh'))) {
      script = body;
      w = [shell ? w[0]! : by === 'node' || by === 'bun' ? by : by === 'bash' ? 'bash' : 'sh', local(rel), ...w.slice(at + 1)];
    }
    const copy = rel === undefined && w[at]?.startsWith('/') ? p.copies.get(posix.normalize(w[at]!)) : undefined;
    if (copy !== undefined) script = repo.read(copy);
    start = w.map((a, i) => (i > 0 && a.startsWith('/') && there(a) !== undefined ? local(there(a)!) : a)).map(quote).join(' ');
  }
  start = start.replace(/[ \t]+/g, ' ').trim();
  if (!COMMAND.test(start)) return { why: 'the command that starts it is not one printable line of at most 300 characters' };
  if (/^(?:sleep\s+\S+|tail\s+-[fF]\s+\S+)$/.test(start)) return { why: 'its command only keeps the container open to work in' };
  return { start, dir, line, ...(script !== undefined ? { script } : {}) };
}

// One service of a compose file, as far as starting it needs: read by its indentation, never as YAML in full.
export type ComposeService = { name: string; build?: { context: string; dockerfile?: string; target?: string }; image?: string; env: Record<string, string>; together?: Record<string, Together>; command?: string; ports: number[] };
// said: what the project's sample of the .env beside the file gives the settings its values are put together from.
export function composeServices(text: string | undefined, said: Record<string, string> = {}): ComposeService[] {
  const out: ComposeService[] = [];
  if (text === undefined || text.length > MAX_TEXT) return out;
  const bare = (v: string) => {
    const t = v.trim();
    const q = /^(['"])(.*)\1/.exec(t);
    return (q ? q[2]! : t.replace(/\s+#.*$/, '')).trim();
  };
  const lines = text.split(/\r?\n/).slice(0, MAX_LINES).filter((l) => !/^\s*(?:#|$)/.test(l)).map((l) => ({ n: /^ */.exec(l)![0].length, t: l.trim() }));
  const from = lines.findIndex((l) => l.n === 0 && /^services\s*:/.test(l.t));
  if (from < 0) return out;
  let step: number | undefined;
  let service: ComposeService | undefined;
  let keyAt = 0;
  let key = '';
  for (const { n, t } of lines.slice(from + 1)) {
    if (n === 0) break;
    step ??= n;
    const m = /^([\w.-]+|"[^"]+"|'[^']+')\s*:\s*(.*)$/.exec(t);
    if (n === step) {
      service = m ? { name: bare(m[1]!), env: {}, ports: [] } : undefined;
      if (service && out.length < 50) out.push(service);
      keyAt = 0;
      continue;
    }
    if (!service) continue;
    keyAt ||= n;
    if (n === keyAt && !t.startsWith('- ')) {
      key = m?.[1] ?? '';
      const v = m ? bare(m[2]!) : '';
      if (key === 'image' && v) service.image = v;
      else if (key === 'build') service.build = { context: v || '.' };
      else if (key === 'command' && m?.[2] && !/^[|>]/.test(m[2])) service.command = m[2].trim().startsWith('[') ? m[2].trim().replace(/'/g, '"') : v;
      continue;
    }
    const item = bare(t.replace(/^-\s+/, ''));
    if (key === 'build' && m && service.build) {
      if (m[1] === 'context') service.build.context = bare(m[2]!) || '.';
      else if (m[1] === 'dockerfile') service.build.dockerfile = bare(m[2]!);
      else if (m[1] === 'target') service.build.target = bare(m[2]!);
    } else if (key === 'environment') {
      const pair = t.startsWith('- ') ? /^([A-Za-z_]\w*)=(.*)$/.exec(item)?.slice(1, 3) : m ? [m[1]!, bare(m[2]!)] : undefined;
      if (!pair || !SETTING.test(pair[0]!)) continue;
      const [name, given] = pair as [string, string];
      // One that is another setting alone stays without a value: what a sample gives a secret, or a mode, is for the app's own rules.
      const value = expand(given, /^\$(?:\w+|\{[^{}]*\})$/.test(given) ? {} : said);
      if (value !== undefined && (lacks(given, said) || value !== expand(given, {}))) (service.together ??= {})[name] = { text: value, whole: !lacks(given, said) };
      else if (value) service.env[name] = value;
    } else if (key === 'ports' && t.startsWith('- ')) {
      const port = Number(/(\d{2,5})(?:\/tcp)?$/.exec(expand(item, {}) ?? '')?.[1]);
      if (port) service.ports.push(port);
    }
  }
  return out;
}

const DOCKERFILE = /(?:^|\/)(?:[\w-]+\.)?(?:Dockerfile|Containerfile)(?:[._-][\w.-]+)?$/i;
const COMPOSE = /(?:^|\/)(?:docker-)?compose(?:[._-][\w.-]+)?\.ya?ml$/;
const NOT_THE_APP = /(?:^|\/)(?:\.devcontainer|node_modules|examples?|fixtures|templates?|tests?|e2e|docs|vendor)\/|\.(?:vim|md|dockerignore)$/i;
const FOR_WORK = /(?:^|[/._-])(?:dev|development|test|tests|e2e|ci|debug|local)(?=[/._-]|$)/i;

const ENV_SAMPLES = ['.env.example', '.env.sample', '.env.template', '.env.dist'];
const sampleSays = (text: string | undefined): Record<string, string> =>
  Object.fromEntries((text ?? '').split(/\r?\n/).slice(0, 1000).flatMap((l) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_]\w{0,127})\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s#]*))/.exec(l);
    const v = m?.[2] ?? m?.[3] ?? m?.[4];
    // A secret's sample stays out, so that no value is put together with one.
    return v && !/[<>$]/.test(v) && !SECRET.test(m![1]!) ? [[m![1]!, v]] : [];
  }));

// The Dockerfiles of a repository, the likeliest for its server first: one its compose file, CI or README builds, then
// one beside the app, then the rest. One for development or tests comes last.
export function dockerPlaces(repo: DockerRepo, appDir: string): DockerPlace[] {
  const tracked = new Set(repo.files);
  const all = repo.files.filter((f) => DOCKERFILE.test(f) && !NOT_THE_APP.test(f)).slice(0, 40);
  if (!all.length) return [];
  const out: DockerPlace[] = [];
  const add = (x: DockerPlace) => {
    if (all.includes(x.file) && !out.some((o) => o.file === x.file && o.target === x.target)) out.push(x);
  };
  const composes = repo.files.filter((f) => COMPOSE.test(f) && !NOT_THE_APP.test(f)).sort((a, b) => Number(FOR_WORK.test(a)) - Number(FOR_WORK.test(b)) || a.split('/').length - b.split('/').length).slice(0, 10);
  for (const f of composes) {
    const sample = ENV_SAMPLES.map((e) => posix.join(posix.dirname(f), e)).find((e) => tracked.has(e));
    const services = composeServices(repo.read(f), sample ? sampleSays(repo.read(sample)) : {});
    // One for development mounts the source over the image and starts it another way.
    const work = FOR_WORK.test(posix.basename(f));
    const names = new Set(services.map((s) => s.name));
    for (const s of services) {
      if (!s.build) continue;
      const env = Object.fromEntries(Object.entries(s.env).map(([n, v]) => [n, names.has(v) ? '127.0.0.1' : v]));
      const context = clean(posix.join(posix.dirname(f), expand(s.build.context, {}) ?? '.'));
      if (context.startsWith('..')) continue;
      add({ file: clean(posix.join(context, s.build.dockerfile ?? 'Dockerfile')), context, namedBy: f, ...(work ? {} : { env, ...(s.together ? { together: s.together } : {}) }), ...(s.build.target && !work ? { target: s.build.target } : {}), ...(s.command && !work ? { command: s.command } : {}), ...(s.ports[0] ? { port: s.ports[0] } : {}) });
    }
  }
  // Without a compose file that says, the folder it is built from is the one that holds what it copies.
  const contextOf = (f: string) => {
    const own = posix.dirname(f) === '.' ? '' : posix.dirname(f);
    const list = instructions(repo.read(f) ?? '');
    const sources = [
      ...list.filter((x) => x.op === 'COPY' && !x.args.includes('--from=')).flatMap((x) => (words(x.args.replace(/^(?:--\S+\s+)+/, '')) ?? []).slice(0, -1)),
      ...list.filter((x) => /^(?:RUN|CMD|ENTRYPOINT)$/.test(x.op)).flatMap((x) => x.args.split(/[\s"',[\]]+/).filter((w) => /^[\w.@-]+\/[\w./@-]+$/.test(w))),
    ].map((s) => clean(s)).filter((s) => s && !/[*?$[]/.test(s));
    const holds = (d: string) => sources.filter((s) => tracked.has(d ? `${d}/${s}` : s) || repo.files.some((x) => x.startsWith(`${d ? `${d}/` : ''}${s}/`))).length;
    return own && holds('') >= Math.max(1, holds(own)) ? '' : own;
  };
  const says = repo.files.filter((f) => /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|README\.md|package\.json|Makefile)$/.test(f)).slice(0, 40);
  for (const f of says) {
    for (const m of (repo.read(f) ?? '').slice(0, MAX_TEXT).matchAll(/(?:\bdocker\s+(?:buildx\s+)?build\b[^\n]{0,300}?(?:-f|--file)[= ]+|^\s*file:\s*)['"]?([\w./-]{1,120})/gm)) add({ file: clean(m[1]!), context: contextOf(clean(m[1]!)), namedBy: f });
  }
  const near = (f: string) => (appDir && inside(f, appDir) ? 0 : posix.dirname(f) === '.' ? 1 : 2);
  for (const f of [...all].sort((a, b) => near(a) - near(b) || a.length - b.length)) add({ file: f, context: contextOf(f) });
  return out.map((x, i) => [x, i] as const).sort(([a, i], [b, j]) => Number(FOR_WORK.test(a.file)) - Number(FOR_WORK.test(b.file)) || i - j).map(([x]) => x);
}

// How surely a Dockerfile starts this app and not another of the repository: what its command names says most, then the
// folder it starts in, then the folder it stands in, and what it only builds says least. 0 is not at all.
// made: the folder it starts in is not in the repository, so its build makes it.
export function fits(f: Followed, appDir: string, name: string, made = false): number {
  const names = (text: string) => text.split(/[\s'"=]+/).some((w) => inside(clean(w.replace(/^\/[\w-]+\//, '')), appDir) || inside(clean(w), appDir) || (name.length > 2 && w === name));
  if (appDir === '') return f.startDir === '' ? 3 : made ? 1 : 0;
  return names(f.starts) ? 5 : inside(f.startDir, appDir) ? 4 : inside(f.file, appDir) ? 2 : names(f.builds) ? 1 : 0;
}
