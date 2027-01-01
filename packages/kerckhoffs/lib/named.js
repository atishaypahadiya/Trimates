// Files a library loads by what a string says: a folder, a pattern or a path
// given to anything at all. Which libraries do so is not to be known, so any
// string that fits counts. It may name something else, and then a file nobody
// loads keeps its report, which costs less than a folder of routes left out.

import { posix } from 'node:path';

const IMPORTED = /(?:\bfrom|\bimport|\brequire(?:\.resolve)?)\s*\(?\s*(['"`])[^'"`\n]+\1/g;
const STRING = /(['"`])((?:\$\{[^}'"`]*\}|\$(?!\{)|[^'"`\s$])+)\1/g;
const CODE = /\.[cm]?[jt]sx?$/;
// What these name is compiled, linted, tested or watched, and not loaded.
const TOOL = /(?:^|\/)\.?(?:eslint|tailwind|postcss|vitest|jest|playwright|prettier|babel|stylelint|cypress|tsup|uno|lint-?staged)[\w.-]*\.[cm]?[jt]s(?:on)?$/;
const TOOL_JSON = /^(?:package(?:-lock)?|[tj]sconfig[\w.-]*|nest-cli|angular|project|turbo|nx|lerna|biome|nodemon|components|renovate|typedoc|knip|\.\w[\w.-]*)\.json$/;
export const SETTINGS = (name) => name.endsWith('.json') && !TOOL_JSON.test(name) && !TOOL.test(name);
const NOT_LOADED = /(?:^|\s)(?:cd|-C|-w|--?(?:watch(?:-path)?|ext|ignore|prefix|cwd|workspace|filter))[\s=]+\S+/g;

const stem = (f) => f.replace(CODE, '');
const within = (all, part) => all.some((_, i) => part.every((s, k) => all[i + k] === s));

// What one string may load: { dirs, file, tail }, or null.
function meant(words) {
  const parts = words.replace(/\\\\?/g, '/').split('/');
  const from = parts.findLastIndex((p) => p.includes('${') || p === '..') + 1;
  const path = parts.slice(from).filter((p) => p !== '' && p !== '.');
  const glob = path.findIndex((p) => /[*?{[(]/.test(p) && !/^[{[][\w.]+[\]}]/.test(p));
  if (glob < 0) return path.length ? { dirs: path, file: path.length > 1 || CODE.test(path[0]) ? path.map((p, i) => (i === path.length - 1 ? stem(p) : p)) : null } : null;
  if (glob > 0) return { dirs: path.slice(0, glob), file: null, only: path.at(-1) };
  const tail = /\*([\w.-]+)$/.exec(path.at(-1))?.[1];
  return tail ? { dirs: [], file: null, tail: stem(tail) || null } : null;
}

const matches = (pattern, name) => {
  const last = /\*([\w.-]*)$/.exec(pattern)?.[1];
  return last === undefined || !CODE.test(last) || stem(name).endsWith(stem(last));
};

// texts: Map(file -> text) of the code; settings: the texts of the settings
// that stand beside a package.json; packages: the package.jsons, read.
export function namedIn({ texts, settings = [], packages = [] }) {
  const all = new Map();
  const add = (words) => { if (words.length <= 200 && !all.has(words)) all.set(words, meant(words)); };
  const read = (text) => { for (const m of text.matchAll(STRING)) add(m[2]); };
  for (const [file, text] of texts) {
    if (!text || TOOL.test(file)) continue;
    read(text.replace(IMPORTED, ''));
    if (/\bloadServices\s*\(\s*\)/.test(text)) add('./services');
  }
  // A pattern in settings is the whole of what is loaded; one in code may be a part of it.
  const patterns = new Set();
  for (const text of settings) for (const m of (text ?? '').matchAll(STRING)) { const one = meant(m[2]); if (one) patterns.add(one); }
  for (const p of packages) for (const [name, line] of Object.entries(p?.scripts ?? {})) if (/^(?:start|serve|dev|prod)/.test(name)) for (const word of String(line).replace(NOT_LOADED, ' ').split(/[\s'"]+/)) if (word && !word.startsWith('-') && !CODE.test(word)) add(word);
  const loads = [...all.values()].filter(Boolean);
  const kept = new Map();
  return (file) => {
    if (kept.has(file)) return kept.get(file);
    const dirs = posix.dirname(file) === '.' ? [] : posix.dirname(file).split('/');
    const whole = stem(file).split('/');
    const byName = (l) => (l.dirs.length ? within(dirs, l.dirs) : l.tail && stem(file).endsWith(l.tail)) || l.file && whole.length >= l.file.length && l.file.every((s, i) => whole[whole.length - l.file.length + i] === s);
    const is = loads.some(byName) || [...patterns].some((l) => byName(l) && (!l.only || matches(l.only, file)));
    kept.set(file, is);
    return is;
  };
}
