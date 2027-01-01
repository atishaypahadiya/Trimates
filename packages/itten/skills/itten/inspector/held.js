// Whether a design mistake that was mended is back, read from the source: no
// browser, no page. Three checks, each of one file, and for each a state:
//   holds    the file was read, and the mistake is not in it
//   broken   the mistake is in it, with the line where one line has it
//   unsure   anything else, with a word of WHY and, where one place is the
//            cause, its file and line
// places: where the same mistake surely is as well, in a part the app uses.
// A broken that is wrong is worse than an unsure, and a holds that nothing
// read is the worst, so whatever the source leaves open ends as unsure.
//
// Usage: node itten/inspector/held.js <project folder> --locks <list> [--files <list>] --out <dir>
//   --locks   a JSON list of { check, file }
//   --files   a JSON list of the files that may be read; without it, all but what git ignores

import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, posix, resolve } from 'node:path';
import { filesIn } from './app.js';
import { positionOf } from './edits.js';
import { REPORT, toFinding } from './finding.js';
import { attr, classesOf, tagsIn } from './markup.js';
import { openSource } from './source.js';
import { inForce, MAYBE, NO, parts, reaches, statements, weight, winners, YES } from './styles.js';
import { bad, EXIT, exitCode, failureText, inputFolder, inputJSON, outputPath, readArgs, startedAsCommand } from './usage.js';
import { VERSION } from './inspect.js';

export const CHECKS = ['field-text-phone', 'label-loose', 'checkbox-blue'];
export const WHY = {
  unread: 'it was not read',
  gone: 'what mended it is no longer there',
  none: 'nothing it is about was found',
  open: 'a class, a style or an id is worked out as the app runs',
  twin: 'another place has the same mistake',
  elsewhere: 'another file has a say in it',
  unloaded: 'no file names this one',
  kind: 'a part is written in a way that is not read',
  colour: 'the colour is not known as one of the app',
};

const SHEET = /\.(css|scss|less|pcss|postcss)$/, READ = /\.(html?|ejs|erb|hbs|handlebars|mustache|njk|liquid|twig|jinja2?|j2|php|vue|svelte|jsx|tsx|js|ts|mjs)$/;
const FIELD = /^(input|select|textarea)$/, NOT_TEXT = /^(submit|button|reset|image|checkbox|radio|range|file|color|hidden)$/i;
const ZOOMS_UNDER = 16;
const MOST = 400_000;
const blank = (s) => s.replace(/[^\n]/g, ' ');
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const state = (is, more = {}) => ({ state: is, ...more });
export const lineIn = (d) => positionOf(d.text, d.at).line;
const unsure = (why, t) => state('unsure', { why, ...(t ? { at: { file: t.file, line: lineIn(t) } } : {}) });

const placesOf = (list) => ({ places: list.map((t) => ({ file: t.file, line: lineIn(t) })) });
const twins = (list) => ({ ...unsure('twin', list[0]), ...placesOf(list) });

// ------------------------------------------------------------ the project
// The text without its comments, each character still at its place.
function quiet(text, script) {
  const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[\s;{}(),])\/\/[^\n]*/g, (m, a) => a + blank(m.slice(a.length)));
  const t = text.replace(/<!--[\s\S]*?-->|<%#[\s\S]*?%>|\{\{!--[\s\S]*?--\}\}|\{\{--[\s\S]*?--\}\}|\{#(?!if|each|await|key|snippet)[\s\S]*?#\}/g, blank);
  return script ? code(t) : t.replace(/(<script\b[^>]*>)([\s\S]*?)(?=<\/script>)/gi, (_, a, b) => a + code(b));
}

// The files that belong with one: its package, those it names, and all of them where a path leads out of it.
function nearTo(file, names, text) {
  const dirs = names.filter((n) => /(^|\/)package\.json$/.test(n)).map((n) => posix.dirname(n)).map((d) => (d === '.' ? '' : d));
  const within = (d, f) => d === '' || f.startsWith(`${d}/`), home = (f) => dirs.filter((d) => within(d, f)).sort((a, b) => b.length - a.length)[0] ?? '';
  const read = (d) => { try { return JSON.parse(text(d ? `${d}/package.json` : 'package.json') ?? '{}') ?? {}; } catch { return {}; } };
  const leadsOut = (d) => names.some((f) => home(f) === d && /\.(m?[jt]s|[jt]sx|vue|svelte|astro|s?css|less)$/.test(f) && [...(text(f) ?? '').matchAll(/["'`]((?:\.\.\/)+[^"'`\n]*)["'`]/g)].some((m) => !within(d, posix.normalize(posix.join(posix.dirname(f), m[1])))));
  const packs = new Map(dirs.map((d) => [read(d).name, d])), got = new Set([home(file)]);
  for (const d of got) {
    const p = read(d);
    for (const n of Object.keys({ ...p.dependencies, ...p.devDependencies, ...p.peerDependencies })) if (packs.has(n)) got.add(packs.get(n));
    if (d !== '' && leadsOut(d)) return () => true;
  }
  return (f) => got.has(home(f));
}

export function open(root, only = null) {
  const code = openSource(root, { only }), names = only ?? code.all.map((f) => f.file), texts = new Map(code.all.map((f) => [f.file, f.text]));
  const text = (name) => {
    if (!texts.has(name)) {
      let t = null;
      try { const st = lstatSync(join(root, name)); if (st.isFile() && st.size <= MOST) t = readFileSync(join(root, name), 'utf8'); } catch { t = null; }
      texts.set(name, t);
    }
    return texts.get(name);
  };
  const folders = only ? [] : [...new Set(['', ...names.flatMap((n) => n.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/')))])];
  const packs = folders.map((d) => (d ? `${d}/package.json` : 'package.json')).filter((n) => text(n) !== null);
  return { code, names: [...names, ...packs], text, apps: new Map() };
}

export function appOf(project, file) {
  const near = nearTo(file, project.names, project.text), key = project.names.filter(near).join('\n');
  if (!project.apps.has(key)) project.apps.set(key, readApp(project, near));
  return project.apps.get(key);
}

// The parts of a shared folder that this app is offered and never uses: a list hands their file on, and nothing that is
// used says their name. Whatever stands in a file that is asked for in another way counts as used. Answers for a place.
const LISTED = /\bexport\s*(?:\*|(?:type\s*)?\{[^}]*\})\s*(?:as\s+\w+\s*)?from\s*["']([^"']+)["']/g;
const IMPORTED = /\bimport\s*(?:type\s*)?[\w$\s{},*]*?\bfrom\s*["'][^"']*["']/g;
const FROM = /\bfrom\s*["'](\.[^"']*)["']/g;
const WHOLE = /\bimport\s*\(\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']|\brequire\(\s*["']([^"']+)["']/g;
const PART = /^(?:export\s+)?(?:declare\s+|abstract\s+|async\s+)*(?:function\*?|const|let|var|class|enum|interface|type|namespace)\s+([\w$]+)/;
function unusedIn(files) {
  const said = new Map(files.filter((f) => f.script).map((f) => [f.file, quiet(f.text, true)]));
  const stem = (f) => f.replace(/\.[mc]?[jt]sx?$/, ''), named = (find) => new Set([...said].flatMap(([file, t]) => [...t.matchAll(find)].map((m) => stem(posix.normalize(posix.join(posix.dirname(file), m[1] ?? m[2] ?? m[3]))))));
  const listed = named(LISTED), whole = named(WHOLE), asks = new Map();
  for (const [file, t] of said) for (const [, to] of t.matchAll(FROM)) { const g = stem(posix.normalize(posix.join(posix.dirname(file), to))); asks.set(g, [...(asks.get(g) ?? []), stem(file)]); }
  // One that only such files ask for belongs to them.
  for (let n = -1; n !== listed.size;) { n = listed.size; for (const [g, by] of asks) if (by.every((f) => listed.has(f) && f !== g)) listed.add(g); }
  // A list taken whole, and not one name at a time, may hand any of its parts on.
  if ([...said.values()].some((t) => [...t.matchAll(/\*\s*as\s+([\w$]+)\s+from\b/g)].some(([, name]) => new RegExp(`(?<![\\w$.])${escaped(name)}(?![\\w$])(?!\\s*\\.\\s*[\\w$])(?!\\s+from\\b)`).test(t)))) return () => false;
  // A name that only comes in is no use of it, unless it gets another there.
  const passes = (m) => (/[{,]\s*[\w$]+\s+as\s/.test(m) ? m : ' '), words = (t) => new Set(t.replace(LISTED, passes).replace(IMPORTED, passes).match(/[\w$]+/g) ?? []), waiting = [], used = [];
  for (const f of files) {
    const t = said.get(f.file);
    if (!t || !listed.has(stem(f.file)) || whole.has(stem(f.file)) || /\bexport\s+default\b|\bexport\s*\{[^}]*\bdefault\b|\bexports\b/.test(t)) { used.push(words(t ?? f.text)); continue; }
    let at = 0, part = { file: f.file, from: 0, name: null, text: '' };
    const parts = [part];
    for (const line of t.split('\n')) {
      const name = PART.exec(line)?.[1];
      // What stands at the start of a line and is no part is done as the file is read.
      if (name || (/^[\w$([`!+-]/.test(line) && !/^(import|export|from)\b/.test(line) && part.name !== null)) parts.push(part = { file: f.file, from: at, name: name ?? null, text: '' });
      part.text += `${line}\n`;
      at += line.length + 1;
    }
    for (const [i, p] of parts.entries()) if (p.name === null) used.push(words(p.text)); else waiting.push({ ...p, to: parts[i + 1]?.from ?? Infinity });
  }
  const out = new Set(waiting);
  for (let i = 0; i < used.length; i++) for (const p of out) if (used[i].has(p.name)) { out.delete(p); used.push(words(p.text)); }
  return (d) => [...out].some((p) => p.file === d.file && d.at >= p.from && d.at < p.to);
}

const typeOf = (t) => { const type = attr(t, 'type'); return !FIELD.test(t.tag) ? null : t.tag === 'input' && type && !type.code && !type.mixed && NOT_TEXT.test(type.value) ? type.value.toLowerCase() : 'text'; };
// What <% %> holds is a program, and no element stands there.
const insideCode = (s, at) => { const a = s.lastIndexOf('<%', at), b = s.lastIndexOf('%>', at); return a > b && a < at; };
const MADE = /\b(?:createElement|h|jsx|jsxs|_jsx)\(\s*["'](input|select|textarea|label)["']|\bstyled(?:\.(input|select|textarea|label)\b|\(\s*["'](input|select|textarea|label)["'])/g;

// dark: the places that may have a say and cannot be read.
function readApp({ code, names, text }, near) {
  const files = code.all.filter((f) => near(f.file)).map((f) => ({ ...f, script: /\.(m?js|ts|[jt]sx)$/.test(f.file) })), sheets = [], tags = [], dark = [];
  const miss = (f, what, at = 0) => dark.push({ file: f.file, text: f.text, at, what });
  for (const f of files) {
    const own = f.style ? [{ css: f.text, from: 0, lang: extname(f.file).slice(1) }] : [...f.text.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/g)].map((m) => ({ css: m[2], from: m.index + m[0].indexOf('>') + 1, lang: /\blang=["']([\w-]+)/.exec(m[1])?.[1] ?? 'css', scoped: /\bscoped\b/.test(m[1]) || f.file.endsWith('.svelte') }));
    for (const s of own) {
      const got = /^(css|scss|less|pcss|postcss)$/.test(s.lang) ? statements(s.css, /^(scss|less)$/.test(s.lang)) : null;
      if (got) sheets.push({ file: f.file, text: f.text, scoped: !!s.scoped, list: got.map((d) => ({ ...d, file: f.file, text: f.text, at: d.at + s.from, scoped: !!s.scoped })) });
      else miss(f, 'style', s.from);
    }
    if (f.style) continue;
    const said = quiet(f.text, f.script), found = (word) => [...said.matchAll(word)];
    if (!READ.test(f.file)) {
      for (const m of found(/<(input|select|textarea|label)\b/gi)) miss(f, /label/i.test(m[1]) ? 'label' : 'field', m.index);
      if (/\.(pug|haml|slim)$/.test(f.file)) { miss(f, 'field'); miss(f, 'label'); }
      continue;
    }
    const jsx = /\.[jt]sx$/.test(f.file) || (f.script && /\bclassName=|htmlFor=/.test(said));
    const list = tagsIn(said, jsx ? `${f.file}.jsx` : f.file).map((t) => Object.assign(t, { file: f.file, text: f.text, said, kindOfField: typeOf(t) }));
    tags.push(...list);
    for (const word of ['input', 'select', 'textarea', 'label']) {
      const got = new Set(list.filter((t) => t.tag === word).map((t) => t.at)), lost = found(new RegExp(`<${word}(?=[\\s>/])`, 'g')).find((m) => !got.has(m.index) && !insideCode(said, m.index));
      if (lost) miss(f, word === 'label' ? 'label' : 'field', lost.index);
    }
    for (const m of found(MADE)) miss(f, (m[1] ?? m[2] ?? m[3]) === 'label' ? 'label' : 'field', m.index);
  }
  for (const n of names.filter(near)) if (/\.(styl|stylus)$/.test(n)) dark.push({ file: n, text: '', at: 0, what: 'style' });
  for (const n of code.passed.filter(near)) dark.push({ file: n, text: '', at: 0, what: /\.(s?css|sass|less|pcss|postcss)$/.test(n) ? 'style' : 'field' });
  const style = sheets.flatMap((s) => s.list), setting = files.filter((f) => /(^|\/)(tailwind|uno|windi|nuxt|vite|postcss|astro|next|svelte)\.config\.\w+$/.test(f.file));
  const app = { files, sheets, style, tags, dark, names: names.filter(near), text, wind: windOf(files, style, setting), foreign: foreignIn(files), unused: unusedIn(files), calls: new Map(), parts: new Map(), links: new Map(), colours: null };
  app.root = rootSize(app);
  return app;
}

// Whether a style sheet comes in that is not the project's own, which may set anything.
function foreignIn(files) {
  return files.some((f) => [...f.text.matchAll(/<link\b[^>]*>/gi)].some(([l]) => /stylesheet/i.test(l) && /href=["'](https?:)?\/\//i.test(l) && !/fonts\.(googleapis|bunny)|rsms\.me/.test(l))
    || /(?:\bimport\s*(?:[\w{}\s,*]+from\s*)?|@import\s+(?:url\()?|@use\s+)["'](?![./~@$]|https?:\/\/fonts\.|tailwindcss|sass:|tw-animate)[\w@][^"']*\.(s?css|less)["']/.test(f.text)
    || (f.style && /@(import|use|forward)\s+(url\()?["'](?:~|@[\w-]+\/|bootstrap|bulma|foundation)/.test(f.text)));
}

// ----------------------------------------------------------- Tailwind
const SIZES = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, '2xl': 24, '3xl': 30, '4xl': 36, '5xl': 48, '6xl': 60, '7xl': 72, '8xl': 96, '9xl': 128 };
const ENTRY = /@tailwind\s+utilities|@import\s+(url\()?["']tailwindcss/;
const lengthOf = (v) => { const m = /^([\d.]+)(px|rem|em)$/.exec(v ?? ''); return m ? Number(m[1]) * (m[2] === 'px' ? 1 : 16) : null; };
// What stands in the braces after a word of a settings file.
function block(text, word) {
  const m = new RegExp(`\\b${word}\\s*:\\s*\\{`).exec(text);
  if (!m) return null;
  let n = 0;
  for (let i = m.index + m[0].length - 1; i < text.length; i++) if (text[i] === '{') n++; else if (text[i] === '}' && --n === 0) return text.slice(m.index + m[0].length, i);
  return null;
}
function windOf(files, style, setting) {
  const said = setting.map((f) => quiet(f.text, true)).join('\n');
  const four = files.some((f) => /@import\s+(url\()?["']tailwindcss/.test(f.text)), three = files.some((f) => f.style && /@tailwind\s+\w/.test(f.text));
  if (!four && !three && !/tailwindcss/.test(said) && !files.some((f) => /cdn\.tailwindcss\.com|@tailwindcss\/browser/.test(f.text))) return null;
  const sizes = new Map(Object.entries(SIZES).map(([k, v]) => [k, `${v / 16}rem`])), screens = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 };
  const own = block(said, 'fontSize'), named = block(said, 'screens');
  let open = (/\bfontSize\b/.test(said) && own === null) || (/\bscreens\b/.test(said) && named === null);
  for (const entry of parts(own ?? '', ',')) { const m = /^["']?([\w.-]+)["']?\s*:\s*\[?\s*["']([^"']+)["']/.exec(entry); if (m) sizes.set(m[1], m[2]); else open = true; }
  for (const entry of parts(named ?? '', ',')) { const m = /^["']?([\w-]+)["']?\s*:\s*["']([\d.]+)px["']/.exec(entry); if (m) screens[m[1]] = Number(m[2]); else open = true; }
  for (const d of style) {
    const size = /^--text-(\w+)$/.exec(d.prop), wide = /^--breakpoint-([\w-]+)$/.exec(d.prop);
    if (size && d.conds.some((c) => c.startsWith('@theme'))) sizes.set(size[1], d.value);
    if (wide) screens[wide[1]] = lengthOf(d.value) ?? 0;
  }
  return {
    four, sizes, screens, open, said,
    prefixed: /\bprefix\s*:\s*["']\w/.test(said) || files.some((f) => f.style && /@import[^;]*tailwindcss[^;]*prefix\(/.test(f.text)),
    forms: files.some((f) => /@tailwindcss\/forms/.test(f.text)),
    bare: /preflight\s*:\s*false/.test(said),
  };
}
// A utility class taken apart: what it does, and whether what stands before it is in force.
function utility(token, wind, phone) {
  const bits = [], t = token.replace(/^!|!$/g, '');
  let from = 0, n = 0;
  for (let i = 0; i < t.length; i++) { if ('[('.includes(t[i])) n++; else if ('])'.includes(t[i])) n--; else if (t[i] === ':' && n === 0) { bits.push(t.slice(from, i)); from = i + 1; } }
  const on = bits.map((b) => {
    if (/^(file|placeholder|before|after|selection|marker|first-letter|first-line|backdrop|\*|\*\*|print)$/.test(b)) return NO;
    if (!phone) return MAYBE;
    if (/^(any-)?pointer-coarse$/.test(b)) return YES;
    if (/^(any-)?pointer-fine$/.test(b)) return NO;
    const wide = wind.screens[b] ?? lengthOf(/^min-\[(.+)\]$/.exec(b)?.[1]), under = wind.screens[/^max-(.+)$/.exec(b)?.[1]] ?? lengthOf(/^max-\[(.+)\]$/.exec(b)?.[1]);
    if (wide) return inForce([`@media (min-width: ${wide}px)`], true);
    return under ? inForce([`@media (max-width: ${under - 1}px)`], true) : MAYBE;
  });
  return { does: t.slice(from).replace(/^!/, ''), on: on.includes(NO) ? NO : on.includes(MAYBE) ? MAYBE : YES, important: /^!|!$|:!/.test(token), n: bits.length ? 1 : 0 };
}
// The size a utility sets, as it would be written; undefined when it sets none.
function sizeOf(does, app) {
  const { wind } = app, v = /^text-(.+?)(?:\/[\w.[\]()-]+)?$/.exec(does)?.[1];
  if (!v) return undefined;
  const inside = /^\[(?:length:|percentage:)?(.+)\]$/.exec(v)?.[1] ?? /^\((?:length:)?(--[\w-]+)\)$/.exec(v)?.[1];
  if (!inside) return wind.sizes.has(v) ? (wind.open ? '{}' : wind.sizes.get(v)) : undefined;
  if (/^(color:|#|rgb|hsl|okl|color)/.test(inside)) return undefined;
  const held = /^(?:var\()?(--[\w-]+)/.exec(inside)?.[1];
  if (!held || /^[[(]length:/.test(v)) return inside.replaceAll('_', ' ').replace(/^(--[\w-]+)$/, 'var($1)');
  // Without the word length it may as well be a colour.
  const set = app.style.filter((d) => d.prop === held);
  return !set.length ? '{}' : set.every((d) => lengthOf(d.value) === null && !/^(clamp|max|min|calc)\(/.test(d.value)) ? undefined : `var(${held})`;
}

// ------------------------------------------------- what an element comes to
const BROWSER = { stream: 'browser', n: 0 };
// The answers a size can be: ok, small, open when it cannot be read, and around when what stands round the element gives it.
function sizesOf(value, app, seen = new Set()) {
  const v = value.trim().toLowerCase(), put = (x) => new Set([x]), sure = (s, x) => s?.size === 1 && s.has(x);
  if (/^(inherit|unset)$/.test(v)) return put('around');
  if (/^(medium|initial)$/.test(v)) return put(app.over ? 'small' : 'ok');
  if (/^(large|x-large|xx-large|xxx-large)$/.test(v)) return put('ok');
  if (/^(small|x-small|xx-small)$/.test(v)) return put('small');
  const held = /^(?:var\(\s*(--[\w-]+)\s*(?:,[^()]*)?\)|(\$[\w-]+)|(@[\w-]+))$/.exec(value.trim());
  if (held) {
    const name = held[1] ?? held[2] ?? held[3], set = app.style.filter((d) => d.prop === name);
    if (!set.length || seen.has(name)) return put('open');
    return new Set(set.flatMap((d) => [...sizesOf(d.value, app, new Set([...seen, name]))]));
  }
  const fn = /^(max|clamp|min)\((.*)\)$/.exec(v);
  if (fn) {
    const each = parts(fn[2], ',').map((x) => sizesOf(x, app, seen));
    if (fn[1] === 'clamp') return put(sure(each[0], 'ok') ? 'ok' : sure(each[2], 'small') ? 'small' : 'open');
    const [one, every] = fn[1] === 'max' ? ['ok', 'small'] : ['small', 'ok'];
    return put(each.some((s) => sure(s, one)) ? one : each.every((s) => sure(s, every)) ? every : 'open');
  }
  const m = /^([\d.]+)(px|rem|pt)$/.exec(v);
  if (!m || (m[2] === 'rem' && app.root === null)) return put('open');
  return put(Number(m[1]) * { px: 1, rem: app.root, pt: 4 / 3 }[m[2]] >= (app.over ?? ZOOMS_UNDER) - 0.01 ? 'ok' : 'small');
}
// The size in the shorthand for a font.
const fontSize = (v) => (/^(inherit|unset|initial)$/.test(v) ? v : /(?:^|\s)((?:[\d.]+(?:px|rem|em|pt|%)|(?:var|max|min|clamp|calc)\((?:[^()]|\([^()]*\))*\)|(?:x{1,3}-)?(?:small|large)|medium))(?=\s|\/)/.exec(v)?.[1] ?? '{}');
// How much a rem is, or null.
function rootSize(app) {
  const set = app.style.filter((d) => ['font-size', 'font'].includes(d.prop) && d.selectors.some((s) => /^(html|:root)$/.test(s)));
  if (!set.length) return 16;
  const m = set.length === 1 && !set[0].conds.some((c) => !c.startsWith('@layer')) && /^([\d.]+)(px|%|rem|em)$/.exec(set[0].prop === 'font' ? fontSize(set[0].value) : set[0].value);
  return m ? Number(m[1]) * { px: 1, '%': 0.16, rem: 16, em: 16 }[m[2]] : null;
}

const SIZE = {
  props: ['font-size', 'font'], phone: true, says: /\bfont(-size)?\b|@apply|@include|@extend|^[.#]|\btext-/,
  of: (d, app) => sizesOf(d.prop === 'font' ? fontSize(d.value) : d.value, app),
  by: (does, app) => { const v = sizeOf(does, app); return v === undefined ? undefined : sizesOf(v, app); },
};
const ACCENT = {
  props: ['accent-color'], phone: false, says: /accent|@apply|@include|@extend|^[.#]/,
  of: (d, app) => coloursOf(d.value, app),
  by: (does, app) => { const m = /^accent-(.+)$/.exec(does); return m ? windColour(m[1], app) : undefined; },
};
// What makes the browser's own drawing of a checkbox go away.
const DRAWN = {
  props: ['appearance', '-webkit-appearance', 'display', 'opacity', 'clip', 'clip-path'], phone: false, says: /appearance|display|opacity|clip|@apply|@include|@extend|^[.#]/,
  of: (d) => new Set([/^(none|0|rect\(.*|inset\(50%.*)$/.test(d.value) ? 'hidden' : 'shown']),
  by: (does) => (/^(appearance-none|sr-only|hidden|invisible|opacity-0)$/.test(does) ? new Set(['hidden']) : undefined),
};

// What a style brings in by a name: nothing that matters here, or nobody knows.
function named(d, what, app) {
  const body = (sel) => app.style.filter((x) => x.selectors.some(sel) || x.conds.some(sel));
  const quietly = (list) => list.length > 0 && !list.some((x) => what.props.includes(x.prop) || (x.prop === '@' && what.says.test(x.value)));
  const nobody = { got: new Set(['open']), on: MAYBE };
  const put = /^@apply\s+(.+)$/.exec(d.value), inc = /^@include\s+(?:[\w-]+\.)?([\w-]+)/.exec(d.value), ext = /^@extend\s+([.%][\w-]+)/.exec(d.value), less = /^([.#][\w-]+)\s*(\(.*\))?$/.exec(d.value);
  if (put) return put[1].split(/\s+/).flatMap((token) => {
    const u = app.wind && utility(token, app.wind, what.phone), got = u && what.by(u.does, app);
    if (got) return u.on === NO ? [] : [{ got, on: u.on, important: u.important }];
    const own = body((s) => s === `.${token}`);
    return own.length && !quietly(own) ? [nobody] : [];
  });
  const own = inc ? body((s) => new RegExp(`^@mixin\\s+${inc[1]}(?![\\w-])`).test(s)) : ext ? body((s) => s === ext[1]) : less ? body((s) => s.replace(/\(.*/, '') === less[1]) : null;
  return own === null || quietly(own) ? [] : [nobody];
}

// Whether a page that is a whole document of its own can have a sheet on it: not where it names all it loads, and none of
// those is that sheet or brings it in.
export function linked(file, sheet, app) {
  if (file === sheet) return true;
  if (!app.links.has(file)) {
    const t = app.files.find((f) => f.file === file)?.text ?? '', head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(t)?.[1];
    const named = [...(head ?? '').matchAll(/<link\b[^>]*>/gi)].filter(([l]) => /stylesheet/i.test(l)).map(([l]) => /\bhref=["']([^"'?#]+)/i.exec(l)?.[1].split('/').at(-1) ?? '');
    const base = (f) => f.split('/').at(-1), own = named.filter((n) => !/\.min\.css$/.test(n)), found = own.map((n) => app.sheets.filter((s) => base(s.file) === n).map((s) => s.file));
    const more = !head || /<script\b[^>]*\b(?:type=["']module|src=["']\/?src\/)|<%-|\{\{|\{%|%[\w.]+%|@vite|<\?/.test(head) || found.some((f) => !f.length);
    app.links.set(file, more ? null : new Set(found.flat()));
  }
  const on = app.links.get(file);
  if (!on || on.has(sheet)) return true;
  return [...on].some((f) => /@(import|use|forward)\b/.test(app.files.find((x) => x.file === f)?.text ?? ''));
}

// Everything that may give the element this, strongest first.
function given(t, what, app) {
  const was = classesOf(t), own = was.open ? passedIn(t, app) : rooted(t, app), sets = (c) => app.wind && what.by(utility(c, app.wind, what.phone).does, app);
  // A class that is passed in can come beside one of the same kind or, where classes are merged, in its place.
  const turns = own.tokens.some((x) => sets(x.token)) ? [...was.fixed].filter(sets) : [];
  const can = { fixed: new Set([...was.fixed].filter((c) => !turns.includes(c))), may: new Set([...was.may, ...turns, ...own.tokens.map((x) => x.token)]), open: own.open };
  const el = { ...t, can };
  const each = [], { wind } = app, KNOWN = { base: 0, components: 1, utilities: 2 };
  for (const s of app.sheets) {
    if ((s.scoped && s.file !== t.file) || !linked(t.file, s.file, app)) continue;
    const home = !!wind && ENTRY.test(s.text), turn = home ? s.list.find((d) => d.prop === '@' && ENTRY.test(d.value))?.n ?? 0 : 0;
    for (const d of s.list) {
      if (!d.selectors.length || !(what.props.includes(d.prop) || (d.prop === '@' && what.says.test(d.value)))) continue;
      const on = inForce(d.conds, what.phone, wind?.screens);
      if (on === NO) continue;
      const hits = d.selectors.map((sel) => ({ sel, on: reaches(el, sel) })).filter((h) => h.on !== NO);
      if (!hits.length) continue;
      const layer = d.conds.filter((c) => /^@layer\b/.test(c)).map((c) => c.slice(7).trim())[0], known = layer === undefined ? undefined : KNOWN[layer];
      const moved = wind && !wind.four && known !== undefined, rank = layer === undefined || moved ? 3 : known ?? 1;
      const n = moved ? known * 1e6 + (known === 2 ? 0 : d.n) : home ? (d.n > turn ? 3e6 : -1e6) + d.n : d.n;
      for (const h of hits) for (const g of d.prop === '@' ? named(d, what, app) : [{ got: what.of(d, app), on: YES }]) {
        const w = weight(h.sel);
        if (d.scoped) w[1]++;
        each.push({ decl: d, got: g.got, sure: h.on === YES && on === YES && g.on === YES && (layer === undefined || known !== undefined), important: d.important || !!g.important, rank, weight: w, stream: home || moved ? 'wind' : s.file, n });
      }
    }
  }
  const winds = (from, got, sure, n, important = false, token = null) => each.push({ el: from, token, got, sure, important, rank: wind?.four ? 2 : 3, weight: [0, 1, 0], stream: 'wind', n });
  if (wind) for (const [c, sure, from] of [...[...can.fixed].map((c) => [c, true, t]), ...[...was.may, ...turns].map((c) => [c, false, t]), ...own.tokens.map((x) => [x.token, false, x.from])]) {
    const u = utility(c, wind, what.phone), got = what.by(u.does, app);
    if (got && u.on !== NO) winds(from, got, sure && u.on === YES, 2e6 + u.n, u.important, c);
  }
  if (own.open) winds(t, new Set(['open']), false, 2e6);
  for (const from of [t, ...own.from]) for (const s of styledBy(from, what, app)) each.push({ el: from, ...s, sure: s.sure && from === t, important: false, rank: 9, weight: [0, 0, 0], stream: 'style', n: 0 });
  return winners(each);
}

// What the style attribute of an element gives it.
function styledBy(t, what, app) {
  const a = attr(t, 'style'), open = [{ got: new Set(['open']), sure: false }], is = (n) => what.props.includes(n.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));
  if (t.attrs.some((x) => x.name.startsWith('style:') && is(x.name.slice(6)))) return open;
  if (!a) return [];
  if (!a.code) {
    const list = statements(`x{${a.value}}`);
    if (!list) return a.mixed || what.says.test(a.value) ? open : [];
    return list.filter((d) => is(d.prop)).map((d) => ({ got: /<%|\{\{|\$\{/.test(d.value) ? new Set(['open']) : what.of(d, app), sure: true }));
  }
  const body = /^\s*\{([\s\S]*)\}\s*$/.exec(a.value);
  if (!body) return open;
  return parts(body[1], ',').flatMap((e) => {
    const m = /^["']?([\w-]+)["']?\s*:\s*([\s\S]+)$/.exec(e);
    if (e.startsWith('...')) return open;
    if (!m || !is(m[1])) return [];
    const v = /^["'`]([^"'`$]*)["'`]$/.exec(m[2])?.[1] ?? (/^[\d.]+$/.test(m[2]) ? `${m[2]}px` : null);
    return [{ got: v === null ? new Set(['open']) : what.of({ prop: m[1], value: v }, app), sure: true }];
  });
}

// ------------------------------------------------------ a component's callers
const pascal = (s) => s.split(/[^A-Za-z0-9]+/).filter(Boolean).map((x) => x[0].toUpperCase() + x.slice(1)).join('');
const nameOf = (t) => pascal(t.tag.split('.').at(-1));
function callers(t, app) {
  const made = t.kind === 'jsx' ? [...t.said.slice(0, t.at).matchAll(/\b(?:function|const|let|class)\s+([A-Z]\w*)/g)].at(-1)?.[1] : undefined, path = t.file.replace(/\.\w+$/, '').split('/');
  const own = new Set(made ? [made] : [pascal(path.at(-1) === 'index' ? path.at(-2) ?? '' : path.at(-1)), pascal(path.slice(-2).join('-'))]), key = [...own].join();
  if (!app.calls.has(key)) app.calls.set(key, app.tags.filter((x) => /[A-Z-]/.test(x.tag) && own.has(nameOf(x))));
  return app.calls.get(key);
}
const PASSED = /\$\$(?:props|restProps)\.class|\b(?:(?:props|attrs|rest|\$attrs)\.)?(?:className|class|klass)\b(?!\s*[:=(.[])/g;
const fromCalls = (calls, open) => ({ from: calls, open, tokens: calls.flatMap((c) => [...classesOf(c).fixed, ...classesOf(c).may].map((token) => ({ token, from: c }))) });
// The classes that come in from where a part is used. open: some of them cannot be read.
function passedIn(t, app) {
  const attrs = t.attrs.map((a) => (a.name !== 'class' ? a : { ...a, value: a.value.replace(PASSED, "''") })), rest = classesOf({ ...t, attrs, can: undefined }), calls = callers(t, app);
  if (rest.open || !calls.length) return fromCalls([], true);
  return fromCalls(calls, calls.some((c) => classesOf(c).open || (c.loose.includes('...') && !attr(c, 'class'))));
}
// Vue gives the one element at the top of a part the class and the style its user writes.
const atTop = (t) => t.file.endsWith('.vue') && (!t.up || (t.up.tag === 'template' && !t.up.up));
function rooted(t, app) {
  const calls = atTop(t) ? callers(t, app) : [];
  return fromCalls(calls, calls.some((c) => classesOf(c).open));
}

// What an element comes to, each answer with what gives it: [{ is, by }]. bare: the answers where nothing does.
function comesTo(t, what, app, bare) {
  const { out, ended } = given(t, what, app);
  return [...out.flatMap((c) => [...c.got].map((is) => ({ is, by: c }))), ...(ended ? [] : bare(t).map((is) => ({ is, by: BROWSER })))];
}
// The same, where what stands round an element in its file gives it. past: the answers once the file ends.
function goesDown(t, what, app, bare, past) {
  const AROUND = (g) => g.is === 'around';
  const got = comesTo(t, what, app, bare), own = got.filter((g) => !AROUND(g));
  if (own.length === got.length) return got;
  for (let p = t.up; p; p = p.up) {
    const up = comesTo(p, what, app, () => ['around']);
    if (!up.every(AROUND)) return [...own, ...up.filter((g) => !AROUND(g)), ...(up.some(AROUND) ? [{ is: 'open', by: BROWSER }] : [])];
  }
  return [...own, ...past()];
}
const only = (got, is) => got.length > 0 && got.every((g) => g.is === is);
const source = (g) => g.by.decl ?? g.by.el;
const styleLost = (app, what) => app.dark.find((d) => d.what === 'style' && (!d.text || what.says.test(d.text)));

// ------------------------------------------------------- 16 px on a phone
const isField = (t) => t.kindOfField === 'text' && !t.attrs.some((a) => /^(disabled|hidden)$/.test(a.name) && !a.code && !a.mixed);
function fieldSizes(t, app) {
  const bare = (e) => {
    if (app.wind?.prefixed) return ['open'];
    if (app.wind && !app.wind.bare) return [app.wind.forms ? 'ok' : 'around'];
    const can = classesOf(e), own = (c) => app.style.some((d) => d.selectors.some((s) => s.includes(`.${c}`)));
    return [app.foreign || can.open || ![...can.fixed].every(own) ? 'open' : 'small'];
  };
  return goesDown(t, SIZE, app, bare, () => [{ is: 'around', by: BROWSER }]);
}
// The field with the classes it only sometimes has, where one piece of text gives them all: then it does stand so at times.
function atTimes(t, app) {
  const can = classesOf(t), code = t.attrs.filter((a) => a.name === 'class' && a.code).map((a) => a.value).join(' ');
  const one = !can.open && can.may.size > 0 && [...code.matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)].some((m) => { const has = (m[1] ?? m[2]).trim().split(/\s+/); return has.length === can.may.size && has.every((c) => can.may.has(c)); });
  // Used by others, one of them has to ask for it.
  const asks = /([\w$]+)\s*(?:\?|&&)/.exec(code)?.[1], calls = callers(t, app), asked = !calls.length || calls.some((c) => asks && new RegExp(`(?<![\\w-])${escaped(asks)}(?![\\w-])`).test(c.said.slice(c.at, c.end)));
  return one && asked ? { ...t, can: { fixed: new Set([...can.fixed, ...can.may]), may: new Set(), open: false } } : null;
}
function fieldText(file, app) {
  const sheet = SHEET.test(file), each = app.tags.filter((t) => isField(t) && (sheet || t.file === file)).map((t) => ({ t, got: fieldSizes(t, app) }));
  // A page that may not be zoomed does not zoom for a field either.
  const held = app.tags.find((t) => t.tag === 'meta' && /maximum-scale\s*=\s*1(\.0+)?\s*(,|$)|user-scalable\s*=\s*(no|0)/.test(attr(t, 'content')?.value ?? ''));
  const used = (d) => !sheet || !app.unused(d), small = each.filter((e) => only(e.got, 'small') && used(e.t)), here = small.find((e) => e.got.every((g) => source(g)?.file === file));
  const lost = app.dark.find((d) => d.what === 'field' && used(d) && (sheet || d.file === file)) ?? styleLost(app, SIZE);
  if (small.length && held) return unsure('elsewhere', held);
  if (here) return state('broken', { line: Math.min(...here.got.map((g) => lineIn(source(g)))) });
  const mends = each.some((e) => e.got.some((g) => g.is === 'ok' && g.by.decl?.file === file));
  // What is not read of the fields takes nothing from one that is surely small; a style that is not read could mend it.
  const also = mends && !styleLost(app, SIZE) ? each.filter((e) => used(e.t) && (small.includes(e) || ((t) => t && only(fieldSizes(t, app), 'small'))(atTimes(e.t, app)))).map((e) => e.t) : [];
  if (also.length) return twins(also);
  if (small.length) return lost ? unsure('kind', lost) : !sheet ? twins(small.map((e) => e.t)) : state('broken');
  if (lost) return unsure('kind', lost);
  if (!each.length) return unsure('none');
  const open = each.find((e) => used(e.t) && !only(e.got, 'ok') && !(sheet && only(e.got, 'around')));
  if (open) return unsure('open', open.t);
  return mends || each.every((e) => only(e.got, 'ok')) ? state('holds') : unsure('gone');
}

// Every field of the app that is used: whether its text is surely small, what gives it that, and whether it may be larger
// than it has to be, so that a rule for all would take something from it.
export function fieldsOf(app) {
  const over = { ...app, over: ZOOMS_UNDER + 0.02 };
  return app.tags.filter((t) => isField(t) && !app.unused(t)).map((t) => {
    const got = fieldSizes(t, app), at = only(got, 'small') ? null : atTimes(t, app), times = at ? fieldSizes(at, app) : [];
    const small = only(got, 'small') || only(times, 'small'), larger = new Set(fieldSizes(t, over).map((g) => g.is).filter((is) => is !== 'small'));
    return { t, small, by: (only(got, 'small') ? got : times).map((g) => g.by), larger };
  });
}
export const styleUnread = (app) => styleLost(app, SIZE);

// ------------------------------------------------- a label joined to its field
const plainly = (a) => a && !a.code && !a.mixed;
const same = (a, b) => a.value.trim() === b.value.trim() && plainly(a) === plainly(b);
// What may stand between a label's tags and be a field: a part of the app's own, or what is put in there as it runs.
const PUT_IN = /\{\s*(?:(?:props|slots|\$\$slots)\.)?\w*(?:children|field|input|control|slot)\w*\b|\{@(?:render|html)|<slot\b|<%-|<%[^%]*\b(?:include|render|yield)\b|\{\{\{|\{\{\s*>|\{%-?\s*(?:include|block|render)|<\?(?:php)?[^?]*\b(?:include|require)/i;
// A script that gives a label its field as the page runs.
const JOINS = /\.htmlFor\s*=[^=]|setAttribute\(\s*["']for["']/;
const isPart = (t) => /[A-Z-]/.test(t.tag) || /^(slot|component)$/.test(t.tag);
const takesLabel = (t) => FIELD.test(t.tag) && t.kindOfField !== 'hidden';
const within = (t, p) => { for (let u = t.up; u; u = u.up) if (u === p) return true; return p === null; };
// Whether something else names a field: a name of its own, or another label.
function hasName(f, mine) {
  const id = attr(f, 'id'), own = ['aria-label', 'aria-labelledby', 'title'].map((n) => attr(f, n)).some((a) => a && (!plainly(a) || a.value.trim()));
  return own || mine.some((l) => /^(label|(\w+\.)?\w*Label)$/.test(l.tag) && (within(f, l) || (id && attr(l, 'for') && same(attr(l, 'for'), id))));
}
// The one field a loose label is for, as the page's own check takes it (inspector/measures.js): in the nearest of the two
// elements around it that hold any, and named by nothing else. null for none, open where it cannot be told.
function meantBy(l, mine) {
  const unnamed = (f) => !hasName(f, mine), box = (f) => /^(checkbox|radio)$/.test(f.kindOfField);
  const i = mine.indexOf(l), after = mine.slice(i + 1).find((t) => l.close === null || t.at >= l.close), before = mine[i - 1];
  const beside = (t) => t && t.up === l.up && takesLabel(t) && unnamed(t);
  if (beside(after) && !(beside(before) && box(before)) && !/=>|\bfunction\b|\breturn\b/.test(l.said.slice(l.close ?? l.end, after.at))) return after;
  for (let p = l.up, n = 0; n < 2; p = p.up) {
    // Two parts of one file both stand at its top, and on no page together.
    const apart = (t) => p === null && l.kind === 'jsx' && /=>|\bfunction\b|\breturn\b/.test(l.said.slice(Math.min(l.at, t.at), Math.max(l.at, t.at)));
    const here = mine.filter((t) => t !== l && within(t, p) && !apart(t)), fields = here.filter(takesLabel), loose = fields.filter(unnamed);
    if (here.some((t) => isPart(t) && !/Label$/.test(t.tag))) return 'open';
    if (fields.length) return !loose.length ? null : fields.length === 1 ? loose[0] : 'open';
    if (p === null) return null;
    if (!isPart(p) && p.tag !== 'template') n++;
  }
  return null;
}
// joined, loose, open when it cannot be told, other for one that is for no field.
function labelled(l, mine, app) {
  const points = attr(l, 'for'), inside = mine.filter((t) => t.at > l.at && l.close !== null && t.at < l.close);
  if (points) {
    if (plainly(points) && points.value === '') return 'open';
    const to = mine.find((t) => { const id = attr(t, 'id'); return id && same(id, points); });
    if (to) return takesLabel(to) || /^(button|meter|output|progress)$/.test(to.tag) || (isPart(to) && givesId(to, app)) ? 'joined' : 'open';
    if (!plainly(points) || l.tag !== 'label') return 'open';
    const knows = new RegExp(`(?<![\\w-])id\\s*[=:]\\s*["'\`{]*${escaped(points.value)}(?![\\w-])`);
    const field = meantBy(l, mine);
    if (app.files.some((f) => knows.test(f.text) || JOINS.test(f.text)) || !field || field === 'open') return 'open';
    const id = attr(field, 'id');
    return !field.loose.includes('...') && !/\bid\s*=/.test(field.loose) && (!id || plainly(id)) ? 'loose' : 'open';
  }
  if (inside.some(takesLabel)) return 'joined';
  if (l.tag !== 'label' || l.close === null || l.loose || l.attrs.some((a) => a.said === 'v-bind') || inside.some(isPart) || PUT_IN.test(l.said.slice(l.end, l.close))) return 'open';
  if (attr(l, 'id') && app.files.some((f) => /aria-labelledby/i.test(f.text))) return 'open';
  const field = meantBy(l, mine);
  if (!field) return 'other';
  return field === 'open' || field.loose.includes('...') || app.files.some((f) => JOINS.test(f.text)) ? 'open' : 'loose';
}
// Whether a part of the app hands the id it is given to a field.
function givesId(t, app) {
  const name = nameOf(t);
  if (!app.parts.has(name)) {
    const fields = app.tags.filter((x) => takesLabel(x) && callers(x, app).some((c) => nameOf(c) === name));
    app.parts.set(name, fields.length > 0 && fields.every((x) => x.loose.includes('...') || /^(props\.)?id$/.test(attr(x, 'id')?.value.trim() ?? '') || atTop(x)));
  }
  return app.parts.get(name);
}
function labelsIn(file, app) {
  const mine = app.tags.filter((t) => t.file === file);
  return mine.filter((t) => t.tag === 'label' || /^(\w+\.)?\w*Label$/.test(t.tag)).map((l) => ({ l, is: labelled(l, mine, app) }));
}
function labels(file, app) {
  if (!READ.test(file)) return unsure('kind');
  const list = labelsIn(file, app);
  const first = (is) => list.find((x) => x.is === is)?.l, loose = first('loose'), open = first('open'), lost = app.dark.find((d) => d.what === 'label' && d.file === file);
  if (loose) return state('broken', { line: lineIn(loose) });
  if (lost) return unsure('kind', lost);
  if (open) return unsure('open', open);
  if (!first('joined')) return unsure('none');
  const all = looseIn(app);
  return state('holds', all.length ? placesOf(all) : {});
}
export const looseIn = (app) => (app.loose ??= [...new Set(app.tags.filter((t) => t.tag === 'label').map((t) => t.file))].flatMap((f) => labelsIn(f, app)).filter((x) => x.is === 'loose' && !app.unused(x.l)).map((x) => x.l));
export const fieldFor = (l, app) => meantBy(l, app.tags.filter((t) => t.file === l.file));

// ------------------------------------------------ checkboxes in the app's colour
const COLOURS = /#[0-9a-f]{3,6}\b|(?:rgba?|hsla?|oklch|oklab)\([^()]*\)/gi;
// One way to write a colour, so that two ways of writing it are seen as one; null for what is no plain colour.
function colourKey(v) {
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v)?.[1]?.toLowerCase(), n = /^(?:rgba?\(\s*)?(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*(?:[,/]\s*1(?:\.0+)?\s*)?\)?$/.exec(v);
  if (h) return h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  if (n) return n.slice(1).map((x) => Number(x).toString(16).padStart(2, '0')).join('');
  return /^(hsl|oklch|oklab|lab|lch|hwb)a?\([^()]*\)$/i.test(v) ? v.toLowerCase().replace(/\s+/g, ' ') : null;
}
const ownColours = (app) => (app.colours ??= new Set([...app.style.filter((d) => d.prop !== 'accent-color').flatMap((d) => [d.value, ...(d.value.match(COLOURS) ?? [])]), ...(app.wind?.said.match(COLOURS) ?? [])].map(colourKey).filter(Boolean)));
// The answers an accent can be: own, blue for the browser's, colour for one the app is not known to have, around.
function coloursOf(value, app) {
  const v = value.trim(), put = (x) => new Set([x]);
  if (/^(auto|initial|revert|revert-layer)$/i.test(v)) return put('blue');
  if (/^(inherit|unset)$/i.test(v)) return put('around');
  const held = [...v.matchAll(/var\(\s*(--[\w-]+)|(?<![\w-])([$@][\w-]+)|(?:theme|--theme)\(\s*["']?(--[\w-]+|[\w.-]+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  const set = (n) => (/^[-$@]/.test(n) ? app.style.some((d) => d.prop === n && !/^(initial|unset)?$/.test(d.value)) : n.startsWith('color') && windKnows(n.split('.').slice(1).join('-'), app));
  if (held.length) return put(held.every(set) ? 'own' : 'colour');
  const key = colourKey(v);
  return put(key && ownColours(app).has(key) ? 'own' : 'colour');
}
function windKnows(name, app) {
  const word = name.replace(/-\d+$/, '').replace(/[^\w-]/g, '');
  if (!word) return false;
  if (app.style.some((d) => d.prop === `--color-${name}`)) return true;
  const own = block(app.wind?.said ?? '', 'colors');
  if (own && new RegExp(`(?:^|[\\s{,])["']?${word}["']?\\s*:`).test(own)) return true;
  // One of Tailwind's own colours is the app's where the app paints with it.
  const paints = new RegExp(`(?:^|[\\s"'\`:])(?:bg|text|border|ring|fill|from)-${word}-\\d{2,3}\\b`);
  return /^(red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)$/.test(word) && app.files.some((f) => !f.style && paints.test(f.text));
}
function windColour(said, app) {
  const name = said.replace(/\/[\w.[\]%]+$/, ''), inside = /^\[(?:color:)?(.+)\]$/.exec(name)?.[1] ?? /^\((--[\w-]+)\)$/.exec(name)?.[1];
  if (inside) return coloursOf(inside.replaceAll('_', ' ').replace(/^(--[\w-]+)$/, 'var($1)'), app);
  return new Set([name === 'auto' ? 'blue' : windKnows(name, app) ? 'own' : 'colour']);
}
// Whether the browser draws it. The app's own style, or a library's, may draw it instead.
function plainBox(t, app) {
  const { out } = given(t, DRAWN, app), can = classesOf(t);
  if (out.some((c) => c.sure && c.got.has('hidden'))) return NO;
  return out.some((c) => c.got.has('hidden') || c.got.has('open')) || app.wind?.forms || (app.foreign && (can.fixed.size || can.open)) ? MAYBE : YES;
}
const TOP = /^(:root|html|body|\*|:host)$/;
function accent(file, app) {
  const sheet = SHEET.test(file), set = app.style.filter((d) => d.prop === 'accent-color');
  const boxes = app.tags.filter((t) => t.tag === 'input' && /^(checkbox|radio)$/.test(t.kindOfField) && !t.attrs.some((a) => a.name === 'hidden' && plainly(a)) && (sheet || t.file === file)).map((t) => ({ t, plain: plainBox(t, app) })).filter((b) => b.plain !== NO);
  // One set on something else goes down to what stands in it, and what that is, another file may say.
  const strayed = set.some((d) => !d.selectors.some((s) => TOP.test(s) || app.tags.some((t) => t.kindOfField && reaches(t, s) !== NO)));
  const top = () => {
    const { out, ended } = winners(set.flatMap((d) => d.selectors.filter((s) => TOP.test(s)).map((s) => ({ decl: d, got: coloursOf(d.value, app), sure: inForce(d.conds, false) === YES, important: d.important, rank: 3, weight: weight(s), stream: d.file, n: d.n }))));
    return [...out.flatMap((c) => [...c.got].map((is) => ({ is: is === 'around' ? 'blue' : is, by: c }))), ...(ended ? [] : [{ is: 'blue', by: BROWSER }]), ...(strayed ? [{ is: 'open', by: BROWSER }] : [])];
  };
  const each = boxes.map((b) => ({ ...b, got: goesDown(b.t, ACCENT, app, () => ['around'], top) }));
  const lost = app.dark.find((d) => d.what === 'field' && (sheet || d.file === file)) ?? styleLost(app, ACCENT);
  const blue = each.filter((e) => e.plain === YES && only(e.got, 'blue')), here = blue.find((e) => e.got.every((g) => source(g)?.file === file));
  if (here) return state('broken', { line: lineIn(source(here.got[0])) });
  const mends = each.some((e) => e.got.some((g) => g.is === 'own' && source(g)?.file === file));
  if (blue.length && sheet && mends && !styleLost(app, ACCENT)) return twins(blue.map((e) => e.t));
  if (blue.length) return lost ? unsure('kind', lost) : sheet && set.length ? twins(blue.map((e) => e.t)) : state('broken', sheet ? {} : { line: lineIn(blue[0].t) });
  if (lost) return unsure('kind', lost);
  if (!each.length) return unsure('none');
  const strange = each.flatMap((e) => e.got).find((g) => g.is === 'colour'), open = each.find((e) => e.plain !== YES || !only(e.got, 'own'));
  if (strange) return unsure('colour', source(strange));
  return open ? unsure('open', open.t) : state('holds');
}

// ------------------------------------------------------------------ the lock
// Whether any file of the app names a sheet, so that it can come to a page.
function loaded(file, app) {
  const base = file.split('/').at(-1).replace(/^_/, ''), stem = base.replace(/\.\w+$/, '');
  const by = new RegExp(`(?<![\\w-])_?${escaped(base)}(?![\\w-])|["'/]_?${escaped(stem)}["']`);
  const settings = /(^|\/)(package|angular|project|composer|manifest)\.json$|\.(ya?ml|toml|cjs|mts|cts|sh)$|(^|\/)(Makefile|Dockerfile)$/;
  return app.files.some((f) => f.file !== file && by.test(quiet(f.text, f.script || f.style))) || app.names.some((n) => settings.test(n) && by.test(app.text(n) ?? ''));
}

export function heldIn(project, { check, file }) {
  if (!CHECKS.includes(check) || !project.code.file(file)) return unsure('unread');
  if (!SHEET.test(file) && !READ.test(file)) return unsure('kind');
  const app = appOf(project, file);
  if (check === 'label-loose') return labels(file, app);
  if (app.dark.some((d) => d.file === file && d.what === 'style')) return unsure('kind');
  if (SHEET.test(file) && !loaded(file, app)) return unsure('unloaded');
  return check === 'field-text-phone' ? fieldText(file, app) : accent(file, app);
}

const SAID = { 'field-text-phone': 'The text of a field is under 16 px on a phone again, so an iPhone zooms the page in.', 'label-loose': 'A label is joined to no field again.', 'checkbox-blue': 'Checkboxes turn the browser\'s blue again.' };
const unreadNamed = (n, shut) => { const first = shut.slice(0, 3), more = n - first.length; return !first.length ? `${n} of the project's files` : more ? `${first.join(', ')} and ${more} more` : first.length > 1 ? `${first.slice(0, -1).join(', ')} and ${first.at(-1)}` : first[0]; };
export function held(root, locks, files = null) {
  const started = new Date().toISOString(), project = open(root, files), { unread, shut } = project.code;
  // A style in a file that was not opened could mend a place of a check of style.
  const blind = unread > shut.length || shut.some((f) => /\.(s?css|sass|less|pcss|postcss|styl|stylus)$/.test(f));
  const each = locks.map(({ check, file }) => { const l = { check, file, ...heldIn(project, { check, file }) }; if (blind && check !== 'label-loose') delete l.places; return l; });
  const findings = each.filter((l) => l.state === 'broken').map((l, n) => ({
    ...toFinding({ id: `i${String(n + 1).padStart(3, '0')}`, fingerprint: `${l.check}|held|${l.file}`, check: l.check, severity: 'warning', message: SAID[l.check], count: 1, rule: 'The app\'s own measures' }),
    where: { locations: [{ file: l.file, line: l.line ?? 1 }] },
  }));
  return { schema: REPORT, specialist: 'itten', version: VERSION, status: unread ? 'partial' : 'complete', ...(unread ? { reason: `${unreadNamed(unread, shut)} could not be read` } : {}), subject: 'source', started, findings, itten: { held: each } };
}

const CLI = {
  name: 'held.js',
  usage: 'node itten/inspector/held.js <project folder> --locks <list> [--files <list>] --out <dir>',
  positional: [1, 1],
  flags: { locks: 'value', files: 'value', out: 'value' },
};
if (startedAsCommand(import.meta.url)) {
  const args = readArgs(process.argv.slice(2), CLI), [root] = args._;
  if (!args.locks) bad(CLI, '--locks is missing');
  inputFolder(CLI, 'the project', root);
  const locks = inputJSON(CLI, '--locks', args.locks), isLock = (l) => l && CHECKS.includes(l.check) && typeof l.file === 'string' && !l.file.startsWith('/') && !l.file.split('/').includes('..');
  if (!Array.isArray(locks) || !locks.every(isLock)) bad(CLI, `--locks ${args.locks} is not a list of checks, each with its file`);
  const out = resolve(args.out ?? 'itten-held'), files = filesIn(CLI, args.files);
  outputPath(CLI, '--out', out);
  let report;
  try { report = held(resolve(root), locks, files); } catch (e) { console.error(failureText(CLI, e)); process.exit(EXIT.internal); }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  for (const l of report.itten.held) console.log(`${l.file}: ${l.check} ${l.state === 'broken' ? `is back${l.line ? `, line ${l.line}` : ''}` : l.state === 'holds' ? 'holds' : `could not be told: ${WHY[l.why]}${l.at ? ` (${l.at.file}:${l.at.line})` : ''}`}`);
  process.exit(exitCode(report.status, report.findings.length));
}
