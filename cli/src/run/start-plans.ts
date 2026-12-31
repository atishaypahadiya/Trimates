import { type FoundApp, followingDocker } from './apps.js';
import { developed } from './production-headers.js';
import type { AppRecipe } from './recipe.js';
import { type ModelFiles, recipeKey, type TryRecipe } from './recipe-model.js';
import { type SavedRecipe, savedStart } from './recipe-saved.js';

// The ways a run starts one app, in order: what TRIMATES.md says worked, what Trimates reads for itself, and the
// project's own Dockerfile. Each is a fresh VM, and the next is tried only when the one before did not start it.
export type StartPlan = {
  how: 'saved' | 'rules' | 'docker';
  recipe: TryRecipe;
  // Where it is written, for the question: "package.json's start script", or the Dockerfile and its line.
  from: string;
  // What the command runs in turn, for reading the server it starts.
  runs?: string;
  // Its own file says it starts this app and no other, so its command is not read again for that.
  sure?: boolean;
  docker?: NonNullable<FoundApp['docker']>;
  saved?: SavedRecipe;
  // The way before it once more, without the mode the project says it runs in.
  unset?: true;
};

// A command that is not the one Trimates read may open a page beside the server, or in its place.
export const waitsForServer = (own: boolean | undefined, r: TryRecipe): TryRecipe => (own ? { ...r, beside: true } : r);

const dockerPlan = (a: FoundApp, rules: AppRecipe): StartPlan | undefined => {
  const recipe = followingDocker(rules, a);
  const d = a.docker;
  if (!recipe || !d) return undefined;
  return { how: 'docker', recipe: waitsForServer(a.ownServer, recipe), from: `the project's Dockerfile (${d.file}, line ${d.line}${d.namedBy ? `, which ${d.namedBy} names` : ''})`, runs: d.starts, sure: d.fit >= 4 || a.dir === '', docker: d, saved: { dockerfile: d.file } };
};

export function plansFor(a: FoundApp, rules: AppRecipe, saved: SavedRecipe | undefined, files?: ModelFiles): StartPlan[] {
  const own: StartPlan = { how: 'rules', recipe: rules, from: a.from, ...(a.runs !== undefined ? { runs: a.runs } : {}) };
  // The person's own command is run as they gave it, and nothing else in its place.
  if (a.from === 'you') return [own];
  const docker = dockerPlan(a, rules);
  const known = docker ? [docker.recipe.start, docker.recipe.install, ...(docker.recipe.steps ?? []).map((s) => s.run)].filter((r) => r !== undefined) : [];
  // One that cannot be checked against the commit, or no longer fits it, is not run.
  const back = saved && 'recipe' in saved && files ? savedStart(saved.recipe, rules, files, known) : undefined;
  const first: StartPlan[] = !saved ? [] : 'recipe' in saved ? (back ? [{ how: 'saved', recipe: waitsForServer(a.ownServer, back), from: 'TRIMATES.md', saved }] : []) : docker?.docker?.file === saved.dockerfile ? [docker] : [];
  const seen = new Set<string>();
  // A developer's command can leave out what the live app has, so the project's production command goes first.
  const late = docker && developed(`${own.recipe.start} ${own.runs ?? ''}`) && !developed(`${docker.recipe.start} ${docker.runs ?? ''}`);
  const ways = [...first, ...(late ? [docker, own] : [own, ...(docker ? [docker] : [])])].filter((p) => {
    const { globals = [], folders = [] } = p.recipe;
    const key = JSON.stringify([recipeKey(p.recipe), globals, folders]);
    return !seen.has(key) && seen.add(key);
  });
  // Production can ask for more than a sample file holds, so an app that stops there is started once more without it.
  const { NODE_ENV: mode, ...env } = ways[0]!.recipe.env;
  return mode === 'production' && a.production ? [ways[0]!, { ...ways[0]!, recipe: { ...ways[0]!.recipe, env }, unset: true }, ...ways.slice(1)] : ways;
}
