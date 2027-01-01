import { NOT_SERVED, type ProjectFiles } from './dev-server.js';

// The pages the code of the running app names with no parameter in them, which nothing on its first page may link to.
// An address is only taken where the framework says a file or a route is a page: one that was guessed would be told as broken.

const MAX_PATHS = 60;
const MAX_READ = 60;
const SCRIPT = /\.(?:[cm]?[jt]sx?|vue)$/;
const ROUTES_IN = /(?:rout|app|main|index|pages?)[^/]*$/i;
const PLAIN = /^(?:\/[\w.~@+-]+)+$/;
const ROUTE = /<\w*Route\b[^<>]*?\bpath=\{?["'`](\/[^"'`]+)["'`]|\bpath:\s*["'`](\/[^"'`]+)["'`]/g;

const asPath = (parts: string[]) => {
  // A group only sorts files; a slot, a private folder, an intercepted route and a parameter are no address.
  const shown = parts.filter((p) => !/^\([^.)][^)]*\)$/.test(p));
  return shown.length && shown.every((p) => /^[a-z0-9]/i.test(p)) ? `/${shown.join('/')}` : undefined;
};
const inFolders = (re: RegExp) => (f: string) => {
  const m = re.exec(f);
  return m ? asPath((m[1] ?? '').split('/').filter(Boolean)) : undefined;
};
const inFiles = (re: RegExp) => (f: string) => {
  const parts = re.exec(f)?.[1]?.split('/');
  if (!parts || parts[0] === 'api' || /^(?:404|500)$/.test(parts.at(-1)!)) return undefined;
  return asPath(parts.at(-1) === 'index' ? parts.slice(0, -1) : parts);
};
const BY_FILE: Record<string, ((f: string) => string | undefined)[]> = {
  next: [inFolders(/^(?:src\/)?app\/(?:(.*)\/)?page\.(?:[jt]sx?|mdx?)$/), inFiles(/^(?:src\/)?pages\/(.+)\.(?:[jt]sx?|mdx?)$/)],
  nuxt: [inFiles(/^(?:app\/)?pages\/(.+)\.vue$/)],
  astro: [inFiles(/^src\/pages\/(.+)\.(?:astro|mdx?|html)$/)],
  '@sveltejs/kit': [inFolders(/^src\/routes\/(?:(.*)\/)?\+page\.svelte$/)],
};
const BY_ROUTE = ['react-router', 'react-router-dom', 'vue-router', 'wouter'];

// dir: the folder the server runs in, from the top of these files; not known, only an app that is the only one is read.
// held: the folders of the apps whose built pages that server serves.
export function codePages({ files, read }: ProjectFiles, dir: string | undefined, held: readonly string[] = []): string[] {
  const apps = files
    .filter((f) => /(?:^|\/)package\.json$/.test(f) && !NOT_SERVED.test(f))
    .slice(0, 100)
    .flatMap((f) => {
      try {
        const p = JSON.parse(read(f) ?? '{}') as Record<string, Record<string, unknown> | undefined>;
        const deps = new Set([...Object.keys(p.dependencies ?? {}), ...Object.keys(p.devDependencies ?? {})]);
        const frames = Object.keys(BY_FILE).filter((d) => deps.has(d));
        const routed = BY_ROUTE.some((d) => deps.has(d));
        return frames.length || routed ? [{ at: f.slice(0, -'package.json'.length), frames, routed }] : [];
      } catch {
        return [];
      }
    });
  const served = dir === undefined ? (apps.length === 1 ? apps : []) : [dir, ...held].flatMap((d) => apps.find((a) => a.at === (d ? `${d}/` : '')) ?? []);
  return [...new Set(served.flatMap((app) => pathsOf(app, files, read)))].slice(0, MAX_PATHS);
}

function pathsOf(app: { at: string; frames: string[]; routed: boolean }, files: ProjectFiles['files'], read: ProjectFiles['read']): string[] {
  const own = files.filter((f) => f.startsWith(app.at) && !NOT_SERVED.test(f.slice(app.at.length)) && !/\.(?:test|spec|stories)\.\w+$/.test(f));
  const named = own.flatMap((f) => app.frames.flatMap((d) => BY_FILE[d]!.flatMap((of) => of(f.slice(app.at.length)) ?? [])));
  const routes = app.routed ? own.filter((f) => SCRIPT.test(f) && ROUTES_IN.test(f)).slice(0, MAX_READ).flatMap((f) => [...(read(f) ?? '').matchAll(ROUTE)].map((m) => m[1] ?? m[2]!)) : [];
  return [...new Set([...named.sort(), ...routes])].filter((p) => p.length <= 200 && PLAIN.test(p));
}
