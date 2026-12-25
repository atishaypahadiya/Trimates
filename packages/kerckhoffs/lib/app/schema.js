// What a validator lets through, read from the schema's own calls: zod,
// valibot, TypeBox, and JSON Schema. A schema is
//   { type: 'object', fields: Map, extra: 'strip' | 'loose' | 'strict' }
//   { type: 'string' | 'number' | 'array' | 'choice' | ..., max, min, of }
// and { type: null } where it could not be read: a caller must not take that
// for a bound.

import { isStr, settled, chain, shape as textOf } from './values.js';

const unknown = () => ({ type: null });
const num = (v) => (v?.k === 'c' && typeof v.v === 'number' ? v.v : null);
const LIBS = /^(?:npm:|jsr:)?(?:zod(?:\/.*)?|@zod\/mini|zod-openapi|@hono\/zod-openapi|astro\/zod|astro:schema|valibot|@valibot\/valibot|(?:@sinclair\/)?typebox(?:\/value|\/compiler|\/compile)?|elysia|@fastify\/type-provider-typebox|yup|joi|@hapi\/joi|superstruct|fluent-json-schema|fluent-schema|drizzle-zod|drizzle-valibot|drizzle-typebox|drizzle-orm\/(?:zod|valibot))(?:@.*)?$/;
export const isSchemaLib = (spec) => LIBS.test(spec);

const FORMAT = { email: 320, uuid: 36, guid: 36, cuid: 64, cuid2: 64, ulid: 26, nanoid: 21, datetime: 64, date: 10, time: 32, ip: 45, ipv4: 15, ipv6: 45, jwt: null, url: null, base64: null, emoji: null, e164: 16, hostname: 253, duration: 64, httpUrl: null, stringbool: 16, uuidv4: 36, uuidv7: 36, uuidv6: 36 };
const SAFE_LONG = new Set(['jwt', 'url', 'base64', 'emoji', 'httpUrl', 'email']);
// A format whose own rule bounds the length; an email's does not in zod.
const formatOf = (k) => ({ type: 'string', format: k, max: SAFE_LONG.has(k) ? null : FORMAT[k] });

function objectOf(v, extra) {
  const o = settled(v ?? { k: 'c' });
  if (o.k !== 'obj') return { type: 'object', fields: new Map(), extra, open: true };
  return { type: 'object', fields: new Map([...o.props].map(([k, w]) => [k, w])), extra, open: o.spread.length > 0 };
}

// A regular expression that ends where the text ends and repeats nothing
// without a limit.
const bounded = (re) => re?.k === 're' && /^\^/.test(re.v) && /\$$/.test(re.v) && !/(?<!\\)[*+]|\{\d+,\}/.test(re.v.replace(/\[(?:\\.|[^\]\\])*\]/g, 'x'));

const PASS = new Set(['optional', 'nullable', 'nullish', 'default', 'prefault', 'catch', 'describe', 'meta', 'openapi', 'brand', 'readonly', 'trim', 'toLowerCase', 'toUpperCase', 'normalize', 'refine', 'superRefine', 'check', 'startsWith', 'endsWith', 'includes', 'exactOptional', 'required', 'nonoptional', 'unwrap', 'label', 'strip', 'overwrite', 'register', 'title', 'example', 'examples', 'int', 'finite', 'safe', 'positive', 'nonnegative', 'negative', 'nonpositive', 'multipleOf', 'step', 'nonempty', 'regex', 'min', 'gte', 'gt', 'length', 'max', 'lte', 'lt', 'lowercase', 'uppercase', 'deepPartial', 'partial', 'async', 'clone', 'integer', 'precision', 'round', 'truncate', 'unsafe', 'notRequired', 'defined', 'typeError', 'messages', 'error']);

const OPTIONAL = new Set(['optional', 'nullish', 'default', 'prefault', 'catch', 'exactOptional']);
// Whether something has to be sent for an object to pass.
export const needs = (s) => !!s && !s.optional && (s.type === 'array' || s.type === 'tuple' || s.type === 'object' && !s.partial && [...s.fields.values()].some((v) => { if (v.needed) return true; const f = schemaOf(v); return f.type && f.type !== 'any' && !f.optional; }));

const specOf = (v) => chain(v).map((l) => l.v.ext?.spec).find(Boolean) ?? '';
const read = new WeakMap();
export function schemaOf(value, depth = 0) {
  const v = value && settled(value);
  if (!v || depth > 40) return unknown();
  if (!read.has(v)) read.set(v, oneOf(readSchema(v, depth), depth));
  const s = read.get(v);
  if (!wroteAs.has(s)) wroteAs.set(s, v);
  return s;
}
// The value a schema was read from, for whoever rests on it (quiet.js).
const wroteAs = new WeakMap();
export const writtenAs = (s) => (s ? wroteAs.get(s) : undefined);

// z.union([z.literal(7), z.literal(14)]): a choice, written another way.
function oneOf(s, depth) {
  if (s.type !== 'union' || !s.of?.length) return s;
  const each = s.of.map((v) => schemaOf(v, depth + 1));
  // A number or nothing: a number, with the ends all of them have.
  return together(each, s);
}
function together(each, s) {
  const some = each.filter((e) => !['null', 'undefined', 'void'].includes(e.type));
  if (some.length && some.every((e) => e.type === 'number')) {
    const end = (k, of) => (some.every((e) => typeof e[k] === 'number') ? of(...some.map((e) => e[k])) : null);
    return { ...some[0], min: end('min', Math.min), max: end('max', Math.max) };
  }
  return each.every((e) => e.type === 'choice') ? { type: 'choice', values: each.flatMap((e) => e.values ?? []) } : s;
}

function readSchema(v, depth) {
  if (v.k === 'obj') return v.props.has('type') || v.props.has('properties') || v.props.has('$ref') || v.props.has('enum') || v.props.has('anyOf') || v.props.has('oneOf') || v.props.has('allOf') ? jsonSchema(v, depth) : unknown();
  if (v.k === 'any') { const all = v.alts.map((a) => schemaOf(a.v, depth + 1)); return all.every((s) => s === all[0]) ? all[0] : unknown(); }
  if (v.k !== 'x' || !v.call) return unknown();
  const links = chain(v);
  let lib = null;
  for (const l of links) lib ??= l.v.ext?.spec ?? null;
  const own = !lib || !isSchemaLib(lib);
  if (own && !links.some((l) => ['object', 'string', 'number', 'strictObject', 'looseObject'].includes(l.name))) return unknown();
  if (own) return unknown();
  if (/^drizzle-(?:zod|valibot|typebox)|^drizzle-orm\/(?:zod|valibot)/.test(lib) && !v.recv?.call) return tableSchema(v);
  if (/valibot/.test(lib)) return valibot(v, depth);
  if (/typebox|^elysia/.test(lib)) return typebox(v, depth);
  if (/superstruct/.test(lib)) return superstruct(v, depth);
  if (/fluent/.test(lib)) return fluent(v, depth);
  return zod(v, depth);
}

// createInsertSchema(orders): a field for every column of the table.
function tableSchema({ name, args = [] }) {
  if (!/^create(?:Insert|Update|Select)Schema$/.test(name ?? '')) return unknown();
  const t = settled(args[0] ?? { k: 'c' });
  const cols = t.k === 'x' && t.call ? settled(t.args?.[1] ?? { k: 'c' }) : null;
  if (cols?.k !== 'obj') return { type: 'object', fields: new Map(), extra: 'strip', open: true };
  const must = (c) => { const said = chain(c).map((l) => l.name ?? ''); return name === 'createInsertSchema' && said.includes('notNull') && !said.some((n) => /default|serial|generated|onUpdate/i.test(n)); };
  return { type: 'object', fields: new Map([...cols.props].map(([k, c]) => [k, { k: 'obj', props: new Map([['type', { k: 'c', v: 'column' }]]), spread: [], ...(must(settled(c)) ? { needed: true } : {}) }])), extra: 'strip', open: false };
}

// One schema for all the kinds a body may come in: what every one of them
// holds a field to is all that holds.
export function anyKind(all) {
  if (all.length < 2 || all.some((s) => s.type !== 'object')) return all.find((s) => !s.type) ?? all.find((s) => s.type !== 'object') ?? all[0] ?? null;
  const loosest = ['loose', 'strip'].find((k) => all.some((s) => s.extra === k)) ?? all[0].extra;
  const names = new Set(all.flatMap((s) => [...s.fields.keys()]));
  const kept = (s) => { const v = { k: 'obj', props: new Map(), spread: [] }; read.set(v, s); return v; };
  const each = (k) => all.map((s) => fieldOf(s, k)).filter(Boolean);
  return { ...all[0], extra: loosest, open: all.some((s) => s.open), required: undefined, fields: new Map([...names].map((k) => { const e = each(k); return [k, kept(e.length === 1 ? e[0] : e.some((q) => !q.type) ? unknown() : together(e, { type: 'union', of: [], read: e }))]; })) };
}

// fluent-json-schema: JSON Schema, put together a call at a time.
function fluent(v, depth) {
  const { name, args = [] } = v;
  const base = v.recv?.k === 'x' && v.recv.call ? schemaOf(v.recv, depth + 1) : null;
  const n = num(args[0]);
  if (!base) {
    switch (name) {
      case 'object': return { type: 'object', fields: new Map(), extra: 'loose', open: false };
      case 'string': return { type: 'string', max: null };
      case 'number': case 'integer': return { type: 'number', max: null, min: null };
      case 'boolean': case 'null': return { type: name };
      case 'array': return { type: 'array', max: null, of: null };
      case 'enum': return { type: 'choice', values: args[0]?.k === 'arr' ? args[0].items : [] };
      case 'const': return { type: 'choice', values: args.slice(0, 1) };
      case 'anyOf': case 'oneOf': return args[0]?.k === 'arr' ? { type: 'union', of: args[0].items } : unknown();
      case 'allOf': return args[0]?.k === 'arr' ? { type: 'all', of: args[0].items } : unknown();
      case 'raw': return jsonSchema(settled(args[0] ?? { k: 'c' }), depth + 1);
      default: return unknown();
    }
  }
  if (!base.type) return base;
  switch (name) {
    case 'prop': return base.type === 'object' && isStr(args[0]) ? { ...base, fields: new Map([...base.fields, [args[0].v, args[1] ?? { k: 'c' }]]) } : unknown();
    case 'additionalProperties': return { ...base, extra: args[0]?.k === 'c' && args[0].v === false ? 'closed' : 'loose' };
    case 'extend': { const more = schemaOf(args[0], depth + 1); return more.type === 'object' && base.type === 'object' ? { ...base, fields: new Map([...more.fields, ...base.fields]), open: base.open || more.open } : unknown(); }
    case 'only': case 'without': {
      const keys = args[0]?.k === 'arr' && args[0].items.every(isStr) ? args[0].items.map((i) => i.v) : null;
      return keys && base.type === 'object' ? { ...base, fields: new Map([...base.fields].filter(([k]) => keys.includes(k) === (name === 'only'))) } : unknown();
    }
    case 'minimum': case 'exclusiveMinimum': return { ...base, min: n };
    case 'maximum': case 'exclusiveMaximum': case 'maxLength': case 'maxItems': return { ...base, max: n };
    case 'items': return args[0]?.k === 'arr' ? unknown() : { ...base, of: args[0] };
    case 'enum': return { type: 'choice', values: args[0]?.k === 'arr' ? args[0].items : [] };
    case 'format': return isStr(args[0]) && Object.hasOwn(FORMAT, args[0].v) ? { ...base, format: args[0].v, max: base.max ?? formatOf(args[0].v).max } : base;
    case 'pattern': return isStr(args[0]) ? { ...base, pattern: args[0].v, max: base.max ?? (bounded({ k: 're', v: args[0].v }) ? 1000 : null) } : base;
    case 'id': case 'title': case 'description': case 'examples': case 'default': case 'required': case 'minLength': case 'minItems': case 'uniqueItems': case 'multipleOf': case 'readOnly': case 'writeOnly': case 'minProperties': case 'maxProperties': case 'raw': return name === 'raw' ? unknown() : base;
    default: return unknown();
  }
}

// Joi.number().less(Joi.ref('limit')): the end is another field of the same
// request, and holds nothing.
const byField = (v) => { const w = v && settled(v); return w?.k === 'x' && !!w.call && w.name === 'ref' && /^(?:yup|joi|@hapi\/joi)/.test(specOf(w)); };

function zod(v, depth) {
  const { name, args = [] } = v;
  // Where the call hangs off another schema, that schema first.
  const base = v.recv?.k === 'x' && v.recv.call ? schemaOf(v.recv, depth + 1) : null;
  if (!base) {
    switch (name) {
      // Yup keeps what it does not name, unless it is told to strip it.
      // Joi refuses what it does not name.
      case 'object': return objectOf(args[0], /^yup/.test(specOf(v)) ? 'loose' : /joi$/.test(specOf(v)) ? 'strict' : 'strip');
      case 'strictObject': return objectOf(args[0], 'strict');
      case 'looseObject': return objectOf(args[0], 'loose');
      case 'interface': return objectOf(args[0], 'strip');
      case 'string': return { type: 'string', max: null };
      case 'number': case 'int': case 'int32': case 'uint32': case 'float32': case 'float64': return { type: 'number', max: null, min: null };
      case 'bigint': return { type: 'number', max: null, min: null };
      case 'boolean': case 'date': case 'null': case 'undefined': case 'void': case 'nan': case 'never': case 'symbol': return { type: name };
      case 'enum': case 'nativeEnum': case 'literal': return { type: 'choice', values: args[0]?.k === 'arr' ? args[0].items : args.slice(0, 1) };
      case 'array': return { type: 'array', max: null, of: args[0] };
      case 'tuple': return { type: 'tuple', items: args[0]?.k === 'arr' ? args[0].items : [] };
      case 'record': return { type: 'record', of: args[1] ?? args[0], ...(args[1] && schemaOf(args[0], depth + 1).type === 'choice' ? { named: true } : {}) };
      case 'any': case 'unknown': case 'json': return { type: 'any' };
      case 'union': case 'discriminatedUnion': case 'xor': { const list = args.find((a) => a?.k === 'arr'); return list && !list.open ? { type: 'union', of: list.items } : unknown(); }
      case 'intersection': return { type: 'all', of: args };
      case 'lazy': return unknown();
      case 'optional': case 'nullish': return { ...schemaOf(args[0], depth + 1), optional: true };
      case 'nullable': case 'readonly': return schemaOf(args[0], depth + 1);
      case 'preprocess': return schemaOf(args[1], depth + 1);
      case 'file': case 'instanceof': return { type: 'file', max: null };
      default: return Object.hasOwn(FORMAT, name) ? { ...formatOf(name), ...(args[0]?.k === 'obj' && settled(args[0].props.get('hostname') ?? { k: 'c' }).k === 're' ? { hostname: settled(args[0].props.get('hostname')) } : {}) } : unknown();
    }
  }
  if (!base.type || byField(args[0])) return base;
  const n = num(args[0]);
  switch (name) {
    case 'refine': case 'check': {
      if (args[0]?.k === 'fn') return { ...base, tests: [...base.tests ?? [], args[0]] };
      // zod/mini: z.number().check(z.gte(1), z.lte(99))
      return args.reduce((s, a) => { const n = num(a.args?.[0]); return n === null ? s : ['lte', 'lt', 'maximum', 'maxLength', 'length', 'maxSize'].includes(a.name) ? { ...s, max: n } : ['gte', 'gt', 'minimum', 'minLength', 'positive'].includes(a.name) ? { ...s, min: n } : s; }, base);
    }
    case 'superRefine': return args[0]?.k === 'fn' ? { ...base, told: [...base.told ?? [], args[0]] } : base;
    case 'startsWith': return args[0] ? { ...base, starts: args[0] } : base;
    case 'strip': case 'noUnknown': return { ...base, extra: 'strip' };
    case 'max': case 'lte': case 'lt': case 'length': case 'lessThan': case 'less': return n === null ? { ...base, max: args[0] ? { v: args[0] } : null } : { ...base, max: base.max === null || base.max === undefined ? n : Math.min(base.max, n), ...(name === 'length' ? { min: n } : {}) };
    case 'min': case 'gte': case 'gt': case 'moreThan': case 'greater': return { ...base, min: n ?? (args[0] ? 0 : null) };
    case 'positive': case 'nonnegative': return { ...base, min: 0 };
    case 'negative': case 'nonpositive': return { ...base, max: Math.min(typeof base.max === 'number' ? base.max : 0, 0) };
    case 'regex': return bounded(args[0]) ? { ...base, max: base.max ?? 1000, pattern: args[0].v } : { ...base, pattern: args[0]?.v ?? null };
    case 'array': return { type: 'array', max: null, of: v.recv };
    case 'or': return { type: 'union', of: [v.recv, args[0]] };
    case 'and': return { type: 'all', of: [v.recv, args[0]] };
    case 'pipe': { const next = schemaOf(args[0], depth + 1); return next.type ? { ...next, input: base } : next; }
    case 'transform': case 'codec': return { ...base, changed: args[0] ?? true };
    case 'strict': return { ...base, extra: 'strict' };
    case 'passthrough': case 'loose': return { ...base, extra: 'loose' };
    case 'catchall': return { ...base, extra: args[0]?.name === 'never' ? 'strict' : 'loose' };
    case 'extend': case 'safeExtend': case 'augment': case 'setKey': { const more = objectOf(args[0], 'strip'); return { ...base, fields: new Map([...base.fields ?? [], ...more.fields]), open: base.open || more.open }; }
    case 'merge': { const more = schemaOf(args[0], depth + 1); return more.type === 'object' && base.type === 'object' ? { ...more, fields: new Map([...base.fields, ...more.fields]), open: base.open || more.open } : unknown(); }
    case 'pick': case 'omit': {
      const keys = args[0]?.k === 'obj' && !args[0].spread.length ? [...args[0].props.keys()] : null;
      if (!keys || base.type !== 'object') return unknown();
      return { ...base, fields: new Map([...base.fields].filter(([k]) => keys.includes(k) === (name === 'pick'))) };
    }
    case 'keyof': return { type: 'choice' };
    case 'exclude': case 'extract': return base;
    default:
      if (Object.hasOwn(FORMAT, name)) { const f = formatOf(name); return { ...base, format: name, max: base.max ?? f.max }; }
      if (name === 'partial') return { ...base, partial: true };
      return PASS.has(name) ? (OPTIONAL.has(name) ? { ...base, optional: true } : base) : unknown();
  }
}

function valibot(v, depth) {
  const { name, args = [] } = v;
  switch (name) {
    case 'object': return objectOf(args[0], 'strip');
    case 'strictObject': return objectOf(args[0], 'strict');
    case 'looseObject': case 'objectWithRest': return objectOf(args[0], 'loose');
    case 'string': return { type: 'string', max: null };
    case 'number': case 'bigint': return { type: 'number', max: null, min: null };
    case 'boolean': case 'date': case 'null': case 'undefined': return { type: name };
    case 'picklist': case 'enum': case 'enum_': case 'literal': return { type: 'choice', values: args[0]?.k === 'arr' ? args[0].items : args.slice(0, 1) };
    case 'array': return { type: 'array', max: null, of: args[0] };
    case 'record': return { type: 'record', of: args[1] };
    case 'any': case 'unknown': return { type: 'any' };
    case 'union': case 'variant': { const list = args.find((a) => a?.k === 'arr'); return list && !list.open ? { type: 'union', of: list.items } : unknown(); }
    case 'intersect': return args[0]?.k === 'arr' ? { type: 'all', of: args[0].items } : unknown();
    case 'optional': case 'nullish': case 'exactOptional': return { ...schemaOf(args[0], depth + 1), optional: true };
    case 'partial': return { ...schemaOf(args[0], depth + 1), partial: true };
    case 'nullable': case 'required': return schemaOf(args[0], depth + 1);
    case 'pipe': {
      let s = { ...schemaOf(args[0], depth + 1) };
      for (const a of args.slice(1)) {
        const n = num(a.args?.[0]);
        if (a.k !== 'x') return unknown();
        if (['maxLength', 'length', 'maxValue', 'ltValue', 'toMaxValue', 'maxBytes', 'maxGraphemes'].includes(a.name)) s.max = n ?? (a.args?.[0] ? { v: a.args[0] } : null);
        else if (['minLength', 'minValue', 'gtValue', 'toMinValue', 'nonEmpty'].includes(a.name)) s.min = n;
        else if (a.name === 'regex') { s.pattern = a.args?.[0]?.v ?? null; if (bounded(a.args?.[0])) s.max = s.max ?? 1000; }
        else if (a.name === 'check' && a.args?.[0]?.k === 'fn') s.tests = [...s.tests ?? [], a.args[0]];
        else if (a.name === 'transform' || a.name === 'rawTransform') s.changed = a.args?.[0] ?? true;
        else if (Object.hasOwn(FORMAT, a.name)) { const f = formatOf(a.name); s.format = a.name; s.max ??= f.max; } else if (a.call && ['string', 'number', 'object', 'picklist', 'pipe'].includes(a.name)) s = { ...schemaOf(a, depth + 1) };
      }
      return s;
    }
    default: return unknown();
  }
}

// object() refuses what it does not name, type() lets it by.
function superstruct({ name, args = [] }, depth) {
  const inner = () => schemaOf(args[0], depth + 1);
  switch (name) {
    case 'object': return objectOf(args[0], 'strict');
    case 'type': return objectOf(args[0], 'loose');
    case 'string': case 'number': case 'integer': case 'bigint': return { type: name === 'string' ? 'string' : 'number', max: null, min: null };
    case 'boolean': case 'date': return { type: name };
    case 'enums': case 'literal': return { type: 'choice', values: args[0]?.k === 'arr' ? args[0].items : args.slice(0, 1) };
    case 'array': return { type: 'array', max: null, of: args[0] };
    case 'optional': return { ...inner(), optional: true };
    case 'nullable': case 'nonempty': case 'trimmed': case 'defaulted': return inner();
    case 'size': return { ...inner(), min: num(args[1]), max: num(args[2] ?? args[1]) };
    case 'max': return { ...inner(), max: num(args[1]) };
    case 'min': return { ...inner(), min: num(args[1]) };
    case 'any': case 'unknown': return { type: 'any' };
    default: return unknown();
  }
}

function typebox(v, depth) {
  const { name, args = [] } = v;
  const o = (a) => (a?.k === 'obj' ? a.props : new Map());
  switch (name) {
    // TypeBox checks and does not strip: what is not listed stays, unless
    // additionalProperties is false.
    case 'Object': { const extra = o(args[1]).get('additionalProperties'); return objectOf(args[0], extra?.k === 'c' && extra.v === false ? 'strict' : 'loose'); }
    case 'String': return jsonString(o(args[0]));
    case 'Number': case 'Integer': return { type: 'number', max: num(o(args[0]).get('maximum')) ?? num(o(args[0]).get('exclusiveMaximum')), min: num(o(args[0]).get('minimum')) ?? num(o(args[0]).get('exclusiveMinimum')) };
    case 'Boolean': return { type: 'boolean' };
    case 'Null': case 'Undefined': return { type: 'null' };
    case 'Literal': case 'Enum': return { type: 'choice', values: args.slice(0, 1) };
    case 'Array': return { type: 'array', of: args[0], max: num(o(args[1]).get('maxItems')) };
    case 'Union': return args[0]?.k === 'arr' ? { type: 'union', of: args[0].items } : unknown();
    case 'Intersect': return args[0]?.k === 'arr' ? { type: 'all', of: args[0].items } : unknown();
    case 'Compile': case 'Optional': case 'Readonly': case 'Partial': case 'Required': {
      const inner = { ...schemaOf(args[0], depth + 1), ...(name === 'Optional' ? { optional: true } : name === 'Partial' ? { partial: true } : {}) };
      const extra = o(args[1]).get('additionalProperties');
      return inner.type === 'object' && extra?.k === 'c' && typeof extra.v === 'boolean' ? { ...inner, extra: extra.v ? 'loose' : 'strict' } : inner;
    }
    case 'Record': return { type: 'record', of: args[1] };
    case 'Any': case 'Unknown': return { type: 'any' };
    default: return unknown();
  }
}

function jsonString(p) {
  const f = p.get('format');
  const re = p.get('pattern');
  const max = num(p.get('maxLength')) ?? (isStr(f) ? FORMAT[f.v === 'date-time' ? 'datetime' : f.v] ?? null : null) ?? (isStr(re) && bounded({ k: 're', v: re.v }) ? 1000 : null);
  return { type: 'string', max: isStr(f) && SAFE_LONG.has(f.v) ? num(p.get('maxLength')) : max, format: isStr(f) ? f.v : undefined, pattern: isStr(re) ? re.v : undefined };
}

export function jsonSchema(v, depth = 0) {
  if (v?.k !== 'obj') return unknown();
  const p = v.props;
  if (p.has('$ref')) return unknown();
  if (p.has('enum') || p.has('const')) return { type: 'choice', values: p.get('enum')?.items ?? [p.get('const')] };
  for (const k of ['anyOf', 'oneOf']) if (p.has(k)) return p.get(k).k === 'arr' ? { type: 'union', of: p.get(k).items } : unknown();
  if (p.has('allOf')) return p.get('allOf').k === 'arr' ? { type: 'all', of: p.get('allOf').items } : unknown();
  let t = p.get('type');
  if (t?.k === 'arr') {
    const kinds = t.items.filter((i) => isStr(i) && i.v !== 'null');
    // ['integer', 'string']: what bounds the one says nothing of the other.
    if (kinds.length > 1) return { type: 'union', of: kinds.map((k) => ({ ...v, id: undefined, memo: undefined, props: new Map([...p, ['type', k]]) })) };
    [t] = kinds;
  }
  switch (textOf(t)) {
    case 'object': {
      const extra = p.get('additionalProperties');
      // patternProperties: { '^[a-z]+$': ... } takes names nobody wrote down.
      const named = settled(p.get('patternProperties') ?? { k: 'c' });
      const spelt = named.k === 'obj' ? [...named.props].map(([k, w]) => [k.match(/^\^(?:([\w-]+)|\((?:\?:)?([\w-]+(?:\|[\w-]+)*)\))\$$/), w]) : [];
      if (spelt.some(([m]) => !m)) return objectOf(p.get('properties'), 'loose');
      if (spelt.length) {
        const given = settled(p.get('properties') ?? { k: 'c' });
        const props = new Map([...spelt.flatMap(([m, w]) => (m[1] ?? m[2]).split('|').map((k) => [k, w])), ...(given.k === 'obj' ? given.props : [])]);
        return objectOf({ k: 'obj', props, spread: given.spread ?? [] }, extra?.k === 'c' && extra.v === false ? 'closed' : 'loose');
      }
      if (!p.has('properties')) return extra?.k === 'c' && extra.v === false ? { type: 'object', fields: new Map(), extra: 'strict', open: false } : { type: extra?.k === 'obj' ? 'record' : 'any', of: extra };
      const o = objectOf(p.get('properties'), extra?.k === 'c' && extra.v === false ? 'closed' : 'loose');
      return { ...o, required: p.get('required')?.items?.filter(isStr).map((i) => i.v) ?? [] };
    }
    case 'string': return jsonString(p);
    case 'number': case 'integer': return { type: 'number', max: num(p.get('maximum')) ?? num(p.get('exclusiveMaximum')), min: num(p.get('minimum')) ?? num(p.get('exclusiveMinimum')) };
    case 'boolean': case 'null': return { type: textOf(t) };
    case 'array': return { type: 'array', of: p.get('items'), max: num(p.get('maxItems')) };
    default: return v.spread.length || !t ? (p.has('properties') ? { ...objectOf(p.get('properties'), 'loose') } : unknown()) : unknown();
  }
}

// The schema of one field of a schema, null when the schema has no such
// field and drops what it does not name.
export function fieldOf(s, k, depth = 0) {
  if (!s || depth > 8) return unknown();
  if (s.type === 'object') { if (s.fields.has(k)) return schemaOf(s.fields.get(k)); return s.open || s.extra === 'loose' ? unknown() : null; }
  if (s.type === 'array') return k === 'length' ? { type: 'number' } : schemaOf(s.of);
  if (s.type === 'record') return schemaOf(s.of);
  if (s.type === 'union' || s.type === 'all') {
    const each = s.of.map((v) => fieldOf(schemaOf(v), k, depth + 1)).filter(Boolean);
    return !each.length ? null : each.length === 1 ? each[0] : s.type === 'all' ? each.find((e) => e.type) ?? unknown() : { type: 'union', of: [], read: each };
  }
  return unknown();
}

// Whether every text and list a schema lets through has a limit:
// { ok }, { free: path } naming one with none, or { why } when it cannot
// be told.
export function bounds(s, path = '', depth = 0) {
  if (!s?.type || depth > 12) return { why: `the schema of ${path || 'the input'} could not be read` };
  const all = (list) => list.find((r) => r.free !== undefined) ?? list.find((r) => r.why) ?? { ok: true };
  switch (s.type) {
    case 'string': case 'file': return typeof s.max === 'number' ? { ok: true } : s.max?.v ? { why: `the limit on ${path || 'the input'} is not a number that could be read` } : { free: path };
    case 'array': return typeof s.max === 'number' ? bounds(schemaOf(s.of), `${path}[]`, depth + 1) : { free: path };
    case 'object': {
      if (s.extra === 'loose') return { free: path };
      if (s.open) return { why: `the schema of ${path || 'the input'} could not be read whole` };
      return all([...s.fields].map(([k, v]) => bounds(schemaOf(v), path ? `${path}.${k}` : k, depth + 1)));
    }
    case 'union': case 'all': { const each = (s.read ?? s.of.map((v) => schemaOf(v))).map((e) => bounds(e, path, depth + 1)); return s.type === 'all' ? each.find((e) => e.ok) ?? all(each) : all(each); }
    case 'record': case 'any': return { free: path };
    case 'tuple': return all(s.items.map((v, i) => bounds(schemaOf(v), `${path}[${i}]`, depth + 1)));
    default: return { ok: true };
  }
}
