import type { AppSizes } from '../inspectors/types.js';
import { oneLine, secretByAnySpelling } from '../tools/paths.js';
import { classMoved, type Piece, readPage, readStyle, samePage, type Style } from './design-read.js';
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

// A class can be what the code finds a thing by: giving or taking it changes what the page does.
const LOOKED_FOR = /(?:querySelector(?:All)?|closest|matches|getElementsByClassName|contains|hasClass|find|on|is|\$)\(\s*(?:['"`][^'"`\n]*['"`]\s*,\s*)?['"`]([^'"`\n]+)['"`]/g;
function hooksIn(text: string, into: Set<string>): void {
  for (const m of text.matchAll(LOOKED_FOR)) for (const name of m[1]!.match(/[\w-]+/g) ?? []) into.add(name);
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
  const edited: { before: Uses; after: Uses }[] = [];
  const pages: [Piece[], Piece[]][] = [];
  for (const file of changed) {
    const forFields = (css: string) => (rule === 'field-text-phone' ? withoutFieldText(css) : css);
    const [a, b] = [was(file)!, now(file)!];
    if (STYLE.test(file)) {
      const [before, after] = [a, b].map((t) => styleOf(file, forFields(t)));
      if (before!.bad || after!.bad || JSON.stringify(before!.unknown) !== JSON.stringify(after!.unknown)) return refused(`it changed ${said(file)} in a way Trimates could not check`);
      edited.push({ before: before!.found, after: after!.found });
      continue;
    }
    const [before, after] = [a, b].map((t) => readPage(file, t, tailwind ? isClassList : undefined));
    if (!before || !after || !samePage(before.pieces, after.pieces, rule === 'label-loose')) return refused('it changed the words or the code of a page, and not only how it looks');
    edited.push({ before: before.found, after: after.found });
    pages.push([before.pieces, after.pieces]);
  }

  const known = new Known(tailwind, sizes);
  const hooks = new Set<string>();
  for (const file of files) {
    if (!STYLE.test(file) && !MARKUP.test(file) && !CODE.test(file)) continue;
    const text = was(file);
    if (text !== undefined && !STYLE.test(file)) hooksIn(text, hooks);
    if (text === undefined || text.length > KNOWN_MOST || !mayChange(file, text)) continue;
    known.add(STYLE.test(file) ? styleOf(file, text).found : (readPage(file, text, tailwind ? isClassList : undefined)?.found ?? none()));
    if (STYLE.test(file)) known.add({ ...none(), classes: [...text.matchAll(/\.([a-z_][\w-]*)(?=[^{};]*\{)/gi)].map((m) => m[1]!) });
  }
  const looked = (c: string) => hooks.has(c) || /^js-/.test(c);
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
