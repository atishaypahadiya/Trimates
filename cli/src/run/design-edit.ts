import type { AppSizes, OpenWork, ToldEdit } from '../inspectors/types.js';
import { oneLine, secretByAnySpelling } from '../tools/paths.js';
import { codeParser } from './code-parser.js';
import { classMoved, findsBy, type Page, readPage, readStyle, samePage, type Style } from './design-read.js';
import { length, type Part, rounded, type Uses } from './design-values.js';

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

const none = (): Uses => ({ uses: [], classes: [], tokens: [] });
const styleOf = (file: string, text: string): Style => readStyle(text, none(), { nested: !/\.css$/i.test(file) });

const PREFIX = /^(?:[a-z][\w-]*:)*-?(?:[pm][xytrblse]?|gap(?:-[xy])?|space-[xy]|(?:min-|max-)?[hw]|size|text|bg|border(?:-[xytrbl])?|rounded(?:-[a-z]{1,2})?|flex|grid|items|justify|self|font|leading|inset|top|right|bottom|left)-(.+)$/;
const FREE_CLASS = /^(?:flex|grid|block|inline|inline-block|inline-flex|inline-grid|contents|relative|grow|shrink|grow-0|shrink-0|min-w-0|min-h-0|text-(?:left|center|right|start|end|wrap|balance|pretty)|(?:items|justify|self|content|place|overflow|whitespace|break)-[a-z-]+|flex-(?:1|auto|none|initial|row|col|wrap|nowrap|row-reverse|col-reverse)|-?m[xytrblse]?-auto|[wh]-(?:full|auto|fit|max|min)|[a-z-]+-0)$/;
const isUtility = (c: string) => PREFIX.test(c) || FREE_CLASS.test(c);
const isClassList = (s: string) => {
  const words = s.split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every(isUtility) && words.some((w) => /^(?:\d|\[|px$)/.test(PREFIX.exec(w)?.[1] ?? ''));
};

const LOADS = /(?:https?:)?\/\/[\w-]+\.[^\s"'()<>]*|url\([^)]*\)|@import[^;\n]*|\bdata:[a-z]+\/[^\s"')]*/gi;
const FIELD_TEXT = /@media\s*\(pointer:\s*coarse\)\s*\{\s*([\w\s.#:>+~*,[\]="-]+)\{\s*font-size:\s*(?:16px|1rem);?\s*\}\s*\}/g;
const withoutFieldText = (css: string) => css.replace(FIELD_TEXT, (whole, on: string) => (on.split(',').every((s) => /(?:^|[\s>+~])(?:input|select|textarea)(?:[.:#[][^\s>+~]*)?$/.test(s.trim())) ? ' ' : whole));

const variantsOf = (c: string) => c.split(/:(?![^[]*\])/);

// What gives a button without an outline one that nobody sees.
const CLEAR_BORDER = new Set(['border', 'border-transparent']);

class Known {
  private readonly has = new Set<string>();
  constructor(private readonly tailwind: boolean, sizes: AppSizes, private readonly clearBorder: boolean) {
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
      if (!this.has.has(`class ${base}`) && !(this.tailwind && (FREE_CLASS.test(base) || (this.clearBorder && CLEAR_BORDER.has(base)))) && !(sized.length && sized.every(this.part))) return base;
    }
    return undefined;
  }
}

const SCRIPT = /\.[cm]?[jt]sx?$/i;
const UNREAD = (file: string) => `it changed ${said(file)} in a way Trimates could not check`;

const KNOWN_MOST = 400_000;
const said = (s: string) => oneLine(s).slice(0, 60);
const refused = (reason: string): Refused => ({ reason, retry: reason.replace('your app', 'the app') });

// What an edit did, where it is one change in one line: the part that is another, out to the ends of its declaration or tag.
export function inOneLine(file: string, before: string, after: string): ToldEdit | undefined {
  const [a, b] = [before.split('\n'), after.split('\n')];
  const other = a.flatMap((l, i) => (l === b[i] ? [] : [i]));
  if (a.length !== b.length || other.length !== 1) return undefined;
  const at = other[0]!;
  const [from, to] = [a[at]!, b[at]!];
  const ends = /[;{}<>]/;
  let [start, last] = [0, 0];
  while (start < Math.min(from.length, to.length) && from[start] === to[start]) start++;
  while (last < Math.min(from.length, to.length) - start && from.at(-1 - last) === to.at(-1 - last)) last++;
  while (start > 0 && !ends.test(from[start - 1]!)) start--;
  while (last > 0 && !ends.test(from.at(-last)!)) last--;
  const part = (s: string) => s.slice(start, s.length - last).trim();
  return { file, line: at + 1, from: part(from), to: part(to) };
}

// Whether any edit could join this point's labels to their fields: that is checked in JSX alone, and the point is gone
// only when every label is joined. A label whose place is not known can be in any JSX with a label.
export function mayJoin(work: OpenWork, { files, read }: { files: readonly string[]; read: (file: string) => string | undefined }): boolean {
  return work.spots.every((s) => (s.file ? SCRIPT.test(s.file) : files.some((f) => SCRIPT.test(f) && /<label\b/i.test(read(f) ?? ''))));
}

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
  const edited: { before: Uses; after: Uses }[] = [];
  const pages: [Page, Page][] = [];
  const ts = codeParser();
  const isList = tailwind ? isClassList : undefined;
  const joining = rule === 'label-loose';
  const read = (file: string) => STYLE.test(file) || MARKUP.test(file) || SCRIPT.test(file);
  const free = (id: string) => {
    const word = new RegExp(`(?<![\\w-])${id}(?![\\w-])`);
    return !files.some((f) => read(f) && word.test(was(f) ?? ''));
  };
  for (const file of changed) {
    const forFields = (css: string) => (rule === 'field-text-phone' ? withoutFieldText(css) : css);
    const [a, b] = [was(file)!, now(file)!];
    if (STYLE.test(file)) {
      const [before, after] = [a, b].map((t) => styleOf(file, forFields(t)));
      if (before!.bad || after!.bad || JSON.stringify(before!.unknown) !== JSON.stringify(after!.unknown)) return { ...refused(UNREAD(file)), retry: `${UNREAD(file)}: it can read no change to a comment, an at-rule or a selector with an escape in it. A class can be added at its place instead` };
      edited.push({ before: before!.found, after: after!.found });
      continue;
    }
    const [before, after] = [a, b].map((t) => readPage(file, t, ts, isList, joining));
    if (!before || !after) return refused(UNREAD(file));
    if (!samePage(before, after, free)) return refused(before.parsed ? 'it changed the words or the code of a page, and not only how it looks' : `it changed more of ${said(file)} than names in a plain class, and Trimates can check no more of such a file`);
    edited.push({ before: before.found, after: after.found });
    pages.push([before, after]);
  }

  const clearBorder = rule === 'button-border';
  const known = new Known(tailwind, sizes, clearBorder);
  // A class can be what the code finds a thing by: giving or taking it changes what the page does.
  const hooks = new Set<string>();
  const found = new Set<string>();
  for (const file of files) {
    if (!read(file)) continue;
    const text = was(file);
    if (text === undefined) continue;
    const mine = mayChange(file, text);
    const page = STYLE.test(file) || text.length > KNOWN_MOST ? undefined : readPage(file, text, ts, isList);
    if (!STYLE.test(file)) for (const w of page ? page.looked : (text.match(/[\w-]+/g) ?? [])) hooks.add(w);
    if (clearBorder && !STYLE.test(file)) for (const c of CLEAR_BORDER) if (findsBy(text, c)) found.add(c);
    if (!mine || text.length > KNOWN_MOST) continue;
    if (page) known.add(page.found);
    if (!STYLE.test(file)) continue;
    known.add(styleOf(file, text).found);
    known.add({ ...none(), classes: [...text.matchAll(/\.([a-z_][\w-]*)(?=[^{};]*\{)/gi)].map((m) => m[1]!) });
  }
  const looked = (c: string) => (clearBorder && CLEAR_BORDER.has(c) ? found : hooks).has(c) || /^js-/.test(c);
  for (const [before, after] of pages) {
    const moved = classMoved(before, after, looked);
    if (moved !== undefined) return refused(`it changed where the class ${said(moved)} stands, which the code of your app looks for`);
  }
  for (const { before } of edited) known.add(before);
  for (const { after } of edited) {
    const what = known.missing(after);
    if (what !== undefined) return refused(`it used ${said(what)}, which your app uses nowhere`);
  }
  return undefined;
}
