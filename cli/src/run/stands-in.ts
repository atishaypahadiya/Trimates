import { posix } from 'node:path';
import { SECRET_CHECKS } from '../inspectors/kerckhoffs.js';
import { bringing } from './full-strength.js';
import type { Files } from './shipped-settings.js';
import type { ProvedFinding } from './types.js';

// What is in a test or an example is told apart and does not count as the app's. Calling the app's own code a test would
// hide an issue, so wherever that cannot be told the file is the app's.

export type StandsIn = 'test' | 'example';

const TEST = /^(?:tests?|__tests__|specs?|[\w-]*e2e|cypress|playwright|fixtures?|__fixtures__|testdata|mocks?|__mocks__)$/i;
const EXAMPLE = /^(?:examples?|samples?)$/i;
const TEST_NAME = /\.(?:test|spec|e2e|e2e-spec|cy)\.[cm]?[jt]sx?$/i;
// Below these a folder's name is a word of an address or of the app's own subject, as in app/tests/page.tsx.
const SERVED = /^(?:app|pages|routes?|routers?|api|controllers?|modules|features|screens|views|components|functions)$/i;
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?)$/i;
const OF_A_TOOL = /(?:^|\/)\.|\.config\.[cm]?[jt]s$|\.d\.[cm]?ts$/i;
const STARTS = /^(?:start|serve|dev|prod)/;
const START_FILE = /(?:^|\/)(?:Procfile|(?:[^/]*\.)?Dockerfile[^/]*)$/;
const MAX_FILES = 10_000;

const inside = (f: string, dir: string) => !dir || f.startsWith(`${dir}/`);

function byPath(path: string): { as: StandsIn; named?: true } | undefined {
  if (TEST_NAME.test(path)) return { as: 'test', named: true };
  for (const dir of path.split('/').slice(0, -1)) {
    if (SERVED.test(dir)) return undefined;
    if (TEST.test(dir)) return { as: 'test' };
    if (EXAMPLE.test(dir)) return { as: 'example' };
  }
  return undefined;
}

// The files that what starts the app names: main, the start scripts, a Dockerfile.
function named(files: Files, by: string[]): Set<string> {
  const out = new Set<string>();
  const at = by.filter((f) => /(?:^|\/)package\.json$/.test(f) || START_FILE.test(f));
  files.load?.(at);
  for (const f of at) {
    const text = files.read(f) ?? '';
    let said = [text];
    if (f.endsWith('package.json')) {
      try {
        const p = JSON.parse(text) as { main?: unknown; scripts?: Record<string, unknown> };
        said = [p.main, ...Object.entries(p.scripts ?? {}).flatMap(([k, v]) => (STARTS.test(k) ? [v] : []))].filter((v): v is string => typeof v === 'string');
      } catch {
        continue;
      }
    }
    for (const word of said.join(' ').split(/[\s"'`,[\]=]+/)) if (word) out.add(posix.normalize(posix.join(posix.dirname(f), word)));
  }
  return out;
}

// rel: the folder asked for, from the top of the repository. started: the folders of the apps a run starts, from there too.
export function standingIn(files: Files, rel: string, started: string[]): (f: ProvedFinding) => StandsIn | undefined {
  const homes = [rel, ...started.filter((d) => inside(d, rel))].sort((a, b) => b.length - a.length);
  const within = (f: string) => {
    const home = homes.find((d) => inside(f, d)) ?? '';
    return home ? f.slice(home.length + 1) : f;
  };
  let known: Map<string, StandsIn> | undefined;
  const learn = () => {
    const all = files.files.filter((f) => inside(f, rel));
    const guessed = new Map(all.flatMap((f) => ((g) => (g ? [[f, g] as const] : []))(byPath(within(f)))));
    const code = all.filter((f) => CODE.test(f));
    const own = code.filter((f) => !guessed.has(f));
    const out = new Map([...guessed].map(([f, g]) => [f, g.as]));
    if (!own.some((f) => !OF_A_TOOL.test(f))) return new Map<string, StandsIn>();
    if (own.length > MAX_FILES) return new Map([...out].filter(([f]) => guessed.get(f)!.named));
    const starts = named(files, all.filter((f) => !guessed.has(f)));
    let left = [...out.keys()];
    const back = left.filter((f) => starts.has(f));
    for (const f of back) out.delete(f);
    left = left.filter((f) => out.has(f));
    for (let next = [...own, ...back]; next.length && left.length; ) {
      next = [...bringing(files, next, left)];
      for (const f of next) out.delete(f);
      left = left.filter((f) => out.has(f));
    }
    return out;
  };
  const ofTheApp = (project: string) => {
    const dir = posix.join(rel, project).replace(/^\.$/, '');
    return files.files.some((f) => inside(f, dir)) && !byPath(within(`${dir}/x`));
  };
  return (f) => {
    if (f.notRun || f.secret || SECRET_CHECKS.has(f.rule)) return undefined;
    // The running app showed it, so it is the app's wherever its code stands.
    if (f.proof.state === 'proved' || (f.proof.state === 'couldnt-test' && f.proof.saw) || f.seen?.length) return undefined;
    // What a project lacks as a whole is told at one line of some file, which may be one of its examples.
    if (f.project !== undefined && ofTheApp(f.project)) return undefined;
    known ??= learn();
    return known.get(rel ? `${rel}/${f.file}` : f.file);
  };
}

export const marked = (findings: ProvedFinding[], as: (f: ProvedFinding) => StandsIn | undefined): ProvedFinding[] =>
  findings.map((f) => {
    const { standsIn: _, ...rest } = f;
    const now = as(f);
    return now ? { ...rest, standsIn: now } : rest;
  });
