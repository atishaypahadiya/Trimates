import type { Node, Parser } from './code-parser.js';
import { declared, lengthsIn, type Uses } from './design-values.js';

// A file of a page, read so that two versions of it can be held against each other: the few places that only say how the
// page looks are taken out, each with what it uses, and all the rest must be the same to the letter, line breaks too. In
// code those places come from its syntax tree. No parser that ships reads the other languages of pages, so there it is
// only the names in a class that is there already, in a tag with nothing but plain quoted values.

const GONE = '\u0000';

// unknown: every comment, and every statement that is neither a plain rule, a declaration nor a query, as written.
export type Style = { unknown: string[]; found: Uses; bad?: true };
const SELECTOR = /^[\w\s.#:>+~*,()[\]="'&|^$%-]+$/;
const QUERY = /^@(?:media|container)\b[\w\s():,.-]*$/i;
const DECLARATION = /^((?:--|[$@])?[a-zA-Z_-][\w-]*)\s*:\s*([^{}\\`<]+)$/;

// inline: the value of a style attribute, where declarations stand in no rule. nested: the language has // comments.
export function readStyle(text: string, found: Uses, { inline = false, nested = false } = {}): Style {
  const unknown: string[] = [];
  let depth = 0;
  let parens = 0;
  let start = '';
  const take = (pattern: RegExp, at: number) => {
    pattern.lastIndex = at;
    return pattern.exec(text)?.[0];
  };
  const statement = (said: string) => {
    const s = said.trim();
    if (!s) return;
    const apply = /^@apply\s+([\w\s:.\/[\]%#!-]+)$/.exec(s);
    if (apply) return void found.classes.push(...apply[1]!.split(/\s+/).filter((c) => c && c !== '!important'));
    const d = DECLARATION.exec(s);
    const own = d && /^(?:--|[$@])/.test(d[1]!);
    if (!d || d[2]!.includes('//') || (!inline && !depth && !own) || /^@(?:media|container|import|charset|use|forward|include|extend|plugin)$/i.test(d[1]!)) return void unknown.push(s);
    if (own) found.tokens.push(d[1]!.toLowerCase());
    found.uses.push(declared(own ? d[1]! : d[1]!.toLowerCase(), d[2]!));
  };
  const head = (said: string) => {
    const s = said.trim();
    if (QUERY.test(s)) found.uses.push({ whole: s.replace(/\s+/g, ' ').toLowerCase(), parts: lengthsIn(s) });
    else if (!SELECTOR.test(s)) unknown.push(`${s} {`);
  };
  for (let i = 0; i < text.length; ) {
    const comment = take(/\/\*[\s\S]*?\*\//y, i) ?? (nested ? take(/\/\/[^\n]*/y, i) : undefined);
    if (comment !== undefined) {
      unknown.push(comment);
      i += comment.length;
      start += ' ';
      continue;
    }
    const whole = take(/url\(\s*(?!["'\s])[^)]*\)|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|[#@]\{[^{}]*\}/iy, i);
    if (whole !== undefined) {
      start += whole;
      i += whole.length;
      continue;
    }
    const c = text[i++]!;
    if (c === '"' || c === "'" || (c === '/' && text[i] === '*') || c === GONE) return { unknown, found, bad: true };
    if (c === '(') parens++;
    else if (c === ')') parens--;
    if (!/[;{}]/.test(c)) {
      start += c;
      continue;
    }
    if (parens) return { unknown, found, bad: true };
    if (c === '{') {
      head(start);
      depth++;
    } else {
      statement(start);
      if (c === '}' && --depth < 0) return { unknown, found, bad: true };
    }
    start = '';
  }
  statement(start);
  return { unknown, found, ...(depth || parens ? { bad: true as const } : {}) };
}

// Nothing in one of these can end the text, the tag or the comment it stands in, whatever language it is read as.
const plain = (s: string) => /^[\w:./[\]()%#,&~+*=!@ -]*$/.test(s) && !/\/\/|\/\*|\*\//.test(s);
const plainStyle = (s: string) => /^[\w #%.,()+*/:;!-]*$/.test(s) && !/\/\/|\/\*|\*\//.test(s);
const wordsOf = (s: string) => s.match(/[\w-]+/g) ?? [];
const classesOf = (s: string) => s.split(/\s+/).filter(Boolean);

// left: the file without what only says how it looks. things: the classes of each thing of the page, in order.
// looked: every word the code could find a thing of the page by. joins: what joins a label to its field, with the thing it is on.
type Join = { on: string; id?: string; for?: string };
export type Page = { left: string; found: Uses; things: string[][]; looked: string[]; joins: Join[]; parsed: boolean };
type Slot = { from: number; to: number; put: string };
const empty = (): Uses => ({ uses: [], classes: [], tokens: [] });
function without(text: string, slots: Slot[]): string {
  let out = '';
  let at = 0;
  for (const s of slots.sort((a, b) => a.from - b.from)) {
    out += text.slice(at, s.from) + s.put;
    at = s.to;
  }
  return out + text.slice(at);
}

const TAG = /<[a-zA-Z][\w-]*((?:\s+[a-zA-Z_@:.-][\w@:.-]*(?:="[^"<>{}`$%\\]*"|='[^'<>{}`$%\\]*')?)*)\s*\/?>/g;
// The names in each plain class of text, where its whole tag is plain too. hidden: where a tag is none of the page's.
function plainClasses(text: string, hidden: (at: number) => boolean): { from: number; to: number; classes: string[] }[] {
  const out: { from: number; to: number; classes: string[] }[] = [];
  for (const m of text.matchAll(TAG)) {
    if (!m[1] || hidden(m.index)) continue;
    const first = m.index + m[0].indexOf(m[1]);
    const classes = [...m[1].matchAll(/\s+([\w@:.-]+)(?:=(["'])(.*?)\2)?/gs)].filter((a) => a[1] === 'class' && a[2]);
    const [only] = classes;
    if (classes.length !== 1 || !only || !plain(only[3]!)) continue;
    const to = first + only.index + only[0].length - 1;
    out.push({ from: to - only[3]!.length, to, classes: classesOf(only[3]!) });
  }
  return out;
}

const APART = /<!--[\s\S]*?(?:-->|$)|<%[\s\S]*?(?:%>|$)|\{\{[\s\S]*?(?:\}\}|$)|\{%[\s\S]*?(?:%\}|$)|<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
function readMarkup(file: string, text: string): Page {
  const apart = /\.pug$/i.test(file) ? [[0, text.length] as const] : [...text.matchAll(APART)].map((m) => [m.index, m.index + m[0].length] as const);
  const front = /\.astro$/i.test(file) ? /^---\r?\n[\s\S]*?\n---/.exec(text)?.[0].length : undefined;
  if (front) apart.push([0, front]);
  const places = plainClasses(text, (at) => apart.some(([a, b]) => at >= a && at < b));
  const slots = places.map(({ from, to }) => ({ from, to, put: GONE }));
  const found = { ...empty(), classes: places.flatMap((p) => p.classes) };
  // All but the names of tags and the words a reader sees: what code of the page is cannot be told for certain.
  let code = without(text, slots);
  if (!/\.pug$/i.test(file)) code = code.replace(/>[^<>{}"'`]*(?=<\/?[a-zA-Z])/g, '>').replace(/<\/?[a-zA-Z][\w-]*/g, ' ');
  return { left: without(text, slots), found, things: places.map((p) => p.classes), looked: wordsOf(code), joins: [], parsed: false };
}

const UNITLESS = /^(?:flex|flex-grow|flex-shrink|order|opacity|z-index|font-weight|line-height|zoom|grid-row|grid-column)$/;
const HELPERS = new Set(['cn', 'clsx', 'cx', 'classNames', 'twMerge']);
const FIELDS = new Set(['input', 'select', 'textarea']);

// undefined: the parser could not read all of it, so nobody can say what a change in it does.
function readCode(file: string, text: string, ts: Parser, isList: ((s: string) => boolean) | undefined, joining: boolean): Page | undefined {
  const K = ts.SyntaxKind;
  const ext = /\.([cm]?[jt]sx?)$/i.exec(file)![1]!.toLowerCase();
  const src = ts.createSourceFile(`page.${ext}`, text, 99, true, ext === 'tsx' ? 4 : ext.endsWith('ts') ? 3 : 2);
  if (!Array.isArray(src.parseDiagnostics) || src.parseDiagnostics.length) return undefined;
  const found = empty();
  const things: string[][] = [];
  const looked: string[] = [];
  const joins: Join[] = [];
  const slots: Slot[] = [];
  const mine = new Set<Node>();
  const child = (n: Node, name: string) => n[name] as Node | undefined;
  const list = (n: Node, name: string) => [...((n[name] as Iterable<Node> | undefined) ?? [])];
  const nameOf = (n: Node | undefined) => (n ? n.getText(src) : '');
  const insideOf = (n: Node): [number, number] => [n.getStart(src) + 1, n.end - (n.kind === K.TemplateHead || n.kind === K.TemplateMiddle ? 2 : 1)];
  const isText = (n: Node) => n.kind === K.StringLiteral || n.kind === K.NoSubstitutionTemplateLiteral;
  const isPiece = (n: Node) => n.kind === K.TemplateHead || n.kind === K.TemplateMiddle || n.kind === K.TemplateTail;
  const named = (n: Node, into: string[]) => {
    const [from, to] = insideOf(n);
    const s = text.slice(from, to);
    if (!plain(s)) return;
    mine.add(n);
    into.push(...classesOf(s));
    slots.push({ from, to, put: GONE });
  };
  // The texts that an expression for a class can come to. One that is compared, joined or given to any other call is code.
  const names = (n: Node | undefined, into: string[], helped = false): void => {
    if (!n) return;
    if (isText(n)) named(n, into);
    else if (n.kind === K.TemplateExpression) {
      named(child(n, 'head')!, into);
      for (const span of list(n, 'templateSpans')) {
        names(child(span, 'expression'), into);
        named(child(span, 'literal')!, into);
      }
    } else if (n.kind === K.ParenthesizedExpression) names(child(n, 'expression'), into, helped);
    else if (n.kind === K.ConditionalExpression) for (const k of ['whenTrue', 'whenFalse']) names(child(n, k), into, helped);
    else if (n.kind === K.BinaryExpression) {
      const sign = child(n, 'operatorToken')!.kind;
      if (sign === K.AmpersandAmpersandToken || sign === K.BarBarToken || sign === K.QuestionQuestionToken) names(child(n, 'right'), into, helped);
    } else if (n.kind === K.CallExpression && HELPERS.has(nameOf(child(n, 'expression')))) for (const a of list(n, 'arguments')) names(a, into, true);
    else if (helped && n.kind === K.ArrayLiteralExpression) for (const e of list(n, 'elements')) names(e, into, true);
    else if (helped && n.kind === K.ObjectLiteralExpression) for (const p of list(n, 'properties')) if (p.kind === K.PropertyAssignment && child(p, 'name')!.kind === K.StringLiteral) named(child(p, 'name')!, into);
  };
  const styles = (n: Node | undefined): Uses['uses'] | undefined => {
    if (!n || n.kind !== K.ObjectLiteralExpression) return undefined;
    const uses: Uses['uses'] = [];
    for (const p of list(n, 'properties')) {
      const [key, value] = [child(p, 'name'), child(p, 'initializer')];
      if (p.kind !== K.PropertyAssignment || !key || !value || (key.kind !== K.Identifier && key.kind !== K.StringLiteral)) return undefined;
      const prop = key.text!.startsWith('--') ? key.text! : key.text!.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      const said = text.slice(value.getStart(src), value.end);
      const number = /^-?\d*\.?\d+$/.test(said);
      if (!number && !(value.kind === K.StringLiteral && plainStyle(said.slice(1, -1)))) return undefined;
      uses.push(declared(prop, number ? (UNITLESS.test(prop) ? said : `${said}px`) : said.slice(1, -1)));
    }
    // A comment in it is the code's.
    return /\/\/|\/\*/.test(text.slice(n.getStart(src), n.end)) ? undefined : uses;
  };
  // One that holds nothing but looks may come and go as a whole, with the plain space before it.
  const whole = (a: Node) => {
    if (/\S/.test(text.slice(a.pos, a.getStart(src)))) return false;
    slots.push({ from: a.pos, to: a.end, put: '' });
    return true;
  };
  const thing = (n: Node) => {
    const classes: string[] = [];
    things.push(classes);
    const on = nameOf(child(n, 'tagName'));
    const join: Join = { on };
    joins.push(join);
    const all = list(child(n, 'attributes')!, 'properties');
    const keyOf = (a: Node) => (a.kind === K.JsxAttribute ? nameOf(child(a, 'name')).replace(/^className$/, 'class').replace(/^htmlFor$/, 'for') : '');
    for (const a of all) {
      const [key, value] = [keyOf(a), child(a, 'initializer')];
      if (!value || !/^(?:class|style|id|for)$/.test(key) || all.filter((x) => keyOf(x) === key).length > 1) continue;
      const given = value.kind === K.StringLiteral ? text.slice(...insideOf(value)) : undefined;
      if (key === 'id' || key === 'for') {
        if (given === undefined) continue;
        join[key] = given;
        const fits = key === 'for' ? on === 'label' : FIELDS.has(on);
        if (joining && fits && /^[\w-]{1,80}$/.test(given) && whole(a)) mine.add(value);
        continue;
      }
      const inner = value.kind === K.JsxExpression ? child(value, 'expression') : undefined;
      if (key === 'class') {
        if (given === undefined) names(inner, classes);
        else if (plain(given)) {
          mine.add(value);
          classes.push(...classesOf(given));
          if (!whole(a)) slots.push({ from: insideOf(value)[0], to: insideOf(value)[1], put: GONE });
        }
        continue;
      }
      const own = empty();
      const read = given !== undefined && plainStyle(given) ? readStyle(given, own, { inline: true }) : undefined;
      const uses = given === undefined ? styles(inner) : read && !read.bad && !read.unknown.length ? own.uses : undefined;
      if (uses && whole(a)) {
        mine.add(value);
        found.uses.push(...uses);
      }
    }
    found.classes.push(...classes);
  };
  // A list of utility classes that code holds by itself, as the variants of a component do.
  const holds = new Set([K.PropertyAssignment, K.ArrayLiteralExpression, K.ConditionalExpression, K.VariableDeclaration, K.ReturnStatement]);
  const held = (n: Node) => {
    const up = n.parent;
    if (!isList || !up || !isText(n) || !isList(text.slice(...insideOf(n))) || !holds.has(up.kind)) return false;
    return !['name', 'condition', 'type'].some((k) => up[k] === n);
  };
  const walk = (n: Node): void => {
    if (n.kind === K.JsxOpeningElement || n.kind === K.JsxSelfClosingElement) thing(n);
    if (n.kind === K.ImportDeclaration || n.kind === K.ExportDeclaration) return;
    // A style that is taken out as a whole holds nothing more to read.
    if (mine.has(n)) return;
    if (held(n)) {
      const classes: string[] = [];
      named(n, classes);
      things.push(classes);
      joins.push({ on: '' });
      found.classes.push(...classes);
      if (mine.has(n)) return;
    }
    if (isText(n) || isPiece(n)) {
      const [from, to] = insideOf(n);
      const said = text.slice(from, to);
      // Markup in a template is read as any other that no parser reads.
      const places = n.kind === K.StringLiteral ? [] : plainClasses(said, () => false);
      for (const p of places) {
        slots.push({ from: from + p.from, to: from + p.to, put: GONE });
        things.push(p.classes);
        joins.push({ on: '' });
        found.classes.push(...p.classes);
      }
      looked.push(...wordsOf(without(said, places.map((p) => ({ from: p.from, to: p.to, put: ' ' })))));
    } else if (n.kind === K.RegularExpressionLiteral) looked.push(...wordsOf(nameOf(n)));
    else if (n.kind === K.PropertyAccessExpression) looked.push(nameOf(child(n, 'name')));
    ts.forEachChild(n, walk);
  };
  walk(src);
  return { left: without(text, slots), found, things, looked, joins, parsed: true };
}

// joining: a label may be joined to its field here, which samePage then judges.
export function readPage(file: string, text: string, ts: Parser | undefined, isList: ((s: string) => boolean) | undefined, joining = false): Page | undefined {
  if (text.includes(GONE)) return undefined;
  if (!/\.[cm]?[jt]sx?$/i.test(file)) return readMarkup(file, text);
  return ts && readCode(file, text, ts, isList, joining);
}

// The first class of those asked for that one thing of the page has in one version and not in the other.
export function classMoved(was: Page, now: Page, asked: (name: string) => boolean): string | undefined {
  for (const [i, all] of was.things.entries()) {
    const [a, b] = [all, now.things[i] ?? []].map((x) => x.filter(asked));
    const moved = a!.find((c) => !b!.includes(c)) ?? b!.find((c) => !a!.includes(c));
    if (moved !== undefined) return moved;
  }
  return undefined;
}

// Whether code could find a thing by this class: as a selector, as an attribute, or as a name by itself that is handed on.
// For a class whose name is a common word, which code holds in texts, in calls and in lists of classes too.
// A class that code puts on a thing it holds already finds none, unless the call answers whether it was there.
const PUTS = /\bclassList\s*\??\.(?:(?:add|remove)\([^()]*\)|toggle\(\s*(["'`])[\w-]+\1\s*,)/g;
export function findsBy(code: string, name: string): boolean {
  const c = name.replace(/[^\w-]/g, '\\$&');
  return new RegExp(`(?:^|[\\s,>+~(\\[{"'\`]|["'\`][^"'\`\\n]*)\\.${c}(?![\\w(-])|\\[class[^\\]\\n]*\\b${c}(?![\\w-])|(?<!\\bclass(?:Name)?=\\{?)["'\`]\\s*${c}\\s*["'\`]`, 'm').test(code.replace(PUTS, ' '));
}

// free: an id that nothing of the app has or names yet. What joins a label to its field was taken out of both, so each that
// was there must be there still, and each that is new must lead to one field of this page.
export function samePage(was: Page, now: Page, free: (id: string) => boolean): boolean {
  if (was.left !== now.left || was.things.length !== now.things.length || was.joins.length !== now.joins.length) return false;
  return now.joins.every((j, i) => {
    const had = was.joins[i]!;
    const kept = (k: 'id' | 'for') => had[k] === undefined || had[k] === j[k];
    if (j.on !== had.on || !kept('id') || !kept('for')) return false;
    if (j.id !== undefined && had.id === undefined && !(free(j.id) && now.joins.filter((x) => x.id === j.id).length === 1)) return false;
    return j.for === undefined || had.for !== undefined || (j.on === 'label' && now.joins.filter((x) => x.id === j.for && FIELDS.has(x.on)).length === 1);
  });
}
