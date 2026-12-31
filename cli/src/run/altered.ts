import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { asData } from '../tools/paths.js';
import { answeredBy, type Ran, ranBy } from './answered.js';
import { aboveOf, programOf, walk } from './js-tree.js';
import { type Held, sourcesOf } from './full-strength.js';
import { afterChange, servedByItself } from './model-changes.js';
import type { AppRecipe } from './recipe.js';
import type { ModelFiles } from './recipe-model.js';
import { MAX_CHARS } from './shipped-settings.js';
import { GUEST_ROOT, type Seen, type SeenProc } from './started-app.js';
import type { VmResult } from './vm.js';
import { setsForOthers } from './wide-code.js';

// A copy a model helped to start is the app only as far as nothing of the app was changed. What was changed is read
// from the copy after it ran (vmrun/guest/compare.mjs), not from what the model said it did; from that, whether what
// answered is the project's own server, and on which routes a proof there still speaks for the app.

const HOWS = ['changed', 'gone', 'link', 'mode', 'touched'] as const;
// touched: changed and put back, or only its time.
// itself: changed by no command but the project's own.
export type Change = { path: string; how: (typeof HOWS)[number]; itself?: true };
// made: files that are not the commit's and that the recipe or a command not the project's wrote; packages: those
// such a command wrote into. sums: the SHA-256 at the end of each file the recipe names, for those no command changed
// too. What the project's own install and build made is in neither.
export type Compared = { changed: Change[]; more: number; made: string[]; madeMore: number; packages: string[]; packagesMore?: true; sums?: Record<string, string> };
export type Running = { pid: number; ppid: number; argv: string[] };

const isCount = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
const isPath = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 4096;
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export function readCompared(x: unknown): Compared | undefined {
  if (!isObject(x) || x.format !== 'trimates-compared/1' || !isCount(x.more) || !isCount(x.madeMore)) return undefined;
  const { changed, made, packages } = x;
  if (!Array.isArray(changed) || changed.length > 500 || !Array.isArray(made) || made.length > 5000 || !made.every(isPath) || !Array.isArray(packages) || packages.length > 1000 || !packages.every(isPath)) return undefined;
  const sums = isObject(x.sums) ? (Object.fromEntries(Object.entries(x.sums).filter(([, h]) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h)).slice(0, 5)) as Record<string, string>) : {};
  const all: Change[] = [];
  for (const c of changed as unknown[]) {
    if (!isObject(c) || !isPath(c.path) || !HOWS.includes(c.how as Change['how'])) return undefined;
    all.push({ path: c.path, how: c.how as Change['how'], ...(c.itself === true ? { itself: true as const } : {}) });
  }
  return { changed: all, more: x.more, made, madeMore: x.madeMore, packages, ...(x.packagesMore ? { packagesMore: true as const } : {}), sums };
}

export function readRunning(x: unknown): Running[] | undefined {
  if (!isObject(x) || !Array.isArray(x.procs) || x.procs.length > 64) return undefined;
  return x.procs.flatMap((p: unknown) => {
    if (!isObject(p) || !isCount(p.pid) || !isCount(p.ppid) || typeof p.argv !== 'string' || p.argv.length > 8192) return [];
    return [{ pid: p.pid, ppid: p.ppid, argv: Buffer.from(p.argv, 'base64').toString('utf8').split('\0').filter(Boolean).slice(0, 64) }];
  });
}

const RUNTIME = /\/(?:node|bun|deno)$/;
const SHELL = /\/(?:ba|da|a|z)?sh$/;
const INLINE = /^(?:-|-[a-z]*[ep]|-pe|--eval(?:=.*)?|--print(?:=.*)?)$/;
const SAYS_TITLE = /^next-server\b/;
const inCopy = (path: string) => path === GUEST_ROOT || path.startsWith(`${GUEST_ROOT}/`);

// What the process on the port runs, from that process itself. Its parents are asked only where its own words say
// nothing, as a worker's or a program's that names itself: the last command of a shell need not be the one that
// answered, so a shell that ran several says nothing.
function ranOn(seen: Seen, start: string): { ran: Ran; cwd: string } | undefined {
  const procs = new Map(seen.procs.map((p) => [p.pid, p]));
  const pids = [...new Set(seen.sockets.filter((s) => s.port === seen.port).flatMap((s) => s.pids))];
  const one = (pid: number) => {
    const first = procs.get(pid);
    if (!first?.exe || !(RUNTIME.test(first.exe) || (inCopy(first.exe) && first.exe.includes('/node_modules/')))) return undefined;
    const past = new Set<SeenProc>();
    for (let p: SeenProc | undefined = first; p && !past.has(p); p = procs.get(p.ppid)) {
      past.add(p);
      if (p.argv.slice(1).some((a, i, all) => INLINE.test(a) && !all.slice(0, i).some((b) => !b.startsWith('-')))) return RUNTIME.test(p.exe ?? '') ? undefined : shellOne(p);
      if (SHELL.test(p.exe ?? '')) return shellOne(p);
      const ran = SAYS_TITLE.test(p.argv[0] ?? '') ? undefined : ranBy(p.argv);
      if (ran) return { ran, cwd: p.cwd };
    }
    // The shell gave its place to the one command it was given.
    const ran = single(start) ? ranBy(['sh', '-c', start]) : undefined;
    return ran && { ran, cwd: first.cwd };
  };
  const all = pids.map(one);
  return all.length && all.every((a) => a && JSON.stringify(a.ran) === JSON.stringify(all[0]!.ran)) ? all[0] : undefined;
}
const single = (said: string) => !/[;|\n]|(?<!&)&(?!&)/.test(said);
function shellOne(p: SeenProc): { ran: Ran; cwd: string } | undefined {
  const said = p.argv[p.argv.findIndex((a) => /^-[a-z]*c$/.test(a)) + 1];
  const ran = said !== undefined && single(said) ? ranBy(['sh', '-c', said]) : undefined;
  return ran && { ran, cwd: p.cwd };
}

const ENDINGS = ['', '.js', '.mjs', '.cjs', '.ts', '.mts', '.tsx', '/index.js', '/index.mjs', '/index.ts'];
// The package a tool known by another name comes in.
const PACKAGE: Record<string, string[]> = { nest: ['@nestjs/cli', '@nestjs/core'], remix: ['@remix-run/dev', '@remix-run/serve'], 'react-router': ['@react-router/dev', '@react-router/serve'], wrangler: ['wrangler', 'miniflare', 'workerd'] };

export type JudgeAsked = { files: ModelFiles; rel: string; app: { dir: string; page?: boolean; runs?: string }; recipe: AppRecipe; r: VmResult };
// Whether what answered counts as the app started. Only the program says so, and "not known" is no.
export function judgeStart({ files, rel, app, recipe, r }: JudgeAsked): { started: true } | { why: string } {
  const c = r.compared;
  if (!c) return { why: 'something answered, but Trimates could not compare the copy with the commit, so it does not count as the app' };
  if (!r.seen) return { why: 'something answered, but the VM did not say which process it was' };
  const said = ranOn(r.seen, recipe.start);
  if (!said) return { why: 'what answered is not a server of a file of the project' };
  const page = c.made.find(servedByItself);
  if (page) return { why: `a command wrote ${asData(page)}, which may be what answered in place of the app` };
  const { ran, cwd } = said;
  if ('file' in ran) {
    const path = posix.normalize(ran.file.startsWith('/') ? ran.file : posix.join(cwd, ran.file.replace(/^file:\/\//, '')));
    if (!inCopy(path)) return { why: 'what answered runs a file that is not in the project' };
    const at = path.slice(GUEST_ROOT.length + 1);
    if (at.split('/').includes('node_modules')) return { why: 'what answered is a package, not a file of the project' };
    const names = ENDINGS.map((e) => at + e);
    const wrote = names.find((n) => c.made.includes(n));
    if (wrote) return { why: `what answered runs ${asData(wrote)}, which the model wrote or a command of its own made` };
    const its = names.find((n) => files.files.includes(n));
    const change = c.changed.find((x) => x.path === its);
    if (change) return { why: `what answered runs ${asData(change.path)}, which the model changed` };
    // Neither the commit's nor written by the model: made by the project's own build, unless the list was cut.
    if (!its && (c.madeMore || c.more)) return { why: 'what answered runs a file Trimates cannot tell the origin of' };
  } else {
    const its = [ran.tool, '.bin', ...(PACKAGE[ran.tool] ?? [])];
    const wrote = c.packages.find((p) => its.includes(p));
    if (wrote || c.packagesMore) return { why: `a command changed ${wrote === '.bin' || !wrote ? 'the installed packages' : wrote}, so what answered may not be the project's` };
  }
  const answered = answeredBy(files, rel, { dir: app.dir, from: app.runs ?? recipe.start, page: app.page === true }, r.seen, r.start);
  if (answered.kind === 'server' || (answered.kind === 'page' && app.page && !recipe.beside)) return { started: true };
  return { why: `what answered was ${answered.what}, not a server of the project's own` };
}

// Every route: the reach of a change cannot be told, or is all of them.
type Reach = { all: string } | { files: Set<string>; routes: string[] };
const CODE = /\.[cm]?[jt]sx?$/i;
const PAGE = /^(.*?)(?:src\/)?(app|pages)\/(.*)$/;
const BY_ITSELF = /(?:^|\/)(?:middleware|proxy|instrumentation(?:-client)?|register|preload|mdx-components)\.\w+$|\.config\.\w+$|(?:^|\/)\.|(?:^|\/)node_modules\//i;
const stemOf = (path: string) => path.replace(/\.\w+$/, '');
const lastOf = (path: string) => {
  const stem = stemOf(path);
  const name = posix.basename(stem);
  return name === 'index' ? posix.basename(posix.dirname(stem)) : name;
};
// Where the file a route is written in is asked for; undefined for a file that is none.
function routeOf(path: string): { url: string } | 'shared' | undefined {
  const [, , kind, rest] = PAGE.exec(path) ?? [];
  if (!kind) return undefined;
  const parts = stemOf(rest!).split('/');
  const name = parts.pop()!;
  if (kind === 'app') {
    if (/^(?:layout|template|error|global-error|not-found|default|loading|forbidden|unauthorized)$/.test(name)) return 'shared';
    if (!/^(?:page|route)$/.test(name)) return undefined;
    if (parts.some((p) => p.startsWith('@') || p.startsWith('(.'))) return 'shared';
  } else if (/^_/.test(name) || /^(?:404|500)$/.test(name)) return 'shared';
  else if (name !== 'index') parts.push(name);
  return { url: `/${parts.filter((p) => !/^\(.*\)$/.test(p)).join('/')}` };
}

const importing = /^(?:Import|ExportNamed|ExportAll)Declaration$/;
// What a file imports, by the words it names it with; undefined when some of it is only known as it runs.
function importsOf(file: string, text: string): string[] | undefined {
  const program = programOf(file, text);
  if (!program) return undefined;
  const out: string[] = [];
  let told = true;
  const take = (n: { type?: string; value?: unknown; quasis?: { value: { cooked: string } }[] } | undefined) => {
    if (n?.type === 'StringLiteral') out.push(n.value as string);
    else if (n?.type === 'TemplateLiteral' && n.quasis?.length === 1) out.push(n.quasis[0]!.value.cooked);
    else told = false;
  };
  const whole = walk(program, (n, at) => {
    if (importing.test(n.type) && n.source) take(n.source);
    else if (n.type === 'ImportExpression') take(n.source);
    else if (n.type === 'CallExpression') {
      const { callee } = n;
      if (callee.type === 'Import' || (callee.type === 'Identifier' && callee.name === 'require')) take(n.arguments[0]);
      else if (/MemberExpression$/.test(callee.type) && ((callee.object.name === 'require' && callee.property.name !== 'resolve') || (callee.object.type === 'MetaProperty' && /^glob/.test(callee.property.name ?? '')))) told = false;
    } else if (n.type === 'Identifier' && n.name === 'require' && !aboveOf(at).some((a) => /CallExpression|MemberExpression|UnaryExpression/.test(a.type))) told = false;
  });
  return whole && told ? out : undefined;
}

// Whether this import may be of that file. An alias can lead anywhere, so a path by its end is enough.
function mayName(spec: string, from: string, target: string): boolean {
  const stem = stemOf(target);
  const folder = posix.basename(stem) === 'index' ? posix.dirname(stem) : undefined;
  const plain = (p: string) => p.replace(/\.[cm]?[jt]sx?$/, '');
  if (/^\.{1,2}(?:\/|$)/.test(spec)) {
    const to = posix.normalize(posix.join(posix.dirname(from), spec)).replace(/\/$/, '');
    return to === target || plain(to) === stem || plain(to) === folder;
  }
  const words = plain(spec).split('/').map((w) => w.replace(/^[#@~$]+/, '')).filter(Boolean);
  return [stem, folder].some((s) => s !== undefined && words.some((_, i) => i <= 2 && `/${s}`.endsWith(`/${words.slice(i).join('/')}`)));
}

// What a package manager and a framework write anew at every install and build, on the live app as here.
const REWRITTEN = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|next-env\.d\.ts|tsconfig\.json)$/;
const byModel = (c: Compared) => c.changed.filter((x) => !(x.itself && x.how === 'changed' && REWRITTEN.test(x.path)));

function reachOf(files: ModelFiles, app: string, recipe: AppRecipe, compared: Compared): Reach | undefined {
  const c = { ...compared, changed: byModel(compared) };
  const model = recipe.model!;
  if (model.skips) return { all: model.skips };
  const first = c.changed[0]?.path ?? c.made[0];
  if (c.packages.length) return { all: `a command of the model's changed ${c.packages.length === 1 ? 'an installed package' : 'the installed packages'}` };
  if (c.more || c.madeMore) return { all: 'more of its files were changed than Trimates reads' };
  if (first === undefined) return undefined;
  const all = (path: string, why: string): Reach => ({ all: `the model changed ${asData(path)}, ${why}` });
  const paths = [...c.changed.map((x) => x.path), ...c.made];
  for (const p of paths) if (!CODE.test(p) || BY_ITSELF.test(p)) return all(p, 'which the app may read by itself');
  // Its text is known only where it is the one the recipe gave it, and the copy held that at the end.
  const past = paths.find((p) => {
    const f = model.files.find((x) => x.path === p);
    const text = f && afterChange(files.read(p), f);
    return text === undefined || c.sums?.[p] !== createHash('sha256').update(text).digest('hex') || setsForOthers(p, text);
  });
  if (past) return all(past, 'and it may set something for the whole program');

  const read = (f: string) => files.read(f);
  const within = (f: string) => !app || f.startsWith(`${app}/`);
  const unknown = 'and Trimates cannot tell which routes reach it';
  let next = false;
  try {
    const j = JSON.parse(read(app ? `${app}/package.json` : 'package.json') ?? '{}') as { dependencies?: object; devDependencies?: object };
    next = Object.hasOwn({ ...j.devDependencies, ...j.dependencies }, 'next');
  } catch {}
  // Elsewhere one program answers every route, and which of its files a request passes through is not written down.
  if (!next) return all(first, unknown);
  if (paths.some((p) => !within(p))) return all(paths.find((p) => !within(p))!, unknown);
  const configs = files.files.filter((f) => /(?:^|\/)(?:[jt]sconfig[\w.-]*\.json|package\.json|next\.config\.\w+)$/.test(f)).map((f) => ({ f, text: read(f) ?? '' }));
  if (configs.some(({ f, text }) => /next\.config/.test(f) && /\brewrites\b|\balias\b/.test(text))) return all(first, unknown);

  const sources = sourcesOf(files).filter(within);
  if (sources.length > 3000) return all(first, unknown);
  files.load?.(sources);
  const texts = new Map(sources.map((f) => [f, read(f)]));
  const imports = new Map<string, string[]>();
  for (const [f, text] of texts) {
    if (text === undefined || text.length > MAX_CHARS) return all(first, unknown);
    if (!/\bimport\b|\brequire\b|\bfrom\b/.test(text)) continue;
    const its = importsOf(f, text);
    if (!its) return all(first, unknown);
    imports.set(f, its);
  }
  const others = files.files.filter((f) => within(f) && /\.(?:mdx|vue|svelte|astro)$/i.test(f));

  const reached = new Set(paths);
  const routes: string[] = [];
  const left = [...paths];
  while (left.length) {
    const target = left.pop()!;
    const seg = lastOf(target);
    // An alias that names one file by a word of its own.
    if (configs.some(({ text }) => new RegExp(`["'][^"'\\n*]*\\b${seg.replace(/[^\w-]/g, '.')}(?:\\.[cm]?[jt]sx?)?["']`).test(text) && !/next\.config/.test(text))) return all(first, unknown);
    if (others.some((f) => (read(f) ?? '').includes(seg))) return all(first, unknown);
    const route = routeOf(app ? target.slice(app.length + 1) : target);
    if (route === 'shared' || BY_ITSELF.test(target)) return all(first, 'and every page is made with what reaches it');
    let by = [...imports].filter(([f, specs]) => f !== target && specs.some((s) => mayName(s, f, target))).map(([f]) => f);
    if (route) {
      routes.push(route.url);
      const fixed = route.url.split('/[')[0]!;
      // Code that asks this route for its answer shows it too.
      if (fixed !== '/' && fixed !== '') by = [...by, ...[...texts].filter(([, t]) => t!.includes(fixed) || /\/api\/(?:\$\{|["'`]\s*\+)/.test(t!)).map(([f]) => f)];
    } else if (!by.length) return all(first, unknown);
    for (const f of by) if (!reached.has(f)) {
      reached.add(f);
      left.push(f);
    }
  }
  return { files: reached, routes };
}

const segments = (url: string) => url.split('?')[0]!.split('/').filter(Boolean).map((p) => (/^[:{[*]/.test(p) ? '*' : p.toLowerCase()));
// A base path or a language may stand before it, and a last [...rest] takes any number of parts.
function mayAsk(written: string, asked: string): boolean {
  const [w, a] = [segments(written), segments(asked.replace(/^\S+\s+/, ''))];
  const rest = w.findIndex((_, i) => /^\[{1,2}\.\.\./.test(written.split('/').filter(Boolean)[i]!));
  if (rest >= 0) return true;
  if (w.length > a.length) return false;
  if (!w.length) return a.length === 0;
  return w.every((p, i) => { const q = a[a.length - w.length + i]!; return p === '*' || q === '*' || p === q; });
}

// The one place proofs are held back, with what a model changed asked first. rel: the run's folder in the repository.
export function heldFor(files: ModelFiles, app: string, recipe: AppRecipe, compared: Compared | undefined, held: Held, rel = ''): Held {
  if (!recipe.model) return held;
  const reach: Reach | undefined = compared ? reachOf(files, app, recipe, compared) : { all: 'the copy could not be compared with the commit' };
  if (!reach) return held;
  const why = (routes: string[], file?: string) => {
    if ('all' in reach) return reach.all;
    const on = file === undefined || !routes.length || reach.files.has(posix.join(rel, file)) || routes.some((r) => reach.routes.some((w) => mayAsk(w, r)));
    return on ? `the model changed ${asData([...reach.files][0]!)}, which may be on the way of that request` : undefined;
  };
  const both: Held = (rule, routes, seen, file) => why(routes, file) ?? held(rule, routes, seen, file);
  // No setting turned the other way gives back what was changed.
  return Object.assign(both, held.names ? { names: (rule: string, routes: string[], seen: boolean, file?: string) => (why(routes, file) ? [] : held.names!(rule, routes, seen, file)) } : {});
}

const HOW: Record<Change['how'], string> = { changed: 'changed', gone: 'taken away', link: 'made a link', mode: 'given another mode', touched: 'changed and put back' };
const some = (list: string[], most: number) => `${list.slice(0, most).join(', ')}${list.length > most ? ` and ${list.length - most} more` : ''}`;
// Everything the model did to the copy, in sentences for the report: found in it, and not only what the recipe lists.
export function alteredSaid(name: string, recipe: AppRecipe, r: Pick<VmResult, 'compared' | 'running' | 'outward' | 'seen'>): string[] {
  const { model } = recipe;
  if (!model) return [];
  const c = r.compared && { ...r.compared, changed: byModel(r.compared) };
  const out: string[] = [];
  if (model.runs.length) out.push(`${name} ran commands of its own in the copy: ${some(model.runs.map((x) => asData(x)), 12)}.`);
  if (c?.changed.length) out.push(`Files of the app that were not as committed when it ran: ${some(c.changed.map((x) => `${asData(x.path)} (${HOW[x.how]})`), 12)}${c.more ? `, and ${c.more} more` : ''}.`);
  if (c?.made.length) out.push(`Files it added: ${some(c.made.map((x) => asData(x)), 12)}${c.madeMore ? `, and ${c.madeMore} more` : ''}.`);
  if (c?.packages.length) out.push(`Installed packages it changed: ${some(c.packages.map((x) => asData(x)), 6)}.`);
  const left = besides(r.running ?? [], r.seen, single(recipe.start));
  if (left.length) out.push(`Its start also left running: ${some(left, 6)}.`);
  if (r.outward) out.push('Something it ran tried to reach outside the VM while the app was up, and was stopped.');
  if (c && (c.changed.length || c.made.length || c.packages.length || model.skips)) out.push('What was seen on a route that these may touch is not counted as proved or ruled out.');
  return out;
}

// The programs running that are neither what answered, nor above it, nor started by it. A shell gives its place to the
// last of several commands, and what the others left then looks started by it: so after those it is named too.
function besides(running: Running[], seen: Seen | undefined, one: boolean): string[] {
  const up = new Map(running.map((p) => [p.pid, p.ppid]));
  const chain = (pid: number) => {
    const out = new Set<number>();
    for (let p: number | undefined = pid; p && !out.has(p); p = up.get(p)) out.add(p);
    return out;
  };
  const held = new Set(seen?.sockets.filter((s) => s.port === seen.port).flatMap((s) => s.pids) ?? []);
  if (!held.size) return [];
  const above = new Set([...held].flatMap((p) => [...chain(p)]));
  const names = running.filter((p) => !above.has(p.pid) && !(one && [...chain(p.pid)].some((x) => held.has(x)))).map((p) => asData(p.argv.slice(0, 3).map((a) => posix.basename(a)).slice(0, RUNTIME.test(`/${posix.basename(p.argv[0] ?? '')}`) ? 2 : 1).join(' ') || 'a program with no name'));
  return [...new Set(names)];
}
