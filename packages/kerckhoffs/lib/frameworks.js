// Which environment-variable prefixes a project's build exposes to client
// code. A project is a directory with a package.json; its frameworks are read
// from that manifest's dependencies. The frameworks below load .env files
// from the project's root (Vite from envDir, which defaults to the root), so
// only env files beside a package.json are a project's. Every prefix cites
// the framework's own documentation (reference/SOURCES.md).

import { existsSync, readFileSync } from 'node:fs';
import { decode, stopped, perFile, Plain } from './isolate.js';
import { join } from 'node:path';

export const FRAMEWORKS = [
  // "It will be inlined into any JavaScript sent to the browser." [S29]
  { id: 'next', name: 'Next.js', packages: ['next'], prefixes: ['NEXT_PUBLIC_'], source: 'S29' },
  // "Env variables starting with envPrefix will be exposed to your client
  // source code via import.meta.env." Default VITE_. [S30][S37]
  { id: 'vite', name: 'Vite', packages: ['vite'], prefixes: ['VITE_'], source: 'S30', config: viteEnvPrefix },
  // "Environment variables are embedded into the build" [S38]
  { id: 'create-react-app', name: 'Create React App', packages: ['react-scripts'], prefixes: ['REACT_APP_'], source: 'S38' },
  // "visible in plain-text in your compiled application" [S39]
  { id: 'expo', name: 'Expo', packages: ['expo'], prefixes: ['EXPO_PUBLIC_'], source: 'S39' },
  // "statically embedded into the client bundle" [S40]
  { id: 'vue-cli', name: 'Vue CLI', packages: ['@vue/cli-service'], prefixes: ['VUE_APP_'], source: 'S40' },
  // $env/static/public: "Only variables with the prefix set by
  // config.kit.env.publicPrefix are exposed", default PUBLIC_ (SvelteKit 2);
  // deprecated in SvelteKit 3, removed in 4. [S41][S42]
  { id: 'sveltekit', name: 'SvelteKit', packages: ['@sveltejs/kit'], prefixes: ['PUBLIC_'], source: 'S41' },
  // "only environment variables prefixed with PUBLIC_ are available in
  // client-side code" [S43]
  { id: 'astro', name: 'Astro', packages: ['astro'], prefixes: ['PUBLIC_'], source: 'S43' },
];

const VITE_CONFIGS = ['vite.config.js', 'vite.config.mjs', 'vite.config.cjs', 'vite.config.ts', 'vite.config.mts', 'vite.config.cts'];

// Vite's envPrefix, read from vite.config.* when it is a string literal or an
// array of them. Returns { prefixes, note }: prefixes is null when the config
// does not set envPrefix (the default applies) or sets it to something that
// is not a literal (then a note says so and the default is used).
function viteEnvPrefix(dir) {
  for (const f of VITE_CONFIGS) {
    const p = join(dir, f);
    if (!existsSync(p)) continue;
    const text = readFileSync(p, 'utf8');
    // envDir moves where Vite reads .env files from. Not followed yet: the
    // env files there are not checked (a known false negative), and a note
    // says so.
    const envDir = /\benvDir\s*:/.test(text) ? `${f} sets envDir; env files outside the project root are not checked yet` : null;
    const at = text.search(/\benvPrefix\s*:/);
    if (at < 0) return { prefixes: null, file: f, note: envDir };
    const rest = text.slice(at).replace(/^envPrefix\s*:\s*/, '');
    const one = rest.match(/^(['"`])([^'"`$]*)\1/);
    const many = rest.match(/^\[\s*((?:(['"`])[^'"`$]*\2\s*,?\s*)+)\]/);
    const values = one ? [one[2]] : many ? [...many[1].matchAll(/(['"`])([^'"`$]*)\1/g)].map((m) => m[2]) : null;
    if (!values) return { prefixes: null, file: f, note: [`${f} sets envPrefix to a value that is not a literal; checked the default VITE_ only`, envDir].filter(Boolean).join('; ') };
    if (values.includes('')) return { prefixes: null, file: f, note: [`${f} sets envPrefix to '', which Vite refuses; checked the default VITE_ only`, envDir].filter(Boolean).join('; ') };
    return { prefixes: values, file: f, note: envDir };
  }
  return { prefixes: null };
}

// Whether `dir` is a project's root: it holds a package.json.
export const isProject = (dir) => existsSync(join(dir, 'package.json'));

// The frameworks a project uses and the public prefixes they expose:
// { frameworks: [{ id, name, prefixes, source }], notes: [], gaps: [] }.
// `label` is how notes name the project: a path relative to the scan root,
// never an absolute one, which would put the owner's home directory in a
// report. A package.json that cannot be read is a gap, not a project with no
// framework: which of its files reach the client is unknown.
export function frameworksOf(dir, label = '.') {
  const at = (f) => (label === '.' ? f : `${label}/${f}`);
  let pkg;
  try {
    pkg = JSON.parse(decode(readFileSync(join(dir, 'package.json')), true));
    if (typeof pkg !== 'object' || pkg === null || Array.isArray(pkg)) throw new Plain('not a JSON object');
  } catch (e) { const gaps = []; stopped(gaps, at('package.json'), e); return { frameworks: [], notes: [], gaps }; }
  const deps = new Set(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((k) => (pkg[k] && typeof pkg[k] === 'object' ? Object.keys(pkg[k]) : [])));
  const notes = [];
  const gaps = [];
  const frameworks = FRAMEWORKS.filter((f) => f.packages.some((p) => deps.has(p))).map((f) => {
    const c = perFile(gaps, at(`${f.id} config`), () => f.config?.(dir), null);
    if (c?.note) notes.push(label === '.' ? c.note : `${label}/${c.note}`);
    return { id: f.id, name: f.name, prefixes: c?.prefixes ?? f.prefixes, source: f.source, ...(c?.prefixes ? { configuredIn: c.file } : {}) };
  });
  return { frameworks, notes, gaps };
}
