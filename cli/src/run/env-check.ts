import { SHAPE, type Shape, textShape } from './env-shape.js';
import { type Node, type Place, programOf, walk } from './js-tree.js';
import { mayChoose, strongValue } from './weakens.js';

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

type Call = { name: string; args: Node[] };
type Read = { optional: boolean; required?: boolean; type?: string; min?: number; max?: number; length?: number; from?: number; prefix?: string; format?: string; hex?: number; choices?: string[] };

const NAME = /^[A-Z][A-Z0-9_]{0,127}$/;
const LIBRARY = /['"](?:zod(?:\/[\w-]+)?|envalid|joi|@hapi\/joi|@sinclair\/typebox|typebox|@t3-oss\/env-[\w-]+|class-validator)['"]/;
const MAX_CHARS = 512 * 1024;
export const PLAIN_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;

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
    // The project's own helper around a check: blankAsUndefined(z.string().default('a')).
    if (!/^(?:str|bool|num|port|url|host|email|json)$/.test(kind)) return node.arguments.length === 1 && bare(node.arguments[0])?.type === 'CallExpression' ? field(node.arguments[0], consts, depth + 1) : undefined;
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
  const may = all.filter((c) => PLAIN_VALUE.test(c) && mayChoose(name, c));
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

const FUNCTION = /Function|^(?:Object|Class|ClassPrivate)Method$/;
// The functions a place is in, nearest first, and the file itself last.
const within = (at: Place | undefined): (Node | undefined)[] => {
  const out: (Node | undefined)[] = [];
  for (let p = at; p; p = p.in) if (FUNCTION.test(p.node.type)) out.push(p.node);
  return [...out, undefined];
};

// The form of a key the code decodes, from where it does: Buffer.from(raw, 'base64') whose length must be 32, there or
// in a function the setting is handed to. An app that checks so may stop without naming the setting, or without a word
// of its form. With them the pair web push takes, which has a form of its own. A setting read two ways has none.
export function decodedIn(file: string, source: string): Map<string, Shape> {
  const out = new Map<string, Shape>();
  const decodes = /\bBuffer\.from\(/.test(source) && /\.(?:length|byteLength)\s*[!=]==?/.test(source);
  if (source.length > MAX_CHARS || !(decodes || /\bsetVapidDetails\(/.test(source))) return out;
  const program = programOf(file, source);
  if (!program) return out;
  type Held = { init?: Node; env?: string; at: Place; of: Node | undefined };
  const held = new Map<string, Held[]>();
  const hold = (name: string, x: Omit<Held, 'of'>) => {
    const own = { ...x, of: within(x.at.in)[0] };
    if (!held.get(name)?.push(own)) held.set(name, [own]);
  };
  const calls = new Map<string, { node: Node; at: Place }[]>();
  const sizes: { node: Node; at: Place }[] = [];
  const isEnv = (n: Node | undefined) => /MemberExpression$/.test(n?.type ?? '') && n!.object.type === 'Identifier' && n!.object.name === 'process' && nameOf(n!.property) === 'env';
  walk(program, (n, at) => {
    if (n.type === 'VariableDeclarator' && n.init) {
      if (n.id.type === 'Identifier') hold(n.id.name as string, { init: bare(n.init)!, at });
      else if (n.id.type === 'ObjectPattern' && isEnv(bare(n.init)))
        for (const p of n.id.properties as Node[]) {
          const local = p.value?.type === 'AssignmentPattern' ? p.value.left : p.value;
          if (p.type === 'ObjectProperty' && local?.type === 'Identifier') hold(local.name as string, { env: nameOf(p.key) ?? '', at });
        }
    } else if (n.type === 'CallExpression') {
      const name = nameOf(/MemberExpression$/.test(n.callee.type) ? n.callee.property : n.callee);
      if (name && !calls.get(name)?.push({ node: n, at })) calls.set(name, [{ node: n, at }]);
    } else if (n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator as string)) sizes.push({ node: n, at });
  });
  // What a name stands for where it is read: a function's own name, or one of its parameters, hides one further out.
  const find = (name: string, at: Place): Held | { fn: Node; index: number } | undefined => {
    for (const f of within(at)) {
      const own = (held.get(name) ?? []).filter((h) => h.of === f);
      if (own.length) return own.length === 1 ? own[0] : undefined;
      const index = ((f?.params ?? []) as Node[]).findIndex((p) => p.type === 'Identifier' && p.name === name);
      if (f && index >= 0) return { fn: f, index };
    }
    return undefined;
  };
  const calledAs = (f: Node): string | undefined => nameOf(f.id ?? f.key) ?? [...held].find(([, all]) => all.some((h) => h.init === f))?.[0];
  // The repository writes the file, and functions that call each other would be followed without end.
  let left = 5000;
  const settings = (given: Node | undefined, at: Place, depth = 0): string[] => {
    const n = bare(given);
    if (!n || depth > 6 || left-- <= 0) return [];
    if (n.type === 'LogicalExpression') return settings(n.left as Node, at, depth + 1);
    if (/CallExpression$/.test(n.type) && /MemberExpression$/.test(n.callee.type) && nameOf(n.callee.property) === 'trim') return settings(n.callee.object as Node, at, depth + 1);
    if (/MemberExpression$/.test(n.type)) {
      const name = nameOf(n.property);
      return name && NAME.test(name) && (isEnv(n.object) || (n.object.type === 'Identifier' && n.object.name === 'env')) ? [name] : [];
    }
    if (n.type !== 'Identifier') return [];
    const x = find(n.name as string, at);
    if (!x) return [];
    if ('fn' in x) {
      const name = calledAs(x.fn);
      return (name ? (calls.get(name) ?? []) : []).flatMap((c) => settings(c.node.arguments[x.index], c.at, depth + 1));
    }
    return x.env !== undefined ? (NAME.test(x.env) ? [x.env] : []) : settings(x.init, x.at, depth + 1);
  };
  const plain = (given: Node | undefined, at: Place): { node: Node; at: Place } | undefined => {
    const n = bare(given);
    const x = n?.type === 'Identifier' ? find(n.name as string, at) : undefined;
    return x && 'init' in x && x.init ? { node: x.init, at: x.at } : n && { node: n, at };
  };
  const twoWays = new Set<string>();
  const take = (name: string, shape: string) => {
    if (!SHAPE.test(shape) || (out.has(name) && out.get(name) !== shape)) twoWays.add(name);
    else out.set(name, shape as Shape);
  };
  for (const { node, at } of sizes.slice(0, 500)) {
    const side = bare(node.left);
    const size = number(plain(node.right, at)?.node);
    if (!size || size > 512 || !/MemberExpression$/.test(side?.type ?? '') || !/^(?:length|byteLength)$/.test(nameOf(side!.property) ?? '')) continue;
    const from = plain(side!.object, at);
    const callee = from?.node.type === 'CallExpression' ? (from.node.callee as Node) : undefined;
    if (!from || callee?.type !== 'MemberExpression' || nameOf(callee.object) !== 'Buffer' || nameOf(callee.property) !== 'from') continue;
    const written = /^(hex|base64)(?:url)?$/.exec(text(bare(from.node.arguments[1])) ?? '')?.[1];
    if (written) for (const n of settings(from.node.arguments[0], from.at)) take(n, `${written}:${size}`);
  }
  for (const { node, at } of calls.get('setVapidDetails') ?? []) {
    const [pub, priv] = [1, 2].map((i) => settings(node.arguments[i], at)[0]);
    if (pub && priv && pub !== priv) {
      take(pub, 'vapid-public');
      take(priv, 'vapid-private');
    }
  }
  for (const n of twoWays) out.delete(n);
  return out;
}
