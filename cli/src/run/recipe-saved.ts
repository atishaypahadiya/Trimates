import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { isValueKind, madeUpValue, PLAIN_FOLDER, type Service, VALUE_KINDS, valueAs, type ValueKind } from './apps.js';
import { type AppRecipe, readOwn, writeOwn } from './recipe.js';
import { SHAPE, type Shape } from './env-shape.js';
import { checkFiles, type FileChange, Refused, workOf } from './model-changes.js';
import { type ModelFiles, mayShow, openProject, saidInProject, secretSetting, type TryRecipe } from './recipe-model.js';
import { mayChoose, weakens } from './weakens.js';

// How an app started when a start command alone does not say it, kept in TRIMATES.md so it is worked out once: the
// Dockerfile that was followed, or the recipe whole. The file is the project's, so what is read back is checked as
// strictly as what a model proposes, and the person is shown its commands before any runs.
export type SavedRecipe = { dockerfile: string } | { recipe: SavedFields };
// A setting: its plain value, or null for one Trimates makes up, or the form it makes it up in, or which of a database's
// values it is.
type SavedSetting = string | null | { shape: Shape } | { as: ValueKind };
export type SavedFields = {
  folder: string;
  install?: { folder: string; run: string };
  steps: { folder: string; run: string }[];
  start: string;
  migrate: string[];
  seed: string[];
  services: Service[];
  settings: Record<string, SavedSetting>;
  without: string[];
  port?: number;
  own?: SavedOwn;
};
// What of it a model wrote itself: the commit it started the app at, the SHA-256 of each file of the commit that its
// changes were made to, and those changes.
export type SavedOwn = { commit: string; rests: Record<string, string>; files: FileChange[] };

const HEADING = '## Start recipes';
const MAX_TEXT = 64 * 1024;
const COMMAND = /^[\x20-\x7e]{1,300}$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const GIVEN_BY_VM = /^(?:PORT|HOST|HOSTNAME|CI|PATH|HOME|PWD|__proto__|npm_.*)$/;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isFolder = (x: unknown): x is string => typeof x === 'string' && (x === '' || (PLAIN_FOLDER.test(x) && !x.split('/').some((p) => p === '.' || p === '..')));
const isCommand = (x: unknown): x is string => typeof x === 'string' && COMMAND.test(x);
const listOf = <T>(x: unknown, is: (v: unknown) => v is T, max = 20): x is T[] => Array.isArray(x) && x.length <= max && x.every(is);
const isPlaced = (x: unknown): x is { folder: string; run: string } => isObject(x) && isFolder(x.folder) && isCommand(x.run);
const isService = (x: unknown): x is Service => x === 'postgres' || x === 'redis' || x === 'mysql' || x === 'mongodb';
const isName = (x: unknown): x is string => typeof x === 'string' && NAME.test(x) && !GIVEN_BY_VM.test(x);

function read(x: unknown): SavedRecipe | undefined {
  if (!isObject(x)) return undefined;
  if (typeof x.dockerfile === 'string') return mayShow(x.dockerfile) ? { dockerfile: x.dockerfile } : undefined;
  if (!isFolder(x.folder) || !isCommand(x.start) || (x.install !== undefined && !isPlaced(x.install))) return undefined;
  if (!listOf(x.steps, isPlaced) || !listOf(x.migrate, isCommand) || !listOf(x.seed, isCommand) || !listOf(x.services, isService, 3) || !listOf(x.without, isName, 100)) return undefined;
  if (x.port !== undefined && !(Number.isInteger(x.port) && (x.port as number) > 0 && (x.port as number) < 65536)) return undefined;
  if (!isObject(x.settings) || Object.keys(x.settings).length > 100) return undefined;
  const settings: Record<string, SavedSetting> = {};
  for (const [name, v] of Object.entries(x.settings)) {
    if (!isName(name)) return undefined;
    if (v === null) settings[name] = null;
    else if (isObject(v) && typeof v.shape === 'string' && SHAPE.test(v.shape)) settings[name] = { shape: v.shape as Shape };
    // TRIMATES.md is a file of the project's, so what it gives goes through the same rule as all else.
    else if (weakens(name, typeof v === 'string' ? v : isObject(v) && isValueKind(v.as) ? valueAs(v.as) : '')) continue;
    else if (isObject(v) && isValueKind(v.as)) settings[name] = { as: v.as };
    else if (typeof v === 'string' && COMMAND.test(v) && !secretSetting(name)) settings[name] = v;
    else return undefined;
  }
  const own = x.own === undefined ? undefined : readSavedOwn(x.own);
  if (x.own !== undefined && !own) return undefined;
  const placed = (p: { folder: string; run: string }) => ({ folder: p.folder, run: p.run });
  return { recipe: { folder: x.folder, ...(x.install ? { install: placed(x.install as { folder: string; run: string }) } : {}), steps: x.steps.map(placed), start: x.start, migrate: x.migrate, seed: x.seed, services: [...new Set(x.services)], settings, without: x.without, ...(x.port !== undefined ? { port: x.port as number } : {}), ...(own ? { own } : {}) } };
}
// Only its shape: whether each change may be made is judged against the commit it is about to be made to.
function readSavedOwn(x: unknown): SavedOwn | undefined {
  if (!isObject(x) || typeof x.commit !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(x.commit) || !isObject(x.rests) || !listOf(x.files, isObject, 5)) return undefined;
  const rests = Object.entries(x.rests);
  if (rests.length > 5 || !rests.every(([f, h]) => isFolder(f) && typeof h === 'string' && /^[0-9a-f]{64}$/.test(h))) return undefined;
  return { commit: x.commit, rests: Object.fromEntries(rests) as Record<string, string>, files: x.files as unknown as FileChange[] };
}

function section(lines: string[]): [number, number] | undefined {
  const at = lines.findIndex((l) => l.trim() === HEADING);
  if (at < 0) return undefined;
  let end = at + 1;
  while (end < lines.length && !/^#{1,2} /.test(lines[end]!)) end++;
  return [at, end];
}

export function savedRecipesIn(text: string): Record<string, SavedRecipe> {
  const lines = text.split('\n');
  const where = section(lines);
  if (!where) return {};
  const body = lines.slice(where[0] + 1, where[1]);
  const open = body.findIndex((l) => l.startsWith('```'));
  const close = body.findIndex((l, i) => i > open && l.startsWith('```'));
  const json = open < 0 || close < 0 ? '' : body.slice(open + 1, close).join('\n');
  let all: unknown;
  try {
    all = json.length > MAX_TEXT ? undefined : JSON.parse(json);
  } catch {
    return {};
  }
  if (!isObject(all)) return {};
  return Object.fromEntries(
    Object.entries(all).slice(0, 20).flatMap(([at, x]) => {
      const dir = at === '.' ? '' : at;
      const saved = isFolder(dir) ? read(x) : undefined;
      return saved ? [[dir, saved] as const] : [];
    }),
  );
}

// Replaces that section alone; an app given nothing is taken out of it, and an empty section goes whole.
export function withSavedRecipes(text: string | undefined, change: Record<string, SavedRecipe | undefined>): string {
  const all = Object.entries({ ...(text === undefined ? {} : savedRecipesIn(text)), ...change }).flatMap(([dir, s]) => (s ? [[dir || '.', 'recipe' in s ? s.recipe : s] as const] : []));
  const own = all.length ? [HEADING, '', '```json', '{', ...all.map(([dir, s], i) => `  ${JSON.stringify(dir)}: ${JSON.stringify(s)}${i < all.length - 1 ? ',' : ''}`), '}', '```'] : [];
  if (text === undefined) return ['# Trimates', '', ...own, ''].join('\n');
  const lines = text.split('\n');
  const where = section(lines);
  if (!where) return own.length ? `${text.replace(/\n*$/, '')}\n\n${own.join('\n')}\n` : text;
  const after = lines.slice(where[1]);
  if (!own.length) return [...lines.slice(0, where[0]), ...after].join('\n').replace(/\n*$/, '\n');
  return [...lines.slice(0, where[0]), ...own, ...(after.length ? ['', ...after] : [''])].join('\n');
}

export const readSavedRecipes = (dir: string): Record<string, SavedRecipe> => {
  const text = readOwn(join(dir, 'TRIMATES.md'));
  return text === undefined ? {} : savedRecipesIn(text);
};
export const saveRecipes = (dir: string, change: Record<string, SavedRecipe | undefined>): string | undefined => writeOwn(join(dir, 'TRIMATES.md'), (before) => withSavedRecipes(before, change));

const kindOf = (value: string, services: Service[]): SavedSetting => {
  const as = VALUE_KINDS.find((k) => services.some((s) => k.startsWith(`${s}.`)) && !/(?:host|port)$/.test(k) && valueAs(k) === value);
  return as ? { as: /\.(?:user|database)$/.test(as) ? (as.replace(/\w+$/, 'password') as ValueKind) : as } : null;
};

// What of a recipe differs from the one Trimates reads itself, whose addresses, versions and packages are read anew.
// at: the commit it started the app at, for one a model had a hand in.
export function toSaved(r: TryRecipe, rules: AppRecipe, at?: { commit: string; files: ModelFiles }): SavedRecipe {
  const services = r.services ?? [];
  const settings: Record<string, SavedSetting> = {};
  for (const [name, value] of Object.entries(r.env)) {
    const shape = r.shapes?.[name];
    if (rules.env[name] === value && rules.shapes?.[name] === shape) continue;
    settings[name] = shape ? { shape } : value === madeUpValue(name, services) ? null : secretSetting(name) ? kindOf(value, services) : value;
  }
  return {
    recipe: {
      folder: r.appDir ?? '',
      ...(r.install ? { install: { folder: r.installDir ?? r.appDir ?? '', run: r.install } } : {}),
      steps: (r.steps ?? []).map((s) => ({ folder: s.dir, run: s.run })),
      start: r.start,
      migrate: r.migrate ?? [],
      seed: r.seed ?? [],
      services,
      settings,
      without: Object.keys(rules.env).filter((n) => !Object.hasOwn(r.env, n)),
      ...(r.port !== undefined ? { port: r.port } : {}),
      ...(r.model && at ? { own: { commit: at.commit, rests: restsOn(r.model.files, at.files), files: r.model.files } } : {}),
    },
  };
}

function restsOn(changes: readonly FileChange[], files: ModelFiles): Record<string, string> {
  const tracked = new Set(files.files);
  return Object.fromEntries(changes.flatMap(({ path }) => (tracked.has(path) ? [[path, createHash('sha256').update(files.read(path) ?? '').digest('hex')] as const] : [])));
}

// What a setting of a recipe with no line of the project behind it may not be: one that loads other code.
const LOADS = /^(?:NODE_OPTIONS|NODE_PATH|BUN_OPTIONS|BASH_ENV|ENV|LD_\w+|NODE_EXTRA_CA_CERTS|NODE_CONFIG)$/i;

// The saved recipe held to the commit it is about to run on, as a new one would be; undefined when it no longer may.
// known: the commands Trimates reads from the project itself.
export function savedStart(s: SavedFields, rules: AppRecipe, files: ModelFiles, known: readonly string[] = []): TryRecipe | undefined {
  const recipe = fromSaved(s, rules);
  const project = openProject(files);
  const dir = s.folder;
  const said = (run: string, at: string) => known.includes(run) || run === rules.start || run === rules.install || run === rules.build || saidInProject(project, run, at, true);
  const plain = [...(s.install ? [{ run: s.install.run, at: s.install.folder }] : []), ...s.steps.map((x) => ({ run: x.run, at: x.folder })), ...[...s.migrate, ...s.seed, s.start].map((run) => ({ run, at: dir }))].every((c) => said(c.run, c.at));
  if (plain && !s.own) return recipe;
  for (const [name, v] of Object.entries(s.settings)) if (typeof v === 'string' && rules.env[name] !== v && (LOADS.test(name) || !mayChoose(name, v))) return undefined;
  try {
    const changes = checkFiles(project, s.own?.files ?? []);
    const now = restsOn(changes, files);
    if (Object.keys(now).length !== Object.keys(s.own?.rests ?? {}).length || Object.entries(now).some(([f, h]) => s.own?.rests[f] !== h)) return undefined;
    const model = workOf(project, recipe, rules, changes, true);
    return { ...recipe, ...(model ? { model } : {}) };
  } catch (error) {
    if (error instanceof Refused) return undefined;
    throw error;
  }
}

export function fromSaved(s: SavedFields, rules: AppRecipe): TryRecipe {
  const { install: _i, build: _b, mayFail: _m, port: _p, siblings: _s, shapes, ...carried } = rules;
  const kept = Object.entries(rules.env).filter(([n]) => !s.without.includes(n));
  const env: Record<string, string> = Object.fromEntries(kept);
  const made = { ...shapes };
  for (const [name, v] of Object.entries(s.settings)) {
    env[name] = typeof v === 'string' ? v : v && 'as' in v ? valueAs(v.as) : madeUpValue(name, s.services);
    delete made[name];
    if (v && typeof v === 'object' && 'shape' in v) made[name] = v.shape;
  }
  for (const n of s.without) delete made[n];
  return {
    ...carried,
    appDir: s.folder,
    installDir: s.install?.folder ?? s.folder,
    ...(s.install ? { install: s.install.run } : {}),
    ...(s.steps.length ? { steps: s.steps.map((x) => ({ dir: x.folder, run: x.run })) } : {}),
    start: s.start,
    migrate: s.migrate,
    seed: s.seed,
    services: s.services,
    env,
    ...(Object.keys(made).length ? { shapes: made } : {}),
    ...(s.port !== undefined ? { port: s.port } : {}),
  };
}
