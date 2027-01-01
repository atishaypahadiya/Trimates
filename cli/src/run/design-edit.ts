import type { AppSizes } from '../inspectors/types.js';
import { oneLine, secretByAnySpelling } from '../tools/paths.js';

// What a model may write for a design point, judged on the files alone before any VM: markup and style only, no word and no
// code of a page, and no colour, size, space or corner the app does not use already.

export const MAX_FILES = 5;
export const MAX_LINES = 60;

// reason is for the person, retry for the model. Neither holds more than the edit's own values and the code's file names.
export type Refused = { reason: string; retry: string };
type Edit = { changed: string[]; files: string[]; was(file: string): string | undefined; now(file: string): string | undefined; sizes: AppSizes; rule: string };

const STYLE = /\.(?:css|scss|less)$/i;
const MARKUP = /\.(?:html|jsx|tsx|vue|svelte|astro|ejs|hbs|erb|pug)$/i;
const CODE = /\.[jt]s$/i;
const HOLDS_MARKUP = /<\/[a-z][\w-]*\s*>|<[A-Z]\w*[^<>]*\/>/;
const APART = /(?:^|\/)(?:\.[^/]*|node_modules|vendor|dist|build|out|coverage|tests?|__tests__|e2e|cypress)\/|(?:^|\/)\.[^/]*$|\.(?:test|spec|stories|min|d)\.[a-z]+$/i;

const mayChange = (file: string, text: string) => !APART.test(file) && !secretByAnySpelling(file.split('/').pop()!) && (STYLE.test(file) || MARKUP.test(file) || (CODE.test(file) && HOLDS_MARKUP.test(text)));
export const isDesignFile = mayChange;

function linesChanged(was: string, now: string): number {
  let [a, b] = [was.split('\n'), now.split('\n')];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  [a, b] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  if (a.length * b.length > 4_000_000) return a.length + b.length;
  let row = new Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    const next = [0];
    for (let j = 1; j <= b.length; j++) next[j] = x === b[j - 1] ? row[j - 1]! + 1 : Math.max(row[j]!, next[j - 1]!);
    row = next;
  }
  return a.length + b.length - 2 * row[b.length]!;
}

type Part = { kind: string; value: string; label: string };
// whole: the declaration as it is written, which is fine wherever the app has the very same one.
type Use = { whole: string; parts: Part[] };
const never = (label: string): Part => ({ kind: 'never', value: '', label });

const COLOURS = /^(?:color|background(?:-color)?|fill|stroke|caret-color|accent-color|text-decoration-color|(?:border|outline)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-(?:color|width|style))?)$/;
const SPACE = /^(?:margin|padding|inset|scroll-margin|scroll-padding)(?:-.+)?$|^(?:row-|column-|grid-)?gap$|^(?:top|right|bottom|left)$/;
const SIZE = /^(?:min-|max-)?(?:width|height|inline-size|block-size)$|^(?:flex|grid|align|justify|place|overflow|object)(?:-.+)?$|^(?:display|order|position|float|clear|box-sizing|white-space|vertical-align|text-align|text-wrap|word-break|overflow-wrap|text-overflow)$/;
const LAYOUT = /^(?:flex|grid|order)/;
const lengthKind = (prop: string) => {
  if (/radius/.test(prop)) return 'radius';
  if (prop === 'font-size') return 'font';
  if (SPACE.test(prop)) return 'space';
  if (SIZE.test(prop)) return 'size';
  if (/^(?:border|outline)/.test(prop)) return 'border';
  return COLOURS.test(prop) ? 'space' : undefined;
};
const tokenKind = (name: string) => (/radius|round|corner/.test(name) ? 'radius' : /gap|spac|pad|margin|gutter/.test(name) ? 'space' : /font|text/.test(name) ? 'font' : 'any');
const FREE = new Set(['inherit', 'initial', 'unset', 'revert', 'none', 'auto', 'transparent', 'currentcolor', '0']);
const FUNCTIONS = /^(?:var|rgba?|hsla?|calc|min|max|clamp|repeat|minmax|fit-content)$/;

const rounded = (n: number) => String(Math.round(Math.abs(n) * 100) / 100);
function colour(text: string): string {
  const t = text.toLowerCase();
  if (t === 'white' || t === 'black') return t === 'white' ? '#ffffff' : '#000000';
  if (/^#[0-9a-f]{3,4}$/.test(t)) return `#${[...t.slice(1)].map((c) => c + c).join('')}`.replace(/^(#.{6})ff$/, '$1');
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*1(?:\.0+)?\s*)?\)$/.exec(t);
  return rgb ? `#${rgb.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : t.replace(/\s+/g, ' ').replace(/^(#.{6})ff$/, '$1');
}
const length = (kind: string, n: string, unit: string): Part[] => {
  if (Number(n) === 0 || (unit === '%' && Number(n) === 100) || unit === 'fr') return [];
  if (unit !== 'px' && unit !== 'rem') return [{ kind, value: `${rounded(Number(n))}${unit}`, label: `${n}${unit}` }];
  const px = rounded(Number(n) * (unit === 'rem' ? 16 : 1));
  return [{ kind, value: px, label: `${px} px` }];
};

function partsOf(prop: string, value: string): Part[] {
  if (FREE.has(value)) return [];
  const token = /^(?:--|[$@])/.test(prop);
  const kind = token ? tokenKind(prop) : lengthKind(prop);
  if (!kind || [...value.matchAll(/([a-z-]+)\(/g)].some((m) => !FUNCTIONS.test(m[1]!))) return [never(/\s/.test(value) ? prop : value)];
  const parts: Part[] = [];
  let rest = value.replace(/#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\((?![^)]*var)[^)]*\)/g, (c) => (parts.push({ kind: 'colour', value: colour(c), label: c.startsWith('#') ? colour(c) : c }), ' '));
  rest = rest.replace(/var\(\s*(--[\w-]+)|[$@][\w-]+/g, (v, name?: string) => (parts.push({ kind: 'token', value: name ?? v, label: name ? `var(${name})` : v }), ' ('));
  rest = rest.replace(/(?<![\w-])-?(\d*\.?\d+)([a-z]+|%)?/g, (_, n: string, unit?: string) => {
    if (unit) parts.push(...length(kind, n, unit));
    else if (Number(n) && !LAYOUT.test(prop)) parts.push({ kind: `${kind} number`, value: n, label: n });
    return ' ';
  });
  for (const [word] of rest.replace(/[a-z-]+\(/g, '(').matchAll(/[a-z][a-z-]*/g)) if (kind !== 'size' && !FREE.has(word) && !(kind === 'space' && !COLOURS.test(prop))) parts.push({ kind: 'colour', value: colour(word), label: word });
  if (/(?:calc|min|max|clamp)\(/.test(value)) parts.push(never(value));
  return parts;
}

const squeezed = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const declared = (prop: string, value: string): Use => {
  const v = squeezed(value.replace(/!important/gi, ''));
  return { whole: `${prop}:${v}`, parts: partsOf(prop, v) };
};
type Uses = { uses: Use[]; classes: string[]; tokens: string[] };
const none = (): Uses => ({ uses: [], classes: [], tokens: [] });

function inStyle(text: string, out: Uses): void {
  const css = `${text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/#\{([^}]*)\}/g, '$1')};`;
  for (const [, prop, value] of css.matchAll(/([\w$@-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    const name = prop!.startsWith('--') || /^[$@]/.test(prop!) ? prop! : prop!.toLowerCase();
    if (/^(?:--|[$@])/.test(name)) out.tokens.push(name.toLowerCase());
    out.uses.push(declared(name, value!));
  }
  for (const [, name, rest] of css.matchAll(/@([a-z-]+)\b(?!\s*:)([^;{}]*)/gi)) {
    const at = squeezed(`@${name}${rest}`);
    if (/^(?:media|container)$/i.test(name!)) out.uses.push({ whole: at, parts: [...rest!.matchAll(/(\d*\.?\d+)([a-z]+)/g)].flatMap((m) => length('media', m[1]!, m[2]!)) });
    else if (name === 'apply') out.classes.push(...rest!.split(/\s+/).filter((c) => c && c !== '!important'));
    else if (/^(?:include|extend|function|mixin|use|forward|import|font-face|keyframes|property|plugin|theme)$/.test(name!)) out.uses.push({ whole: at, parts: [never(`@${name}`)] });
  }
}

const PREFIX = /^(?:[a-z][\w-]*:)*-?(?:[pm][xytrblse]?|gap(?:-[xy])?|space-[xy]|(?:min-|max-)?[hw]|size|text|bg|border(?:-[xytrbl])?|rounded(?:-[a-z]{1,2})?|flex|grid|items|justify|self|font|leading|inset|top|right|bottom|left)-(.+)$/;
const FREE_CLASS = /^(?:flex|grid|block|inline|inline-block|inline-flex|inline-grid|contents|relative|grow|shrink|grow-0|shrink-0|min-w-0|min-h-0|text-(?:left|center|right|start|end|wrap|balance|pretty)|(?:items|justify|self|content|place|overflow|whitespace|break)-[a-z-]+|flex-(?:1|auto|none|initial|row|col|wrap|nowrap|row-reverse|col-reverse)|-?m[xytrblse]?-auto|[wh]-(?:full|auto|fit|max|min)|[a-z-]+-0)$/;
const isUtility = (c: string) => PREFIX.test(c) || FREE_CLASS.test(c);
const isClassList = (s: string) => {
  const words = s.split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every(isUtility) && words.some((w) => /^(?:\d|\[|px$)/.test(PREFIX.exec(w)?.[1] ?? ''));
};

// The end of a quoted value or a brace, past the tags and braces of a template inside it.
function endOf(text: string, from: number): number {
  const open = text[from]!;
  let depth = 0;
  for (let i = from + 1; i < text.length; i++) {
    const tag = /^(?:<%[\s\S]*?%>|\{%[\s\S]*?%\}|\{\{[\s\S]*?\}\})/.exec(open === '{' ? '' : text.slice(i, i + 2000));
    if (tag) i += tag[0].length - 1;
    else if (open !== '{') {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth = Math.max(0, depth - 1);
      else if (text[i] === open && !depth) return i;
    } else if (/['"`]/.test(text[i]!)) {
      const end = endOf(text, i);
      if (end < 0) return -1;
      i = end;
    } else if (text[i] === '{') depth++;
    else if (text[i] === '}' && depth-- === 0) return i;
  }
  return -1;
}

const TAGS = /<%[=-]?([\s\S]*?)-?%>|\{%([\s\S]*?)%\}|\{\{([\s\S]*?)\}\}|\$?\{([^{}]*)\}/g;
const STRING = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$]|\\.|\$(?!\{))*)`/g;
const HELPERS = /\b(?:cn|clsx|cx|classNames|twMerge)\b/g;

// What is left of code that picks classes once its class names are out: its words and signs, which may not change.
function inExpression(code: string, take: (words: string) => void): string {
  const left = code.replace(STRING, (whole, a?: string, b?: string, c?: string, at = 0) => {
    // A text that something is compared with decides, and is no class.
    if (/[=!]==?\s*$/.test(code.slice(0, at))) return whole;
    take(a ?? b ?? c ?? '');
    return ' ';
  });
  return left.replace(/`([^`]*)`/g, (_, t: string) => inQuotes(t, take)).replace(HELPERS, ' ').replace(/[(),]/g, ' ').trim();
}
function inQuotes(text: string, take: (words: string) => void): string {
  const code: string[] = [];
  take(text.replace(TAGS, (_, ...m) => (code.push(inExpression(m.slice(0, 4).find((x) => x !== undefined) ?? '', take)), ' ')));
  return code.filter(Boolean).join(' ');
}

const UNITLESS = /^(?:flex|flex-grow|flex-shrink|order|opacity|z-index|font-weight|line-height|zoom|grid-row|grid-column)$/;
const ATTRIBUTE = /(?<![\w-])(:|v-bind:|x-bind:)?(class|className|class:list|style)\s*=\s*(?=["'{`])/g;

// The words and the code of a page with everything that only says how it looks taken out, and that, apart.
function split(file: string, text: string, tailwind: boolean): { left: string; found: Uses } {
  const found = none();
  const take = (words: string) => void found.classes.push(...words.split(/\s+/).filter(Boolean));
  if (STYLE.test(file)) {
    inStyle(text, found);
    return { left: '', found };
  }
  let left = '';
  let from = 0;
  const source = CODE.test(file) || /\.[jt]sx$/i.test(file) ? text : text.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, css: string) => (inStyle(css, found), ' '));
  for (const m of source.matchAll(ATTRIBUTE)) {
    const at = m.index + m[0].length;
    if (m.index < from) continue;
    const end = endOf(source, at);
    if (end < 0) continue;
    const inner = source.slice(at + 1, end);
    const code = source[at] === '{' || m[1];
    let kept: string;
    if (m[2] !== 'style') kept = code ? inExpression(inner, take) : inQuotes(inner, take);
    else if (!code) {
      const tags: string[] = [];
      inStyle(inner.replace(TAGS, (t) => (tags.push(t), ' ')), found);
      kept = tags.join(' ');
    } else {
      kept = inner.replace(/(['"]?)([\w-]+)\1\s*:\s*(?:(-?[\d.]+)|'([^'\n]*)'|"([^"\n]*)")\s*(?=[,}]|$)/g, (_, _q, key: string, n?: string, a?: string, b?: string) => {
        const prop = key.startsWith('--') ? key : key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
        found.uses.push(declared(prop, n === undefined ? (a ?? b ?? '') : UNITLESS.test(prop) ? n : `${n}px`));
        return ' ';
      });
      if (/^[\s{},]*$/.test(kept)) kept = '';
    }
    left += `${source.slice(from, m.index)}${kept ? ` ${m[2]} ${kept} ` : ' '}`;
    from = end + 1;
  }
  left += source.slice(from);
  if (tailwind) left = left.replace(STRING, (whole, a?: string, b?: string, c?: string) => ((s) => (isClassList(s) ? (take(s), " '' ") : whole))(a ?? b ?? c ?? ''));
  return { left: left.replace(/<\/?(?:div|span)\s*>/g, ' '), found };
}
const signs = (left: string) => (left.match(/[\p{L}\p{N}_$]+|\S/gu) ?? []).join(' ');

const JOINS = /(?<![\w:-])(?:id|for|htmlFor|aria-labelledby)="[\w -]{1,80}"/g;
const LOADS = /(?:https?:)?\/\/[\w-]+\.[^\s"'()<>]*|url\([^)]*\)|@import[^;\n]*|\bdata:[a-z]+\/[^\s"')]*/gi;
const FIELD_TEXT = /@media\s*\(pointer:\s*coarse\)\s*\{\s*([^{}]+)\{\s*font-size:\s*(?:16px|1rem);?\s*\}\s*\}/g;
const withoutFieldText = (css: string) => css.replace(FIELD_TEXT, (whole, on: string) => (on.split(',').every((s) => /(?:^|[\s>+~])(?:input|select|textarea)(?:[.:#[][^\s>+~]*)?$/.test(s.trim())) ? ' ' : whole));

const variantsOf = (c: string) => c.split(/:(?![^[]*\])/);

class Known {
  private readonly has = new Set<string>();
  constructor(private readonly tailwind: boolean, sizes: AppSizes) {
    for (const [kind, list] of [['size', [...(sizes.buttonHeights ?? []), ...(sizes.fieldHeights ?? [])]], ['font', [...(sizes.textSizes ?? []), ...(sizes.fieldText ?? [])]], ['radius', sizes.corners ?? []]] as const) for (const { value } of list) this.has.add(`${kind} ${rounded(value)}`);
    for (const { value } of sizes.textColours ?? []) this.has.add(`colour ${value.toLowerCase()}`);
  }
  add({ uses, classes, tokens }: Uses) {
    for (const u of uses) {
      this.has.add(`whole ${u.whole}`);
      for (const p of u.parts) if (p.kind !== 'never') this.has.add(`${p.kind} ${p.value}`);
    }
    for (const t of tokens) this.has.add(`token ${t}`);
    for (const c of classes) {
      const variants = variantsOf(c);
      const base = variants.pop()!;
      this.has.add(`class ${base}`);
      for (const v of variants) this.has.add(`variant ${v}`);
      for (const p of this.sized(base)) this.has.add(`${p.kind} ${p.value}`);
    }
  }
  private sized(base: string): Part[] {
    const m = this.tailwind && /^-?(?:([pm][xytrblse]?|gap(?:-[xy])?|space-[xy]|inset(?:-[xy])?|top|right|bottom|left)|(?:min-|max-)?[hw]|size)-(?:(\d+(?:\.\d+)?)|\[(\d*\.?\d+)(px|rem)\])$/.exec(base);
    return m ? length(m[1] ? 'space' : 'size', m[2] ? String(Number(m[2]) * 4) : m[3]!, m[4] ?? 'px') : [];
  }
  private part = (p: Part) => this.has.has(`${p.kind} ${p.value}`) || (p.kind !== 'never' && this.has.has(`any ${p.value}`)) || (p.kind === 'any' && ['size', 'space', 'font', 'radius', 'border'].some((k) => this.has.has(`${k} ${p.value}`)));
  // The first thing in it that the app does not use.
  missing({ uses, classes }: Uses): string | undefined {
    for (const u of uses) {
      if (this.has.has(`whole ${u.whole}`)) continue;
      const p = u.parts.find((x) => !this.part(x));
      if (p) return p.label;
    }
    for (const c of classes) {
      const variants = variantsOf(c);
      const base = variants.pop()!;
      const variant = variants.find((v) => !this.has.has(`variant ${v}`));
      if (variant !== undefined) return `${variant}:`;
      const sized = this.sized(base);
      if (!this.has.has(`class ${base}`) && !(this.tailwind && FREE_CLASS.test(base)) && !(sized.length && sized.every(this.part))) return base;
    }
    return undefined;
  }
}

const KNOWN_MOST = 400_000;
const said = (s: string) => oneLine(s).slice(0, 60);
const refused = (reason: string): Refused => ({ reason, retry: reason.replace('your app', 'the app') });

export function refusedEdit({ changed, files, was, now, sizes, rule }: Edit): Refused | undefined {
  if (changed.length > MAX_FILES) return refused(`it changed ${changed.length} files, and ${MAX_FILES} is the most`);
  let lines = 0;
  for (const file of changed) {
    const [a, b] = [was(file), now(file)];
    if (a === undefined) return refused(`it added ${said(file)}`);
    if (b === undefined) return refused(`it took ${said(file)} away`);
    if (!mayChange(file, a)) return refused(`it changed ${said(file)}, which is no markup or style of a page`);
    lines += linesChanged(a, b);
  }
  if (lines > MAX_LINES) return refused(`it changed ${lines} lines, and ${MAX_LINES} is the most`);

  for (const file of changed) {
    const had = new Set(was(file)!.match(LOADS));
    if (now(file)!.match(LOADS)?.some((l) => !had.has(l))) return refused('it loads something the page did not load');
  }

  const tailwind = files.some((f) => /(?:^|\/)tailwind\.config\.\w+$/.test(f)) || files.some((f) => /(?:^|\/)package\.json$/.test(f) && /"(?:@tailwindcss\/[\w-]+|tailwindcss)"/.test(was(f) ?? ''));
  const edited = changed.map((file) => {
    const before = was(file)!;
    let after = now(file)!;
    if (rule === 'label-loose') after = after.replace(JOINS, (j) => (before.includes(j) ? j : ' '));
    if (rule === 'field-text-phone' && STYLE.test(file)) after = withoutFieldText(after);
    return { before: split(file, before, tailwind), after: split(file, after, tailwind) };
  });
  if (edited.some((e) => signs(e.before.left) !== signs(e.after.left))) return refused('it changed the words or the code of a page, and not only how it looks');

  const known = new Known(tailwind, sizes);
  for (const file of files) {
    if (!STYLE.test(file) && !MARKUP.test(file) && !CODE.test(file)) continue;
    const text = was(file);
    if (text === undefined || text.length > KNOWN_MOST || !mayChange(file, text)) continue;
    known.add(split(file, text, tailwind).found);
    if (STYLE.test(file)) known.add({ ...none(), classes: [...text.matchAll(/\.([a-z_][\w-]*)(?=[^{};]*\{)/gi)].map((m) => m[1]!) });
  }
  for (const { before } of edited) known.add(before.found);
  for (const { after } of edited) {
    const what = known.missing(after.found);
    if (what !== undefined) return refused(`it used ${said(what)}, which your app uses nowhere`);
  }
  return undefined;
}
