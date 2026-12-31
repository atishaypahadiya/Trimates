import { posix } from 'node:path';
import { hidingShapes } from '../inspectors/env-examples.js';
import { scrub } from '../term/errors.js';
import { PLAIN_FOLDER } from './apps.js';
import type { AppRecipe } from './recipe.js';
import { checkProposal, isObject, mayShow, type ModelFiles, type Project, saidInProject, secretSetting, type TryRecipe } from './recipe-model.js';
import { commandsSaid, saidKind, scriptsIn } from './recipe-said.js';
import { mayChoose, weakens } from './weakens.js';

// What a model may change to get an app running, past choosing among the project's own commands: commands of its own and
// a few files, all of it in the VM's throwaway copy. What each does to a proof is judged from what the copy holds after
// (altered.ts), so nothing here has to guess it from a command's words.

export type FileChange = { path: string; content: string } | { path: string; find: string; replace: string };
// loose: the commands whose effect is not taken on trust, each by its place in the recipe, so the VM compares the copy
// before and after them. runs: the commands that are not the project's, for the report. skips: how the start is not the
// project's own.
export type ModelWork = { files: FileChange[]; loose: string[]; runs: string[]; skips?: string };

const MAX_FILES = 5;
const MAX_WRITTEN = 20_000;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i;
const ENV_FILE = /(?:^|\/)(?:\.env(?:\.[\w.-]+)?|\.dev\.vars(?:\.[\w-]+)?|[\w-]+\.env)$/;
// A framework serves a file it finds here without anyone importing it.
const SERVED = /(?:^|\/)(?:app|pages)\/(?:.*\/)?[^/]+\.[^/]+$|(?:^|\/)(?:routes|api|public|static|functions)\/|(?:^|\/)\+(?:page|server)/;
export const servedByItself = (path: string) => SERVED.test(path);

export class Refused extends Error {}

const ASSIGNS = /([A-Za-z_]\w{0,127})["']?\s*[=:]\s*\\?["']?([^\s"'\\;&|)<>,}]*)/g;
// The name of a setting a text gives a value that turns a protection off.
export function weakIn(text: string): string | undefined {
  for (const m of text.matchAll(ASSIGNS)) if (weakens(m[1]!, m[2]!) && !(m[1] === 'NODE_ENV' && !m[2])) return m[1];
  return undefined;
}
const weaker = (name: string, what: string) => `${what} gives ${name} a value that would make the copy weaker than the app, so it is not taken.`;

export function checkFiles(project: Project, x: unknown): FileChange[] {
  if (!Array.isArray(x) || x.length > MAX_FILES) throw new Refused(`files must be a list of at most ${MAX_FILES}.`);
  let written = 0;
  const seen = new Set<string>();
  return x.map((f): FileChange => {
    const keys = isObject(f) ? Object.keys(f).sort().join() : '';
    if (!isObject(f) || (keys !== 'content,path' && keys !== 'find,path,replace') || Object.values(f).some((v) => typeof v !== 'string')) throw new Refused('A file is given as path and content, or as path, find and replace.');
    const { path, content, find, replace } = f as Record<string, string>;
    if (!PLAIN_FOLDER.test(path!) || path!.split('/').some((p) => p === '.' || p === '..' || p.toLowerCase() === '.git')) throw new Refused('A file is not a plain path inside the project.');
    if (/^trimates\.md$/i.test(posix.basename(path!))) throw new Refused("TRIMATES.md is Trimates' own, so a recipe does not change it.");
    if (seen.has(path!)) throw new Refused(`${path} is changed twice.`);
    seen.add(path!);
    const text = content ?? replace!;
    written += Buffer.byteLength(text);
    if (written > MAX_WRITTEN) throw new Refused(`The files hold more than ${MAX_WRITTEN.toLocaleString('en-US')} characters in all.`);
    if (CONTROL.test(text)) throw new Refused(`${path} would hold characters that are not plain text.`);
    if (text.includes('[hidden]')) throw new Refused(`${path} would hold [hidden], which stands for a value you were not shown.`);
    if (scrub(hidingShapes(text)) !== text) throw new Refused(`${path} would hold something that looks like a secret.`);
    if (!project.tracked.has(path!) && servedByItself(path!)) throw new Refused(`${path} would be a page or route of your own, which could answer in place of the app.`);
    if (!CODE.test(path!)) {
      const weak = weakIn(text);
      if (weak) throw new Refused(weaker(weak, path!));
    }
    if (ENV_FILE.test(path!)) {
      for (const l of text.split('\n')) {
        const m = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*["']?(.*?)["']?\s*$/.exec(l);
        if (m?.[2] && secretSetting(m[1]!)) throw new Refused(`${m[1]} may be a secret, so only Trimates makes up its value: give it under settings.`);
        if (m && !mayChoose(m[1]!, m[2]!)) throw new Refused(weaker(m[1]!, path!));
      }
    }
    if (content !== undefined) return { path: path!, content };
    const was = project.tracked.has(path!) && mayShow(path!) ? project.read(path!) : undefined;
    if (was === undefined) throw new Refused(`${path} is not a file of the commit you may change a part of.`);
    const at = find ? was.indexOf(find) : -1;
    if (at < 0 || was.indexOf(find!, at + 1) >= 0) throw new Refused(`The text to find is not in ${path} exactly once.`);
    return { path: path!, find: find!, replace: replace! };
  });
}

export function checkCommand(run: string, label: string): string {
  const weak = weakIn(run);
  if (weak) throw new Refused(weaker(weak, `The ${label}`));
  return run;
}

const SAFE_SET = /^(?:(?:CI|PORT|HOST|HOSTNAME|NEXT_TELEMETRY_DISABLED)=[\w.-]+|NODE_OPTIONS=(["']?)--(?:max-old-space-size=\d+|openssl-legacy-provider)\1) /;
const P = '(?!\\/)[\\w@./-]+';
const NAME = '[\\w@][\\w:./@-]*';
const WHERE = `(?: (?:-w|--workspace|--prefix|--filter|-F|-C|--dir)[ =]${P})`;
const PORTS = '(?: (?:-p|--port|-H|--host|--hostname)[ =][\\w.-]+| --(?:turbo|turbopack|webpack|host))*';
const INSTALLS = [
  'npm (?:ci|install|i)(?: --(?:legacy-peer-deps|force|include=(?:dev|optional)|no-audit|no-fund|ignore-scripts|no-optional|production=false))*',
  '(?:corepack )?pnpm (?:install|i)(?: (?:--(?:no-)?frozen-lockfile|--ignore-scripts|--shamefully-hoist|--prod=false|--force|--no-optional|-r))*',
  '(?:corepack )?yarn(?: install)?(?: (?:--frozen-lockfile|--immutable|--ignore-engines|--ignore-optional|--non-interactive|--network-timeout \\d+))*',
  'bun install(?: --(?:frozen-lockfile|ignore-scripts))*',
].map((r) => new RegExp(`^${r}$`));
const PLAIN = [
  `(?:corepack )?(?:npm|pnpm|yarn|bun)${WHERE}* (?:run|run-script) ${NAME}${WHERE}*`,
  `(?:corepack )?(?:npm|pnpm|yarn) (?:start|(?:build|dev))`,
  `tsc(?: (?:-b|--build|(?:-p|--project)[ =]${P}|--skipLibCheck|${P}))*`,
  `(?:next|nest|vite|nuxt|nuxi|remix|astro|react-router|remix vite:build|turbo run|turbo)(?: build)(?: (?:--filter[ =]${P}|--turbopack|--webpack|--no-lint|${P}))*`,
  `prisma (?:generate|db push|migrate deploy)(?: (?:--schema[ =]${P}|--accept-data-loss|--skip-generate))*`,
  'drizzle-kit (?:generate|push|migrate)',
  `(?:next|nuxt|nuxi|astro|vite) (?:start|dev|preview)${PORTS}`,
  `(?:node(?: --enable-source-maps)?|tsx|ts-node|bun) ${P}`,
].map((r) => new RegExp(`^(?:npx |bunx |(?:corepack )?(?:pnpm|yarn) (?:exec )?)?${r}$`));
const within = (run: string) => !run.split(/[\s=]/).some((w) => w.split('/').includes('..'));
const bareOf = (run: string) => {
  let out = run.trim().replace(/\s+/g, ' ');
  for (let m = SAFE_SET.exec(out); m; m = SAFE_SET.exec(out)) out = out.slice(m[0].length);
  return out;
};
const isInstall = (run: string) => INSTALLS.some((r) => r.test(bareOf(run)));
// One known tool with nothing given that could put another's words into what it makes: no shell, no define, no config.
export const plainCommand = (run: string) => within(run) && (isInstall(run) || PLAIN.some((r) => r.test(bareOf(run))));

const at = (dir: string, f: string) => (dir ? `${dir}/${f}` : f);
const RANGE = /^(?:[~^]|[<>]=?)?\d[\w.+-]*$|^latest$|^\*$/;
const DEPS = ['dependencies', 'devDependencies', 'optionalDependencies'];
// A package.json that differs only in which published packages it asks for runs what it ran.
function sameScripts(was: string, now: string): boolean {
  try {
    const [a, b] = [JSON.parse(was), JSON.parse(now)] as Record<string, Record<string, unknown>>[];
    for (const k of new Set([...Object.keys(a!), ...Object.keys(b!)])) {
      if (!DEPS.includes(k)) {
        if (JSON.stringify(a![k]) !== JSON.stringify(b![k])) return false;
      } else if (Object.entries(b![k] ?? {}).some(([n, v]) => a![k]?.[n] !== v && !(typeof v === 'string' && RANGE.test(v)))) return false;
    }
    return true;
  } catch {
    return false;
  }
}
export const afterChange = (was: string | undefined, f: FileChange): string => ('content' in f ? f.content : (was ?? '').split(f.find).join(f.replace));

// Whether a changed file may be what a command runs: then what that command makes is the model's words too.
function runByCommands(project: Project, f: FileChange, commands: string[]): boolean {
  const name = posix.basename(f.path);
  if (name === 'package.json') return !project.tracked.has(f.path) || !sameScripts(project.read(f.path) ?? '', afterChange(project.read(f.path), f));
  if (!CODE.test(f.path)) return !/^(?:tsconfig[\w.-]*\.json|.*\.md)$/.test(name) && !ENV_FILE.test(f.path);
  if (/\.config\.\w+$/.test(name) || /(?:^|\/)(?:scripts?|tools?|bin)\//.test(f.path)) return true;
  const stem = name.replace(/\.\w+$/, '');
  const scripts = [...project.tracked].filter((p) => posix.basename(p) === 'package.json').slice(0, 200).flatMap((p) => [...(scriptsIn(project.read(p) ?? '')?.values() ?? [])].map((s) => s.body));
  return [...commands, ...scripts].some((c) => c.split(/[\s/"'=]+/).some((w) => w === name || w === stem));
}

const LOOKS = /(?:^|[:_-])(?:mock|stub|fake|test|e2e|storybook|preview|example)/i;
const START_SCRIPT = /^(?:start|dev|serve|server|prod|production)(?:[:_-][\w:-]+)?$/;
const startForm = (run: string) => bareOf(run).replace(/^(?:npx |bunx |corepack )/, '').replace(/ (?:(?:-p|--port|-H|--host|--hostname)[ =][\w.-]+|--host)(?= |$)/g, '').replace(/^npm run start$/, 'npm start');
// How a start command is not one of the project's own ways to start this app whole; undefined when it is one.
function skipsOf(project: Project, recipe: TryRecipe, rules: AppRecipe): string | undefined {
  const dir = recipe.appDir ?? '';
  const now = startForm(recipe.start);
  if (dir === (rules.appDir ?? '') && now === startForm(rules.start)) return undefined;
  const scripts = scriptsIn(project.read(at(dir, 'package.json')) ?? '') ?? new Map<string, { body: string }>();
  for (const [name, { body }] of scripts) {
    if (!START_SCRIPT.test(name) || LOOKS.test(name)) continue;
    const runs = ['npm', 'pnpm', 'yarn', 'bun'].flatMap((pm) => [`${pm} run ${name}`, `${pm} ${name}`]);
    if (runs.includes(now)) return undefined;
    // The body alone leaves out what npm runs before it.
    if (startForm(body) === now && !scripts.has(`pre${name}`)) return undefined;
  }
  for (const f of project.tracked) {
    if (saidKind(f) !== 'docker' || LOOKS.test(f)) continue;
    const last = commandsSaid('docker', project.read(f) ?? '').at(-1);
    if (last && startForm(last.run) === now && (last.cd ?? '') === dir) return undefined;
  }
  return 'it was started with a command that is not the project’s own start, which may leave out part of it';
}

// What of a recipe is not the project's own; undefined when all of it is. Read from the commit each time, so a saved
// recipe is judged as a new one is, whatever it says of itself.
export function workOf(project: Project, recipe: TryRecipe, rules: AppRecipe, files: FileChange[], asked = false): ModelWork | undefined {
  const dir = recipe.appDir ?? '';
  const listed: { at: string; run: string; dir: string; label: string }[] = [
    ...(recipe.install ? [{ at: 'install', run: recipe.install, dir: recipe.installDir ?? dir, label: 'install command' }] : []),
    ...(recipe.steps ?? []).map((s, i) => ({ at: `steps.${i}`, run: s.run, dir: s.dir, label: 'step' })),
    ...(recipe.migrate ?? []).map((run, i) => ({ at: `migrate.${i}`, run, dir, label: 'migration' })),
    ...(recipe.seed ?? []).map((run, i) => ({ at: `seed.${i}`, run, dir, label: 'seed' })),
    { at: 'start', run: recipe.start, dir, label: 'start command' },
  ];
  const ours = new Set([rules.install, rules.build, rules.start, ...(rules.steps ?? []).map((s) => s.run), ...(rules.migrate ?? []), ...(rules.seed ?? [])]);
  const own = listed.filter((c) => !ours.has(c.run) && !saidInProject(project, c.run, c.dir));
  for (const c of own) checkCommand(c.run, c.label);
  const install = own.find((c) => c.at === 'install');
  if (install && !isInstall(install.run)) throw new Refused('The install must be a plain install command of npm, pnpm, yarn or bun. Give anything else as a step.');
  const byFile = files.some((f) => runByCommands(project, f, listed.map((c) => c.run)));
  const loose = byFile ? listed.map((c) => c.at) : own.filter((c) => !plainCommand(c.run)).map((c) => c.at);
  if (!asked && !own.length && !files.length) return undefined;
  const skips = skipsOf(project, recipe, rules) ?? (byFile && 'a file its own commands run was changed') ?? undefined;
  return { files, loose, runs: own.map((c) => c.run), ...(skips ? { skips } : {}) };
}

// A recipe with changes of the model's own, held to the rules of one without them wherever it can be.
export function checkOwn(o: { files: ModelFiles; rules: TryRecipe; last?: TryRecipe; tried?: readonly TryRecipe[]; proposal: unknown }): ReturnType<typeof checkProposal> {
  return checkProposal({ ...o, own: true });
}
