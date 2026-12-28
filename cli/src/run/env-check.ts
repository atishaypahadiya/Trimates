import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_INSPECTORS } from '../inspectors/locate.js';
import { SHAPE, type Shape, textShape } from './env-shape.js';
import { strongValue, weakens } from './weakens.js';

// The settings an app checks before it starts, read from the check itself: zod, t3-env, envalid, joi, TypeBox and
// class-validator. The code is parsed and never run. A default is never taken as a value: one for a secret is the
// project's own secret, and the app uses its defaults by itself.
export type Checked = {
  name: string;
  line: number;
  optional: boolean;
  shape?: Shape;
  // One value the check allows, of those it lists.
  choice?: string;
};

type Node = { type: string; loc?: { start: { line: number } } } & Record<string, any>;
type Call = { name: string; args: Node[] };
type Read = { optional: boolean; required?: boolean; type?: string; min?: number; max?: number; length?: number; from?: number; prefix?: string; format?: string; hex?: number; choices?: string[] };

const NAME = /^[A-Z][A-Z0-9_]{0,127}$/;
const LIBRARY = /['"](?:zod(?:\/[\w-]+)?|envalid|joi|@hapi\/joi|@sinclair\/typebox|typebox|@t3-oss\/env-[\w-]+|class-validator)['"]/;
const MAX_CHARS = 512 * 1024;
const MAX_NODES = 200_000;
const PLAIN_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;

// Kerckhoffs' own parser: packed beside dist/ in the npm package, and beside cli/ in a source checkout.
let parse: ((text: string, options: object) => { program: Node }) | null | undefined;
function parser() {
  if (parse === undefined) {
    const path = [join(BUNDLED_INSPECTORS, 'kerckhoffs'), fileURLToPath(new URL('../../../packages/kerckhoffs/', import.meta.url))].map((d) => join(d, 'vendor/babel-parser/index.cjs')).find((p) => existsSync(p));
    parse = path ? (createRequire(import.meta.url)(path) as { parse: NonNullable<typeof parse> }).parse : null;
  }
  return parse;
}

function programOf(file: string, text: string): Node | undefined {
  const read = parser();
  if (!read) return undefined;
  const ts = /\.[cm]?tsx?$/i.test(file);
  const plugins = ['decorators-legacy', ...(/\.(?:[jt]sx|m?js)$/i.test(file) ? ['jsx'] : []), ...(ts ? ['typescript'] : [])];
  try {
    return read(text, { sourceType: 'unambiguous', allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, plugins }).program;
  } catch {
    return undefined;
  }
}

function walk(root: Node, visit: (n: Node) => void): void {
  const left: Node[] = [root];
  for (let n = 0; left.length && n < MAX_NODES; n++) {
    const node = left.pop()!;
    visit(node);
    for (const [k, v] of Object.entries(node)) {
      if (k === 'loc' || !v || typeof v !== 'object') continue;
      for (const x of Array.isArray(v) ? v : [v]) if (x && typeof x === 'object' && typeof x.type === 'string') left.push(x as Node);
    }
  }
}

const bare = (n: Node | undefined): Node | undefined => (n && /^(?:TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|ParenthesizedExpression)$/.test(n.type) ? bare(n.expression as Node) : n);
const text = (n: Node | undefined) => (n?.type === 'StringLiteral' ? (n.value as string) : n?.type === 'TemplateLiteral' && n.quasis.length === 1 ? (n.quasis[0].value.cooked as string) : undefined);
const number = (n: Node | undefined) => (n?.type === 'NumericLiteral' ? (n.value as number) : undefined);
const nameOf = (n: Node | undefined) => (n?.type === 'Identifier' ? (n.name as string) : text(n));
const property = (o: Node | undefined, name: string) => (o?.type === 'ObjectExpression' ? bare((o.properties as Node[]).find((p) => p.type === 'ObjectProperty' && nameOf(p.key) === name)?.value) : undefined);
const texts = (n: Node | undefined): string[] => (n?.type === 'ArrayExpression' ? (n.elements as (Node | null)[]).flatMap((e) => text(e ?? undefined) ?? []) : n?.type === 'ObjectExpression' ? (n.properties as Node[]).flatMap((p) => text(p.value) ?? []) : []);

// z.string().min(1) as its first word and the calls after it: ["z", string(), min(1)].
function chain(node: Node): { root: Node; calls: Call[] } {
  const calls: Call[] = [];
  let at: Node = node;
  while (at.type === 'CallExpression' && /MemberExpression$/.test(at.callee.type) && at.callee.property?.type === 'Identifier') {
    calls.unshift({ name: at.callee.property.name as string, args: (at.arguments as Node[]).map((a) => bare(a)!) });
    at = bare(at.callee.object)!;
  }
  while (/MemberExpression$/.test(at.type)) at = bare(at.object)!;
  return { root: at, calls };
}

const FORMATS: Record<string, string> = { url: 'url', uri: 'url', httpUrl: 'url', email: 'email', uuid: 'uuid', uuidv4: 'uuid', guid: 'uuid', isUrl: 'url', isUUID: 'uuid', isEmail: 'email' };

// What a pattern says a value looks like: all hexadecimal, or how it starts.
function byPattern(source: string, out: Read): void {
  const hex = /^\^?\[(?:0-9a-f|a-f0-9|0-9a-fA-F|a-fA-F0-9|0-9A-Fa-f|A-Fa-f0-9)\]\{(\d{1,4})\}\$?$/.exec(source)?.[1];
  if (hex && Number(hex) % 2 === 0) out.hex = Number(hex) / 2;
  const starts = /^\^([A-Za-z][A-Za-z0-9]{0,9}[_-])/.exec(source)?.[1];
  if (starts) out.prefix ??= starts;
}

function field(given: Node | undefined, consts: Map<string, Node>, depth = 0): Read | undefined {
  const node = bare(given);
  if (!node || depth > 8) return undefined;
  if (node.type === 'Identifier') return consts.has(node.name) ? field(consts.get(node.name), consts, depth + 1) : undefined;
  if (node.type !== 'CallExpression') return undefined;
  // envalid: str({ default: '…', choices: […] }), and joi's and zod's own when they are imported by name.
  if (node.callee.type === 'Identifier') {
    const kind = node.callee.name as string;
    if (!/^(?:str|bool|num|port|url|host|email|json)$/.test(kind)) return undefined;
    const how = bare(node.arguments[0]);
    const choices = texts(property(how, 'choices'));
    return { optional: Boolean(property(how, 'default') ?? property(how, 'devDefault')), type: kind === 'num' || kind === 'port' ? 'number' : kind === 'bool' ? 'boolean' : 'string', ...(FORMATS[kind] ? { format: FORMATS[kind]! } : {}), ...(choices.length ? { choices } : {}) };
  }
  const { root, calls } = chain(node);
  const lib = root.type === 'Identifier' ? (root.name as string) : '';
  const out: Read = (root.type === 'Identifier' && consts.has(lib) && field(root, consts, depth + 1)) || (root.type === 'CallExpression' && field(root, consts, depth + 1)) || { optional: false };
  const joi = /^joi$/i.test(lib);
  for (const { name, args } of calls) {
    const [a, b] = args;
    if (name === 'preprocess' || name === 'pipe') {
      const inner = field(name === 'pipe' ? a : b, consts, depth + 1);
      if (inner) Object.assign(out, inner, { optional: out.optional || inner.optional });
    } else if (name === 'Optional') return { ...(field(a, consts, depth + 1) ?? {}), optional: true };
    else if (/^(?:optional|default|nullish|catch|prefault|exactOptional)$/.test(name)) out.optional = true;
    else if (name === 'required') out.required = true;
    else if (/^(?:string|String)$/.test(name)) out.type = 'string';
    else if (/^(?:number|int|bigint|Number|Integer)$/.test(name)) out.type = 'number';
    else if (/^(?:boolean|stringbool|Boolean)$/.test(name)) out.type = 'boolean';
    else if (name === 'port') Object.assign(out, { type: 'number', min: 1 });
    else if (name === 'positive' || name === 'nonempty') out.min = Math.max(out.min ?? 0, 1);
    else if (/^(?:min|gte|minLength)$/.test(name)) out.min = number(a) ?? out.min;
    else if (/^(?:max|lte|maxLength)$/.test(name)) out.max = number(a) ?? out.max;
    else if (name === 'length') out.length = number(a) ?? out.length;
    else if (name === 'startsWith') out.prefix = text(a) ?? out.prefix;
    else if (/^(?:regex|pattern|matches)$/.test(name) && a?.type === 'RegExpLiteral') byPattern(a.pattern as string, out);
    else if (name === 'hex' && !out.hex) out.hex = 32;
    else if (/^(?:enum|valid|Enum|nativeEnum)$/.test(name)) {
      const list = a?.type === 'Identifier' ? texts(bare(consts.get(a.name))) : args.length > 1 ? args.flatMap((x) => text(x) ?? []) : (text(a) === undefined ? texts(a) : [text(a)!]);
      if (list.length) out.choices = list;
    } else if (/^(?:literal|Literal)$/.test(name) && text(a) !== undefined) out.choices = [text(a)!];
    else if (/^(?:union|Union)$/.test(name) && a?.type === 'ArrayExpression') {
      const all = (a.elements as Node[]).flatMap((e) => field(e, consts, depth + 1)?.choices ?? []);
      if (all.length) out.choices = all;
    }
    if (FORMATS[name]) Object.assign(out, { type: out.type ?? 'string', format: FORMATS[name] });
    // TypeBox: Type.String({ minLength: 32, default: '…' })
    if (/^(?:String|Number|Integer|Boolean|Union|Enum)$/.test(name)) {
      const how = args.at(-1);
      if (property(how, 'default')) out.optional = true;
      out.min = number(property(how, 'minLength') ?? property(how, 'minimum')) ?? out.min;
      const format = text(property(how, 'format'));
      if (format && FORMATS[format]) out.format = FORMATS[format];
    }
  }
  if (joi && !out.required) out.optional = true;
  return calls.length ? out : undefined;
}

function shapeFor(r: Read): Shape | undefined {
  const asked = r.format ? r.format : r.hex ? `hex:${r.hex}` : r.type === 'number' ? (r.min !== undefined && r.min > 1 && Number.isInteger(r.min) ? `number:${r.min}` : 'number') : r.min !== undefined && r.min > 1 || r.length !== undefined || r.prefix || (r.max !== undefined && r.max < 32) ? textShape(r) : undefined;
  return asked && SHAPE.test(asked) ? (asked as Shape) : undefined;
}

const DECORATED: Record<string, (r: Read, args: Node[]) => void> = {
  IsOptional: (r) => (r.optional = true),
  IsString: (r) => (r.type = 'string'),
  IsNumber: (r) => (r.type = 'number'),
  IsInt: (r) => (r.type = 'number'),
  IsPort: (r) => Object.assign(r, { type: 'number', min: 1 }),
  IsBoolean: (r) => (r.type = 'boolean'),
  IsBooleanString: (r) => (r.type = 'boolean'),
  IsUrl: (r) => (r.format = 'url'),
  IsEmail: (r) => (r.format = 'email'),
  IsUUID: (r) => (r.format = 'uuid'),
  MinLength: (r, [a]) => (r.min = number(a)),
  Min: (r, [a]) => (r.min = number(a)),
  Length: (r, [a]) => (r.min = number(a)),
  IsIn: (r, [a]) => (r.choices = texts(a)),
};

// Off where the list has it, as nothing says the app needs it on; never one that makes the copy weaker than the app.
const choiceOf = (name: string, all: string[]): string | undefined => {
  const may = all.filter((c) => PLAIN_VALUE.test(c) && !weakens(name, c));
  return may.find((c) => c === 'false') ?? may[0];
};

export function checksIn(file: string, source: string): Checked[] {
  if (source.length > MAX_CHARS || !LIBRARY.test(source)) return [];
  const program = programOf(file, source);
  if (!program) return [];
  const consts = new Map<string, Node>();
  walk(program, (n) => {
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init && !consts.has(n.id.name)) consts.set(n.id.name as string, bare(n.init)!);
  });
  const found = new Map<string, Checked>();
  const take = (name: string, r: Read | undefined, at: Node) => {
    if (!r || found.has(name)) return;
    const shape = r.choices?.length ? undefined : shapeFor(r);
    const choice = r.choices?.length ? choiceOf(name, r.choices) : r.type === 'boolean' ? (strongValue(name) ?? 'false') : undefined;
    found.set(name, { name, line: at.loc?.start.line ?? 0, optional: r.optional, ...(shape ? { shape } : {}), ...(choice !== undefined ? { choice } : {}) });
  };
  // Only a list whose every name is written as a setting's is: an object of a request's fields is no such list.
  const list = (given: Node | undefined) => {
    const o = bare(given?.type === 'Identifier' ? consts.get(given.name) : given);
    if (o?.type !== 'ObjectExpression') return;
    const own = (o.properties as Node[]).filter((p) => p.type === 'ObjectProperty');
    if (!own.length || !own.every((p) => NAME.test(nameOf(p.key) ?? ''))) return;
    for (const p of own) take(nameOf(p.key)!, field(p.value, consts), p);
  };
  walk(program, (n) => {
    if (n.type === 'CallExpression') {
      const callee = n.callee as Node;
      const called = /MemberExpression$/.test(callee.type) ? nameOf(callee.property) : nameOf(callee);
      if (/^(?:object|strictObject|looseObject|Object|extend|safeExtend|keys)$/.test(called ?? '')) list(bare(n.arguments[0]));
      else if (called === 'cleanEnv') list(bare(n.arguments[1]));
      else if (called === 'createEnv') for (const part of ['server', 'client', 'shared']) list(property(bare(n.arguments[0]), part));
    } else if (n.type === 'ClassBody') {
      for (const p of n.body as Node[]) {
        const name = p.type === 'ClassProperty' ? nameOf(p.key) : undefined;
        if (!name || !NAME.test(name) || !p.decorators?.length) continue;
        const r: Read = { optional: Boolean(p.value) || p.optional === true };
        for (const d of p.decorators as Node[]) {
          const call = bare(d.expression);
          if (call?.type === 'CallExpression') DECORATED[nameOf(call.callee) ?? '']?.(r, (call.arguments as Node[]).map((a) => bare(a)!));
        }
        take(name, r, p);
      }
    }
  });
  return [...found.values()];
}

// The form the check on this line asks for, for one who only points at it: a model names the place, never the form.
export const checkAt = (file: string, source: string, line: number, name: string): Checked | undefined => checksIn(file, source).find((c) => c.name === name && c.line === line);

// A token signed with one key and checked with another needs the two made together. Read from where the code hands
// both over: { public: Buffer.from(env.A, 'base64'), private: … } beside the name of the algorithm.
export function keyPairsIn(source: string): Map<string, Shape> {
  const out = new Map<string, Shape>();
  if (source.length > MAX_CHARS) return out;
  const kinds = new Set([...source.matchAll(/['"`](?:([RP]S)(?:256|384|512)|(ES)256)['"`]/g)].map((m) => (m[1] ? 'rsa' : 'ec')));
  if (kinds.size !== 1) return out;
  const kind = [...kinds][0]!;
  for (const m of source.matchAll(/\b(public|private)(?:Key)?\s{0,8}:\s{0,8}([^,;\n]{0,120}?)\benv\.([A-Z_][A-Z0-9_]{0,127})\b([^\n]{0,40})/g))
    out.set(m[3]!, `${kind}-${m[1] as 'public' | 'private'}${/['"]base64['"]/.test(m[4]!) ? '-base64' : ''}` as Shape);
  return new Set([...out.values()].map((s) => s.split('-')[1])).size === 2 ? out : new Map();
}
