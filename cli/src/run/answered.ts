import { posix } from 'node:path';
import { NOT_PLAIN, PLAIN_FOLDER } from './apps.js';
import type { CommitFiles } from './commit-files.js';
import { appName, GUEST_ROOT, type Seen, type SeenProc } from './started-app.js';
import type { VmStart } from './vm.js';

// What answered in a VM. Something that answers is not yet the project's server: a page's dev server, a package's own
// preview or a service that stands in for a real one in a test answers just as well. Told from the process that held
// the port, where the VM recorded it, and the commit's files; unknown whenever those do not say.
export type AnswerKind = 'server' | 'page' | 'example' | 'package' | 'unknown';
// what: the program, in Trimates' own words. The status and address are the VM's; what the answer said is never kept.
export type Answered = { dir: string; kind: AnswerKind; what: string; port?: number; status?: number; path?: string; address?: string };

type Files = Pick<CommitFiles, 'files' | 'read'>;
type Pkg = { deps: Set<string>; peers: Set<string> };
const at = (dir: string, f: string) => (dir ? `${dir}/${f}` : f);
const NO_PKG: Pkg = { deps: new Set(), peers: new Set() };
function pkgOf(files: Files, dir: string): Pkg {
  try {
    const j = JSON.parse(files.read(at(dir, 'package.json')) ?? '{}') as Record<string, Record<string, unknown> | undefined>;
    const keys = (f: string) => Object.keys(j[f] && typeof j[f] === 'object' ? j[f]! : {});
    return { deps: new Set([...keys('dependencies'), ...keys('devDependencies'), ...keys('peerDependencies')]), peers: new Set(keys('peerDependencies')) };
  } catch {
    return NO_PKG;
  }
}
// A setting that is commented out sets nothing.
const uncommented = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`\\])\/\/.*$/gm, '$1');
const configOf = (files: Files, dir: string, name: string) => uncommented(['ts', 'mts', 'js', 'mjs', 'cjs', 'cts'].map((x) => files.read(at(dir, `${name}.config.${x}`)) ?? '').join('\n'));
const holds = (files: Files, dir: string, re: RegExp) => files.files.some((f) => (!dir || f.startsWith(`${dir}/`)) && re.test(dir ? f.slice(dir.length + 1) : f));

const NAMED: Record<string, string> = { nuxi: 'nuxt', ng: '@angular/cli', 'vue-cli-service': '@vue/cli-service', 'webpack-dev-server': 'webpack', 'next-server': 'next', workerd: 'wrangler', miniflare: 'wrangler', 'remix-serve': 'remix', '@remix-run/dev': 'remix', '@remix-run/serve': 'remix', '@react-router/dev': 'react-router', '@react-router/serve': 'react-router', 'react-router-serve': 'react-router', '@nestjs/cli': 'nest', '@expo/cli': 'expo', '@docusaurus/core': 'docusaurus', '@11ty/eleventy': 'eleventy', '@rsbuild/core': 'rsbuild', '@rspack/cli': 'rspack', '@stoplight/prism-cli': 'prism' };
// Tools that serve a page's files, and nothing of the project's own that answers a request.
const PAGES = new Set(['vite', 'react-scripts', 'webpack', '@angular/cli', '@vue/cli-service', 'storybook', 'expo', 'react-native', 'metro', 'parcel', 'serve', 'http-server', 'live-server', 'gatsby', 'docusaurus', 'vitepress', 'vuepress', 'eleventy', 'rsbuild', 'rspack']);
const MOCKS = new Set(['json-server', 'prism', 'mockoon-cli']);
// Tools that run the project's own code as a server.
const SERVES = new Set(['remix', 'react-router', 'vinxi', 'nest', 'strapi', '@strapi/strapi', 'medusa', 'probot', 'functions-framework', 'fastify', 'moleculer-runner']);
const FRAMEWORKS = new Set(['next', 'nuxt', 'astro', 'wrangler']);
const SHOWN: Record<string, string> = { '@angular/cli': "Angular's", '@vue/cli-service': "Vue CLI's", expo: "Expo's", nuxt: "Nuxt's", next: "Next.js's", astro: "Astro's" };
const known = (t: string | undefined): t is string => t !== undefined && (PAGES.has(t) || MOCKS.has(t) || SERVES.has(t) || FRAMEWORKS.has(t));

const toolOf = (word: string, program: boolean): string | undefined => {
  const inside = [...word.matchAll(/node_modules\/(?:\.bin\/)?((?:@[\w.-]+\/)?[\w-][\w.-]*)/g)].at(-1)?.[1];
  const name = inside ?? (program ? posix.basename(word) : undefined);
  const t = name && (Object.hasOwn(NAMED, name) ? NAMED[name] : name);
  return known(t) ? t : undefined;
};

const RUNTIME = /^(?:node|nodejs|bun|deno|tsx|ts-node|ts-node-dev|nodemon|babel-node)$/;
const RUNNER = /^(?:npx|bunx|exec|run|dlx|x|corepack|npm|pnpm|yarn|cross-env|dotenv|--|env)$/;
const WITH_VALUE = /^(?:-r|--require|--import|--loader|--experimental-loader|-C|--conditions|--env-file|--env-file-if-exists|--title|-P|--project|--tsconfig)$/;
const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
export type Ran = { tool: string } | { file: string };
// What one process runs: a tool known by name, or a file of the project's own.
export function ranBy(argv: string[]): Ran | undefined {
  if (/^next-server\b/.test(argv[0] ?? '')) return { tool: 'next' };
  let words = argv;
  if (/(?:^|\/)(?:sh|bash|dash|ash)$/.test(argv[0] ?? '')) {
    const said = argv.find((_, i) => /^-[a-z]*c$/.test(argv[i - 1] ?? ''));
    if (!said) return undefined;
    // The last command is the one still running.
    words = said.split(/&&|\|\||[;|&\n]/).map((s) => s.trim()).filter(Boolean).at(-1)?.split(/\s+/).map((w) => w.replace(/^['"]|['"]$/g, '')) ?? [];
  }
  let i = 0;
  while (i < words.length && (/^\w+=/.test(words[i]!) || RUNNER.test(words[i]!))) i++;
  let running = false;
  for (let first = true; i < words.length; i++) {
    const w = words[i]!;
    if (w.startsWith('-')) {
      if (WITH_VALUE.test(w)) i++;
      continue;
    }
    const tool = toolOf(w, first);
    if (tool) return { tool };
    if (RUNTIME.test(posix.basename(w)) && (first || w.includes('node_modules/'))) running = true;
    else if (running && !w.includes('node_modules/') && !/^(?:watch|run|start)$/.test(w)) return SOURCE.test(w) || w.includes('/') ? { file: w } : undefined;
    else if (!running) return undefined;
    first = false;
  }
  return undefined;
}

// The process on the port, or the nearest of its parents, that says what it runs, and the folder it runs it in.
function holder(seen: Seen): { ran: Ran; cwd: string } | undefined {
  const procs = new Map(seen.procs.map((p) => [p.pid, p]));
  for (const pid of seen.sockets.filter((s) => s.port === seen.port).flatMap((s) => s.pids)) {
    const past = new Set<SeenProc>();
    for (let p = procs.get(pid); p && !past.has(p); p = procs.get(p.ppid)) {
      past.add(p);
      const ran = ranBy(p.argv);
      if (ran) return { ran, cwd: p.cwd };
    }
  }
  return undefined;
}

// Folders whose name says that what is in them stands in for something, or shows how it is used.
const STANDS_IN = /^(?:tests?|testing|__tests__|__mocks__|e2e|examples?|samples?|demos?|fixtures?|mocks?|playgrounds?|[\w.-]+-(?:examples?|samples?|mocks?|playground))$/i;
export const standsIn = (dir: string, rel: string) => posix.relative(rel, dir).split('/').find((s) => STANDS_IN.test(s));

function viteKind(files: Files, dir: string, pkg: Pkg): AnswerKind {
  const has = (...names: string[]) => names.some((n) => pkg.deps.has(n));
  const config = configOf(files, dir, 'vite');
  if (has('@sveltejs/kit')) return /adapter-static/.test(configOf(files, dir, 'svelte')) ? (holds(files, dir, /(?:^|\/)\+(?:page\.|layout\.)?server\.[jt]s$/) ? 'unknown' : 'page') : 'server';
  if (has('@react-router/dev', '@remix-run/dev')) return /\bssr\s*:\s*false\b/.test(configOf(files, dir, 'react-router') + config) ? 'page' : 'server';
  if (has('@tanstack/react-start', '@tanstack/solid-start', '@tanstack/start', '@solidjs/start', 'solid-start', '@builder.io/qwik-city', '@qwik.dev/router', 'vike', 'vite-plugin-ssr')) return 'server';
  if (/@cloudflare\/vite-plugin|@hono\/vite-dev-server/.test(config)) return 'server';
  return /\bconfigureServer\b/.test(config) ? 'unknown' : 'page';
}

function toolKind(files: Files, dir: string, tool: string, pkg: Pkg): AnswerKind {
  if (MOCKS.has(tool)) return 'example';
  // What it builds on is left to whoever installs it, so it is a package, and this is a preview of it.
  if (pkg.peers.has(tool === '@angular/cli' ? '@angular/core' : tool)) return 'package';
  if (tool === 'vite') return viteKind(files, dir, pkg);
  if (tool === 'next') return /\boutput\s*:\s*['"`]export['"`]/.test(configOf(files, dir, 'next')) ? 'page' : 'server';
  if (tool === 'nuxt') return /\bssr\s*:\s*false\b/.test(configOf(files, dir, 'nuxt')) && !holds(files, dir, /^(?:src\/)?server\/.+\.[cm]?[jt]s$/) ? 'page' : 'server';
  if (tool === 'astro') {
    const config = configOf(files, dir, 'astro');
    return /\boutput\s*:\s*['"`](?:server|hybrid)['"`]|\badapter\s*:/.test(config) ? 'server' : 'page';
  }
  if (tool === 'wrangler') {
    const config = ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml'].map((f) => files.read(at(dir, f)) ?? '').join('\n');
    return /^\s*(?:"main"\s*:|main\s*=)/m.test(config) ? 'server' : /"assets"\s*:|^\s*\[?assets\b/m.test(config) ? 'page' : 'unknown';
  }
  if (tool === '@angular/cli') return pkg.deps.has('@angular/ssr') ? 'unknown' : 'page';
  if (tool === 'expo') return holds(files, dir, /\+api\.[jt]sx?$/) ? 'unknown' : 'page';
  return PAGES.has(tool) ? 'page' : 'server';
}

// A file of the project's own that does nothing but open a page tool's server is not known to be more than that.
const OPENS_TOOL = /(?:from|require\()\s*['"](?:vite|webpack-dev-server|@rsbuild\/core|parcel)['"]/;
const LISTENS = /(?:from|require\()\s*['"](?:node:)?(?:https?|http2|express|fastify|koa|hono|@hono\/[\w-]+|polka|h3|connect|@hapi\/hapi|restify)['"]/;

// from: the start command and the script it names, for a VM that recorded no process. page: what findApps read of it.
export function answeredBy(files: Files, rel: string, app: { dir: string; from: string; page?: boolean }, seen: Seen | undefined, start: VmStart | undefined): Answered {
  const held = seen && holder(seen);
  const ran = held?.ran ?? (seen ? undefined : ranBy(['sh', '-c', app.from]));
  const under = held && (held.cwd === GUEST_ROOT || held.cwd.startsWith(`${GUEST_ROOT}/`)) ? held.cwd.slice(GUEST_ROOT.length + 1) : undefined;
  // The nearest package above where it runs; a tool run from the top for an app says nothing of the app.
  let dir = under || app.dir;
  while (dir && !files.files.includes(at(dir, 'package.json'))) dir = posix.dirname(dir) === '.' ? '' : posix.dirname(dir);
  if (!dir) dir = app.dir;
  const pkg = pkgOf(files, dir);
  const tool = ran && 'tool' in ran ? ran.tool : undefined;
  const kind = ((): AnswerKind => {
    const own = ran && 'file' in ran ? ran.file : undefined;
    const read = tool ? toolKind(files, dir, tool, pkg) : undefined;
    if (standsIn(dir, rel) || read === 'example') return 'example';
    // Its start command runs a server beside this page, and that server did not come up.
    if (start?.alone) return 'page';
    if (read) return read;
    if (!own) return app.page ? 'page' : 'unknown';
    const text = own.startsWith(`${GUEST_ROOT}/`) ? files.read(own.slice(GUEST_ROOT.length + 1)) : files.read(posix.normalize(at(under ?? dir, own)));
    return text && OPENS_TOOL.test(text) && !LISTENS.test(text) ? 'unknown' : 'server';
  })();
  const whose = tool ? (SHOWN[tool] ?? `${tool}'s`) : 'a';
  const what = { server: tool && FRAMEWORKS.has(tool) ? `${whose} server` : 'its own server', page: `${whose} page server`, example: 'a test or example service', package: `${whose} preview of a package`, unknown: tool ? `${whose} server` : 'a program' }[kind];
  return { dir, kind, what, ...(start?.port ? { port: start.port } : {}), ...(start?.status ? { status: start.status } : {}), ...(start?.path ? { path: start.path } : {}), ...(start?.address ? { address: start.address } : {}) };
}

const inFolder = (dir: string) => (dir && !PLAIN_FOLDER.test(dir) ? NOT_PLAIN : appName(dir));
export const answerSaid = (a: Answered) => `${a.what} in ${inFolder(a.dir)}${a.port ? ` (port ${a.port}${a.status ? `, status ${a.status}` : ''})` : ''}`;
export const isServer = (a: Answered | undefined) => a?.kind === 'server';

// Where the project speaks of a server that Trimates has no start command for.
export function spokenOf(files: Files, rel: string): string[] {
  const inside = (f: string) => !rel || f.startsWith(`${rel}/`);
  const out: string[] = [];
  for (const f of files.files.filter((x) => inside(x) && /(?:^|\/)(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml$/.test(x) && !standsIn(posix.dirname(x), rel) && PLAIN_FOLDER.test(x)).slice(0, 5)) {
    let within = false;
    let indent: string | undefined;
    let name: { name: string; line: number } | undefined;
    const named: { name: string; line: number }[] = [];
    (files.read(f) ?? '').split('\n').slice(0, 2000).forEach((l, i) => {
      if (/^\S/.test(l) && !l.startsWith('#')) within = /^services:\s*(?:#.*)?$/.test(l);
      const key = within ? /^(\s+)([\w.-]{1,60}):\s*(?:#.*|&[\w-]+)?$/.exec(l) : null;
      // The first name under services sets how deep a service's name stands; what is deeper is a service's own.
      if (key && (indent ??= key[1]) === key[1]) name = { name: key[2]!, line: i + 1 };
      else if (name && within && /^\s+(?:build:|command:.*\b(?:node|bun|npm|pnpm|yarn|tsx)\b)/.test(l) && !/migrat|seed|mock|test/i.test(name.name) && !named.includes(name)) named.push(name);
    });
    if (named.length) out.push(`${f}:${named[0]!.line} names ${named.length === 1 ? 'the service' : 'the services'} ${named.slice(0, 3).map((n) => n.name).join(', ')}${named.length > 3 ? ` and ${named.length - 3} more` : ''}`);
  }
  const functions = [
    // Vercel leaves out what begins with an underscore or a dot.
    [/^api\/(?!(?:.*\/)?[_.]).+\.(?:[cm]?[jt]s)$/, 'Vercel functions', ['vercel.json']],
    [/^netlify\/functions\/.+\.(?:[cm]?[jt]s)$/, 'Netlify functions', undefined],
    [/^supabase\/functions\/(?!_).+\.[jt]s$/, 'Supabase functions', undefined],
  ] as const;
  for (const [re, what, needs] of functions) {
    const f = files.files.find((x) => inside(x) && re.test(rel ? x.slice(rel.length + 1) : x) && !/\.(?:test|spec|d)\.\w+$/.test(x));
    if (f && PLAIN_FOLDER.test(f) && (!needs || needs.some((n) => files.files.includes(at(rel, n))))) out.push(`${f} is one of its ${what}, which only that host's own tools run`);
  }
  return out.slice(0, 3);
}

// What a run says of what answered. servers: the apps with a server of their own that did not answer, each with why;
// idle: it was never tried.
export function answersSaid(answers: Answered[], servers: { dir: string; why?: string; idle?: true }[], spoken: string[]): string[] {
  if (!answers.length) return [];
  const others = answers.filter((a) => a.kind !== 'server');
  if (answers.some(isServer)) return others.map((a) => (a.kind === 'unknown' ? `What answered in ${inFolder(a.dir)} was ${a.what}${a.port ? ` on port ${a.port}` : ''}, which is not known to be the project's server.` : `What answered in ${inFolder(a.dir)} was ${a.what}, not a server of the project's own.`));
  const what = `What answered was ${others.slice(0, 4).map(answerSaid).join('; ')}${others.length > 4 ? `; and ${others.length - 4} more` : ''}`;
  if (others.some((a) => a.kind === 'unknown')) return [`${what}. It is not known whether that is the project's own server.`];
  if (servers.length) return [`The project's own server did not start: ${what[0]!.toLowerCase()}${what.slice(1)}. ${servers.slice(0, 3).map((s) => `The one in ${inFolder(s.dir)} ${s.idle ? 'was not started' : 'did not answer'}${s.why ? `: ${s.why.replace(/\.$/, '')}` : ''}`).join('. ')}.`];
  return [`${what}. No server of the project's own was found to start${spoken.length ? `; ${spoken.join('; ')}` : ''}.`];
}
