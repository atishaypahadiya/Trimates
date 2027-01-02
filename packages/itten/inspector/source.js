// Where a class list, a CSS rule or a token of the page is written in the
// project, read as text: nothing of the project runs, and what a build wrote
// is passed over, since an edit there is lost with the next build.

import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openMarkup } from './markup.js';

const STYLE = new Set(['.css', '.scss', '.sass', '.less', '.pcss', '.postcss']);
const MARKUP = new Set(['.html', '.htm', '.ejs', '.erb', '.hbs', '.handlebars', '.mustache', '.vue', '.svelte', '.astro', '.jsx', '.tsx', '.js', '.ts', '.mjs', '.php', '.twig', '.njk', '.liquid', '.jinja', '.jinja2', '.j2', '.pug', '.haml', '.slim', '.py', '.rb', '.ex', '.heex', '.templ', '.gohtml', '.tmpl', '.cshtml', '.razor']);
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', '__tests__', 'target']);
const MOST = 400_000;

const passed = (name) => name.startsWith('.') || SKIP.has(name);
const written = (name) => (STYLE.has(extname(name)) || MARKUP.has(extname(name))) && !/\.(min|test|spec|stories|d)\.\w+$/.test(name);
const wanted = (file) => { const parts = file.split('/'); return !parts.some((p) => p === '' || passed(p)) && written(parts.at(-1)); };

function* walk(dir, shut) {
  let list;
  try { list = readdirSync(dir, { withFileTypes: true }); } catch { shut(); return; }
  for (const e of list.sort((a, b) => a.name.localeCompare(b.name))) {
    if (passed(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, shut);
    else if (e.isFile() && written(e.name)) yield p;
  }
}

const built = (text) => /^\s*\/\*!? ?tailwindcss v/.test(text) || /sourceMappingURL=/.test(text) || text.split('\n', 200).some((l) => l.length > 5000);
const lineOf = (text, at) => { let n = 1; for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) n++; return n; };
const blank = (m) => m.replace(/[^\n]/g, ' ');

// The declarations of a style sheet, each under its whole selector. Nesting is joined as Sass and CSS join it.
export function declarations(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:("'])\/\/[^\n]*/g, (m, a) => a + ' '.repeat(m.length - a.length));
  const out = [], stack = [];
  let from = 0, depth = 0;
  const selector = () => stack.filter((s) => !s.startsWith('@') || /^@(theme|utility)\b/.test(s)).reduce((up, s) => (s.includes('&') ? s.replace(/&/g, up) : up ? `${up} ${s}` : s), '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth > 0) continue;
    else if (c === '{') { stack.push(text.slice(from, i).trim().replace(/\s+/g, ' ')); from = i + 1; }
    else if (c === ';' || c === '}') {
      const said = text.slice(from, i), m = /^\s*(--[\w-]+|[a-z-]+)\s*:\s*([\s\S]*\S)/.exec(said);
      const at = from + said.search(/\S/);
      if (m) out.push({ selector: selector(), ...(stack.some((s) => /^@media\s+(only\s+)?print\b[^,]*$/i.test(s)) ? { print: true } : {}), prop: m[1], value: m[2], at, to: at + said.trim().length });
      else if (/^\s*@apply\s/.test(said)) out.push({ selector: selector(), prop: '@apply', value: said.trim().slice(7), at, to: at + said.trim().length });
      if (c === '}') stack.pop();
      from = i + 1;
    }
  }
  return out;
}

// A comment on the line, or alone on the line above it, long enough to give a reason and not only a name.
export function reasonAt(text, line) {
  const lines = text.split('\n');
  const words = (s) => (/eslint|prettier|@ts-|stylelint/.test(s) ? 0 : (s.match(/[\p{L}\p{N}'’-]+/gu) || []).length + (s.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu) || []).length / 2);
  const COMMENT = /\/\*([\s\S]*?)\*\/|(?:^|\s)\/\/(.*)$|<!--([\s\S]*?)-->|<%#(.*?)%>/;
  const own = COMMENT.exec(lines[line - 1] ?? ''), above = (lines[line - 2] ?? '').trim();
  if (own && words(own.slice(1).join(' ')) >= 4) return true;
  return /^(\/\*|\/\/|<!--|\{\/\*|<%#|\*)/.test(above) && words(above) >= 4;
}

// Which of the files git leaves alone. Where git cannot say, as where it may not be started, any of them may be one that
// was never meant to be read, so none is.
function kept(root, names) {
  const r = spawnSync('git', ['-C', root, 'check-ignore', '--stdin'], { input: names.join('\n'), encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
  if (r.status === 128 && /not a git repository/.test(r.stderr)) return names;
  if (r.status !== 0 && r.status !== 1) return [];
  const ignored = new Set(r.stdout.split('\n'));
  return names.filter((n) => !ignored.has(n));
}

// only: the files that may be read, from the root, for a caller that knows them; else all but what git ignores.
// unread: how many files and folders could not be read, so that a place written in one of them may be missed; shut: those of them known by name.
export function openSource(root, { only = null } = {}) {
  const files = [];
  const passed = [], shut = [];
  let unread = 0;
  const names = only ? only.filter((n) => wanted(n)) : kept(root, [...walk(root, () => unread++)].map((p) => relative(root, p).split('\\').join('/')));
  for (const file of names) {
    let text;
    try {
      const p = join(root, file), st = lstatSync(p);
      if (!st.isFile()) continue;
      if (st.size > MOST) { passed.push(file); continue; }
      text = readFileSync(p, 'utf8');
    } catch { unread++; shut.push(file); continue; }
    if (!built(text)) files.push({ file, text, style: STYLE.has(extname(file)) });
  }

  const styles = files.flatMap(({ file, text, style }) => {
    const parts = style ? [{ css: text, from: 0 }] : [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => ({ css: m[1], from: m.index + m[0].indexOf('>') + 1 }));
    return parts.flatMap(({ css, from }) => declarations(css).map((d) => ({ ...d, file, text, at: d.at + from })));
  });
  const placed = (d) => { const line = lineOf(d.text, d.at); return { file: d.file, line, reason: reasonAt(d.text, line) }; };

  // Every quoted text that may hold a class list, by the classes in it. What a template works out is left out of it.
  const holding = new Map(), filesWith = new Map();
  for (const { file, text, style } of files) {
    if (style) continue;
    for (const q of [/"((?:[^"\\]|\\.)*)"/g, /'((?:[^'\\\n]|\\.)*)'/g, /`((?:[^`\\]|\\.)*)`/g]) {
      for (const m of text.matchAll(q)) {
        if (m[1].length > 2000) continue;
        const tokens = [...new Set(m[1].replace(/\$\{[^}]*\}|<%[\s\S]*?%>|\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g, ' ').split(/\s+/).filter(Boolean))];
        if (!tokens.length || tokens.length > 80 || !tokens.every((t) => /^[^"'`{}<>;=?]+$/.test(t))) continue;
        const l = { file, text, at: m.index, end: m.index + m[0].length, tokens };
        const whole = [...tokens].sort().join(' ');
        if (!filesWith.has(whole)) filesWith.set(whole, new Set());
        filesWith.get(whole).add(file);
        for (const t of tokens) { if (!holding.has(t)) holding.set(t, []); holding.get(t).push(l); }
      }
    }
  }

  // Which files a page was made from, told by the class lists and ids that only one file holds.
  const shownBy = new Map();
  const markup = openMarkup(files, (page) => shownBy.get(page) ?? new Map());
  const made = (page) => { const all = page === undefined ? [...shownBy.values()] : [shownBy.get(page) ?? new Map()]; return (file) => all.reduce((n, m) => n + (m.get(file) ?? 0), 0); };

  // Whether two class lists are two answers to one question, as the sizes of a component are: `small ? 'h-9' : 'h-12'`.
  const NAMED = /(?:^|[\s{,('"])(xs|sm|md|lg|xl|\dxl|small|medium|large|default|base|normal|regular|compact|dense|mini|tiny|big)['"]?\s*:\s*$/i;
  const either = (a, b) => {
    if (a.file !== b.file || a.at === b.at) return false;
    if (a.at > b.at) [a, b] = [b, a];
    const between = a.text.slice(a.end, b.at).replace(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g, '""');
    if (!/^[\s\w$.,:?!=&|()[\]"-]*$/.test(between)) return false;
    if (/^\s*:/.test(between) || /^\s+if\b.*\belse\s*$/.test(between)) return true;
    const [first, second] = [a, b].map((l) => l.text.slice(Math.max(0, l.at - 60), l.at));
    return /^\s*[,\]]/.test(between) && ((NAMED.test(first) && /:\s*$/.test(second)) || (NAMED.test(second) && /:\s*$/.test(first)) || (/&&\s*$/.test(first) && /&&\s*$/.test(second)));
  };

  // The style file a build starts from, which holds what the app adds to its utility classes.
  const entries = files.filter((f) => f.style && /@tailwind\s+utilities|@import\s+(url\()?['"]tailwindcss/.test(f.text));
  const shared = (a, b) => { const [x, y] = [a.split('/'), b.split('/')]; let n = 0; while (n < x.length - 1 && x[n] === y[n]) n++; return n; };

  const BASE = /^(:root|:host|html|@theme.*)$/;
  const clean = (s) => s.replace(/\[data-v-[\w-]+\]/g, '').replace(/\s+/g, ' ').trim();
  return {
    files: files.length,
    unread,
    shut,
    // Those too large to be read.
    passed,
    all: files,
    file: (name) => files.find((f) => f.file === name) ?? null,
    // With several apps in one project, the one nearest to the files asked about. Null when two are as near.
    entry(near = []) {
      const got = entries.map((f) => ({ f, n: Math.max(0, ...near.map((x) => shared(f.file, x))) })).sort((a, b) => b.n - a.n);
      return got.length && (got.length === 1 || got[0].n > got[1].n) ? got[0].f : null;
    },
    see(page, lists, ids = []) {
      const on = shownBy.get(page) ?? new Map();
      shownBy.set(page, on);
      for (const whole of new Set([...lists.map((l) => [...new Set(l.split(' '))].sort().join(' ')), ...ids])) {
        const held = filesWith.get(whole);
        if (held?.size === 1) { const [file] = held; on.set(file, (on.get(file) ?? 0) + 1); }
      }
    },
    // The rule with this selector that sets the property, or that brings it in with @apply.
    rule(selector, props) {
      const want = clean(selector).split(/\s*,\s*/);
      const own = styles.filter((d) => clean(d.selector).split(/\s*,\s*/).some((s) => want.includes(s)));
      const d = own.findLast((x) => props.includes(x.prop)) ?? own.findLast((x) => x.prop === '@apply');
      return d ? { ...placed(d), decl: d } : null;
    },
    // Where a custom property gets its value, through the ones it is made of. Null when themes give it several.
    token(name) {
      let at = null;
      for (let hops = 0; hops < 5; hops++) {
        const set = styles.filter((d) => d.prop === name);
        const base = set.length > 1 ? set.filter((d) => BASE.test(d.selector.split(',')[0].trim())) : set;
        if (base.length !== 1) return at;
        at = { name, value: base[0].value, themes: set.length, ...placed(base[0]), decl: base[0] };
        const next = /var\(\s*(--[\w-]+)/.exec(base[0].value);
        if (!next) return at;
        name = next[1];
      }
      return at;
    },
    // Every place that takes its colour from a custom property: by name, through another, or by a utility class made of it.
    reach(name) {
      const names = new Set([name]), called = new Set();
      for (let grew = true; grew;) {
        const n = names.size;
        for (const d of styles) if (/^--/.test(d.prop) && [...names].some((x) => new RegExp(`var\\(\\s*${x}\\b(?!-)`).test(d.value))) names.add(d.prop);
        grew = names.size > n;
      }
      const uses = [...names].map((x) => `(?:var\\(\\s*${x}|\\(\\s*['"]${x.slice(2)}['"])(?![\\w-])`).join('|');
      for (const x of names) called.add(x.replace(/^--(color-|c-)?/, ''));
      for (const f of files) if (!f.style) for (const m of f.text.matchAll(new RegExp(`([\\w-]+)['"]?\\s*:\\s*(?:\\{\\s*DEFAULT\\s*:\\s*)?[^,\\n{}:]*(?:${uses})`, 'g'))) called.add(m[1]);
      const made = new RegExp(`(?:^|:)!?(?:text|bg|border(?:-[trblxy])?|ring|fill|stroke|from|via|to|divide|outline|decoration|placeholder|accent|caret|shadow)-(?:${[...called].map((x) => x.replace(/[^\w-]/g, '')).join('|')})(?:/[\\w.[\\]%]+)?!?$`);
      const places = new Set([...holding].filter(([t]) => made.test(t)).flatMap(([, ls]) => ls));
      return [...places, ...styles.filter((d) => !names.has(d.prop) && new RegExp(uses).test(d.value))];
    },
    holding: (token) => holding.get(token) ?? [],
    uses: (pattern) => [...holding.keys()].some((t) => pattern.test(t)),
    // Whether the app's own build makes its utility classes from the code, so that a class need not be in use to exist.
    made: entries.length > 0,
    markup,
    at: ({ file, text }, at) => { const { line, reason } = placed({ file, text, at }); return { file, line, reason }; },
    // The custom properties the page's root has, those that a theme changes among them.
    roots: () => styles.filter((d) => /^--/.test(d.prop) && d.selector.split(',').some((s) => /^(:root|html)$/.test(s.trim()))),
    // The other steps of the scale a custom property is one of: --gray-300 and --gray-500 for --gray-400.
    steps(name) {
      const stem = /^(--.*?-)\d+$/.exec(name)?.[1];
      return stem ? [...new Set(styles.filter((d) => d.prop !== name && d.prop.startsWith(stem) && /^\d+$/.test(d.prop.slice(stem.length))).map((d) => d.prop))].map((p) => this.token(p)).filter(Boolean) : [];
    },
    shows: (page, file) => made(page)(file) > 0,
    // All the values a custom property has, each with the theme that gives it. print: on paper only.
    values: (name) => styles.filter((d) => d.prop === name).map(({ selector, value, print }) => ({ selector, value, print: !!print })),
    // How often a class list is written out just so, wherever it is.
    copies(l) { return this.alike(l).length; },
    alike: (l) => (holding.get(l.tokens[0]) ?? []).filter((x) => x.tokens.length === l.tokens.length && x.tokens.every((t) => l.tokens.includes(t))),
    // Whether the first's class was chosen in the same component that gives the second its own.
    option(a, b) {
      const one = a.token && b.token ? this.classes(a.classes, a.token, a.page)?.spot : null, has = new Set(b.classes.split(' '));
      return !!one && (holding.get(b.token) ?? []).some((l) => l.tokens.every((t) => has.has(t)) && either(one, l));
    },
    // The text in the code that holds a class of an element and nothing the element does not have. places: how many
    // hold as much of it, so more than one means the class list is written out again and again. Of those, the ones in
    // the files the page was made from; else in the files of any page read; else all. A page that is written once for each
    // language is in no one file, so there a list that is the element's own goes before a shorter one of another page.
    classes(list, token = null, page = undefined) {
      const has = new Set(list.split(' ').filter(Boolean));
      const near = token ? holding.get(token) ?? [] : [...new Set([...has].flatMap((t) => holding.get(t) ?? []))];
      const fit = near.filter((l) => l.tokens.every((t) => has.has(t)) && (l.tokens.length > 1 || has.size === 1 || token));
      if (!fit.length) return null;
      const longest = (ls) => { const most = Math.max(...ls.map((l) => l.tokens.length)); return ls.filter((l) => l.tokens.length === most); };
      const [here, read] = [made(page), made()].map((of) => longest(fit.filter((l) => of(l.file) && l.tokens.length > 1)).sort((a, b) => of(b.file) - of(a.file)));
      const own = fit.filter((l) => l.tokens.length === has.size);
      const shown = here.length ? here : own.length && read[0]?.tokens.length !== has.size ? own : read.length ? read : longest(fit);
      const sites = shown.map((l) => { const { file, line } = placed(l); return { file, line }; });
      // sure: no other text in the whole project holds as much of it, so this is the place, whatever page it is on.
      return { ...placed(shown[0]), places: sites.length, sites, spot: shown[0], sure: longest(fit).length === 1 };
    },
  };
}
