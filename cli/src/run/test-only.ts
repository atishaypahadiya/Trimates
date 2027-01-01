import { posix } from 'node:path';
import type { Files } from './shipped-settings.js';

const SOURCE = /\.[cm]?[jt]sx?$/i;
const TEST_FILE = /(?:^|\/)(?:__tests__|__mocks__|e2e|cypress|playwright)\/|\.(?:test|spec|stories|d)\.[cm]?[jt]sx?$/i;
const TESTS = /(?:^|\/)tests?\//i;
// An app about tests serves these by where they stand, and nothing brings them in.
const SERVED = /(?:^|\/)(?:pages|routes)\/(?:.+\/)?tests?\/|(?:^|\/)app\/(?:.+\/)?tests?\/(?:.+\/)?(?:page|route|layout|template|default|loading|error)\.[jt]sx?$/i;
export const TEST_CONFIG = /(?:^|\/)(?:jest|vitest|playwright|cypress|karma)\.(?:config|preset|workspace)\.[cm]?[jt]s$/i;
export const isTest = (f: string): boolean => TEST_FILE.test(f) || TEST_CONFIG.test(f) || (TESTS.test(f) && !SERVED.test(f));

// What a test runner is given as its own. A file a test imports is what it tests, and may be a page that only its folder
// makes one, so an import says nothing here.
const LINE = /@(?:jest|vitest)-environment\s+(\S{1,300})/g;
const KEY = /\b(?:testEnvironment|environment|setupFiles(?:AfterEnv)?|globalSetup|globalTeardown)\b['"]?\s*:\s*(\[[^\]]{0,2000}\]|['"`][^'"`\n]{1,300}['"`])/g;
const givenIn = (f: string, text: string): string[] => [...[...text.matchAll(LINE)].map((m) => m[1]!), ...(TEST_CONFIG.test(f) ? [...text.matchAll(KEY)].flatMap((m) => [...m[1]!.matchAll(/['"`]([^'"`\n]{1,300})['"`]/g)].map((q) => q[1]!)) : [])].filter((n) => /^(?:<rootDir>|\.{1,2})?\/|\.[cm]?[jt]s$/.test(n));
const SAYS_NOTHING = /\.(?:png|jpe?g|gif|webp|avif|ico|icns|svg|woff2?|ttf|otf|eot|mp[34]|webm|wav|mov|pdf|md|markdown)$/i;
const stemOf = (f: string) => posix.basename(f).replace(SOURCE, '');

// import(s) hidden from a compiler in a function of its own, which is then given names written out.
const HIDDEN = /(export\s+)?\bconst\s+([\w$]+)(?:\s*:[^=\n]+)?\s*=\s*new\s+Function\(\s*(['"])([\w$]+)\3\s*,\s*(['"])return\s+import\(\s*\4\s*\);?\5\s*\)/g;
// What is loaded by a name made at run time, or by the folder it stands in, cannot be told from its text. A method may be
// called import, and a require made by createRequire is read as any other when it has that name.
const LOADS = String.raw`(?<![.\w$])(?<!\b(?:async|public|private|protected|static|function|get|set)\s+)(?:import|require)\s*\(\s*(?:\/\*[\s\S]{0,200}?\*\/\s*)?`;
const COMPUTED = new RegExp([
  String.raw`${LOADS}(?!['"\`)\s]|\/\*)`,
  String.raw`${LOADS}(?:\`[^\`]*\$\{|(?:'[^'\n]*'|"[^"\n]*")\s*\+)`,
  String.raw`\bimport\.meta\.glob|\brequire\.context|\bauto_?load|\bjiti\b`,
  String.raw`(?<!\b(?:const|let|var)\s+require\s*=\s*(?:module\.)?)\bcreateRequire\s*\(`,
].join('|'), 'i');
const computes = (text: string): boolean => {
  let left = text;
  for (const m of text.matchAll(HIDDEN)) {
    const name = m[2]!.replace(/\$/g, '\\$');
    const uses = [...text.matchAll(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'g'))].length - 1;
    const written = [...text.matchAll(new RegExp(`(?<![\\w$.])${name}\\(\\s*(['"])[^'"\\n]+\\1\\s*\\)`, 'g'))].length;
    if (!m[1] && uses === written) left = left.replace(m[0], '');
  }
  return COMPUTED.test(left);
};

const known = new WeakMap<Files, Set<string>>();
// The files that only the project's tests lead to, as an environment of Jest that stands beside the app's code: a test or
// its configuration gives it to the runner, no other file does, and the app loads nothing whose name cannot be read. What could not be
// read counts as loading it.
export function testOnly(files: Files): Set<string> {
  const had = known.get(files);
  if (had) return had;
  const out = new Set<string>();
  known.set(files, out);
  const code = files.files.filter((f) => SOURCE.test(f));
  const tests = code.filter(isTest);
  files.load?.(tests);
  const led = new Set(tests.flatMap((f) => givenIn(f, files.read(f) ?? '').map(stemOf)));
  const asked = code.filter((f) => !isTest(f) && led.has(stemOf(f)));
  if (!asked.length) return out;
  const rest = files.files.filter((f) => !isTest(f) && !SAYS_NOTHING.test(f));
  files.load?.(rest);
  const named = new Set<string>();
  const stems = [...new Set(asked.map(stemOf))].map((s) => [s, new RegExp(`(?<![\\w-])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`)] as const);
  for (const f of rest) {
    const text = files.read(f);
    if (text === undefined || (SOURCE.test(f) && computes(text))) return out;
    for (const [s, re] of stems) if (stemOf(f) !== s && re.test(text)) named.add(s);
  }
  for (const f of asked) if (!named.has(stemOf(f))) out.add(f);
  return out;
}
