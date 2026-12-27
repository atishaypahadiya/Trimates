// What a table's own declaration says of its columns: which hold a value
// nobody can guess, which name another table's row, which are counted up. A
// name says what somebody meant by a column; its declaration, what it holds.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../env.js';
import { decode, perFile } from '../isolate.js';
import { projectOf } from '../refs.js';
import { apps } from './index.js';
import { specOf } from './known.js';
import { accesses, find } from './judge.js';
import { chain, isStr, settled } from './values.js';

export const OWNER = /^(?:user_?id|owner_?id|owner|author_?id|author|account_?id|created_?by|customer_?id|member_?id|profile_?id|uid)$/i;
export const OWNS = /^(?:(?:user|owner|author|account|customer|member|patient|student|client|contact|recipient|subscriber)_?(?:id|email)|owned_?by|assignee_?id)$/i;
export const PEOPLE = /^(?:users?|accounts?|profiles?|members?|customers?)$/;
export const plain = (s) => (s ?? '').replace(/["`_\s]/g, '').toLowerCase();
// notes, note, noteTable and tbl_note are one table.
export const tableName = (s) => plain(s).replace(/^tbl/, '').replace(/(?:table|model|schema)$/, '').replace(/ies$/, 'y').replace(/(?<!s)s$/, '');

const RANDOM = /defaultRandom|gen_random_(?:uuid|bytes)|uuid_generate|random_?uuid|random_?bytes|getRandomValues|nanoid|createId|\bcuid2?\b|\bulid\b|\buuid(?:v?[47])?\b/i;
const COUNTED = /\b(?:big|small)?serial\b|auto_?increment|generated\s+(?:always|by\s+default)\s+as\s+identity|generatedAlwaysAsIdentity|generatedByDefaultAsIdentity/i;
const CLOCK = /^(?:Date|now|getTime|valueOf|String|Number|toString|Math|floor|round)$/;
const NONE = { random: false, counted: false, unique: false, to: null };
const said = (text, to = null) => ({ random: RANDOM.test(text), counted: COUNTED.test(text), unique: /\bunique\b|primary\s*key|primaryKey|@id\b/i.test(text), to });

// The names in a function handed to a column: () => users.id, () => nanoid().
const namesIn = (f) => (f?.k === 'fn' && f.node ? [...JSON.stringify(f.node.body ?? f.node, (k, v) => (k === 'loc' ? undefined : v)).matchAll(/"name":"([^"]+)"/g)].map((m) => m[1]) : []);
const kept = new WeakMap();
// Drizzle: pgTable('notes', { id: uuid('id').primaryKey().defaultRandom() }).
function ofCall(table) {
  if (kept.has(table)) return kept.get(table);
  const out = new Map();
  kept.set(table, out);
  const c = settled(table.args?.[1] ?? { k: 'c' });
  if (c.k === 'obj') for (const [k, v] of c.props) {
    if (v.k !== 'x') continue;
    const links = chain(v).filter((l) => l.args);
    const refs = links.find((l) => l.name === 'references');
    const def = { at: v, ...said(links.map((l) => [l.name, ...(l.name === 'references' ? [] : l.args.flatMap(namesIn))].join(' ')).join(' '), refs ? namesIn(refs.args[0])[0] ?? null : null) };
    // uuid('id').$defaultFn(() => String(Date.now())): what fills it can be
    // counted, whatever its type is called.
    const fills = links.filter((l) => /^\$default(?:Fn)?$/.test(l.name)).flatMap((l) => l.args.flatMap(namesIn));
    if (fills.some((n) => /^(?:Date|now)$/.test(n)) && fills.every((n) => CLOCK.test(n))) Object.assign(def, { random: false, counted: true });
    out.set(plain(k), def);
    const name = links.flatMap((l) => l.args.slice(0, 1)).find(isStr);
    if (name) out.set(plain(name.v), def);
  }
  return out;
}

// Where a table and each of its columns are declared, for a reason to rest on.
function placed(cols, file, text, { index, 0: whole }) {
  const line = (at) => text.slice(0, at).split('\n').length;
  cols.at = { file, line: line(index) };
  for (const [name, def] of cols.defs) def.at = { file, line: line(index + Math.max(0, whole.search(new RegExp(`(?<![\\w$])${[...name].map((c) => (c === '$' ? '\\$' : c)).join('_*')}(?![\\w$])`, 'i')))) };
  return cols;
}
// SQL and Prisma, whose text is the declaration: [name, the rest of it].
export function fromText(columns) {
  const out = new Map();
  for (const [name, text] of columns) out.set(plain(name), { typed: text.match(/^\s*([A-Za-z]\w*)/)?.[1] ?? null, filled: /not\s+null|notNull|primary/i.test(text), ...said(text, text.match(/\breferences\s+(?:"?\w+"?\.)?"?(\w+)/i)?.[1] ?? null) });
  return out;
}

// What is declared of a column of the table an access names. cols are the names
// the project's SQL or Prisma schema gives, with defs beside them.
export const declared = (op, cols, column) => (op?.declares && ofCall(op.declares).get(plain(column))) ?? cols?.defs?.get(plain(column)) ?? NONE;
export const makesRandom = (name) => RANDOM.test(name ?? '') || /^(?:generate|make|create|new|random)\w*(?:token|secret|code|key|nonce)$/i.test(name ?? '');

// The columns some route fills with something random: invites.token = nanoid().
// table -> Map of columns, each as plain() has it, to what fills it.
const filled = new WeakMap();
export function randomlyFilled(root) {
  const read = apps(root);
  if (filled.has(read)) return filled.get(read);
  const out = new Map();
  filled.set(read, out);
  for (const r of read.routes) for (const { op } of accesses(r.trace)) if (op.write && op.table) for (const row of op.rows) {
    const o = settled(row);
    if (o.k !== 'obj') continue;
    for (const [k, v] of o.props) if (find(v, (w) => !!w.call && makesRandom(w.name))) { const t = tableName(op.table); if (!out.has(t)) out.set(t, new Map()); out.get(t).set(plain(k), find(v, (w) => !!w.call && makesRandom(w.name))); }
  }
  return out;
}

// The same length, so that a place in it is the file's.
const noComments = (text) => text.replace(/'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === "'" ? m : m.replace(/[^\n]/g, ' ')));

// The SQL files under root, each with the tables it creates and their
// columns: [{ dir, tables: Map(name -> columns) }], dir being the file's
// directory. A column added later stands in added: the token reader's routes
// were never told of those.
export function sqlFilesOf(root, gaps) {
  const out = [];
  for (const file of walk(root, (n) => n.endsWith('.sql'))) perFile(gaps, file, () => {
    const text = noComments(decode(readFileSync(join(root, file))));
    const tables = new Map();
    for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?([A-Za-z_][\w$]*)"?\.)?"?([A-Za-z_][\w$]*)"?\s*\(([\s\S]*?)\);/gi)) {
      const cols = m[3].split(/,(?![^(]*\))/).map((c) => c.trim().match(/^"?([A-Za-z_][\w$]*)"?/)?.[1]).filter(Boolean);
      cols.defs = fromText(m[3].split(/,(?![^(]*\))/).map((c) => { const [, unique, key, to] = c.match(/^\s*(?:constraint\s+\S+\s+)?(?:unique\s*\(\s*["`]?(\w+)["`]?\s*\)|foreign\s+key\s*\(\s*["`]?(\w+)["`]?\s*\)\s*(references\s+[\s\S]*))/i) ?? []; return unique ? [unique, 'unique'] : key ? [key, to] : c.trim().match(/^["`]?([A-Za-z_][\w$]*)["`]?([\s\S]*)/)?.slice(1); }).filter(Boolean));
      placed(cols, file, text, m);
      tables.set(m[2].toLowerCase(), cols);
    }
    const added = [...text.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:["`]?\w+["`]?\.)?["`]?(\w+)["`]?\s+add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?["`]?(?!(?:constraint|primary|foreign|unique|check|index)\b)(\w+)["`]?([^;]*)/gi)].flatMap((m) => {
      const [first, ...more] = m[3].split(/,(?![^(]*\))/);
      return [[m[2], first], ...more.map((c) => c.match(/^\s*add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?["`]?(?!(?:constraint|primary|foreign|unique|check|index)\b)(\w+)["`]?([\s\S]*)/i)?.slice(1)).filter(Boolean)].map(([c, rest]) => [m[1].toLowerCase(), c, rest]);
    });
    out.push({ file, tables, added });
  });
  return out;
}

// The tables a project sees: those created by SQL in the project itself
// and in the directories above it (a monorepo's shared migrations), never
// a sibling project's. project is projectOf's directory ('.' at the root),
// or null for a file in no project.
export function tablesFor(root, sql, project, cache) {
  const key = project ?? '\0';
  if (cache.has(key)) return cache.get(key);
  const out = new Map();
  for (const s of sql) {
    const own = projectOf(root, s.file);
    const visible = own === project || own === null || own === '.' || (project !== null && project.startsWith(`${own}/`));
    if (!visible) continue;
    for (const [t, cols] of s.tables) out.set(t, cols);
    (out.added ??= []).push(...s.added);
  }
  cache.set(key, out);
  return out;
}

// token String @unique @default(uuid()), and which column holds a relation's id.
function ofModel(text) {
  const defs = fromText([...text.matchAll(/^\s*([A-Za-z_]\w*)\s+([A-Za-z].*)$/gm)].map((q) => [q[1], q[2]]));
  for (const [, to, by] of text.matchAll(/^\s*\w+\s+([A-Z]\w*)\??\s+@relation\([^)]*fields:\s*\[\s*(\w+)\s*\]/gm)) if (defs.has(plain(by))) defs.get(plain(by)).to = to;
  return defs;
}
// The tables Prisma's schema declares: name -> columns.
export function modelsOf(root, gaps) {
  const out = new Map();
  const kinds = new Map();
  for (const file of walk(root, (n) => n.endsWith('.prisma'))) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    for (const m of text.matchAll(/^\s*model\s+(\w+)\s*\{([\s\S]*?)^\s*\}/gm)) out.set(m[1].toLowerCase(), placed(Object.assign([...m[2].matchAll(/^\s*([A-Za-z_]\w*)\s+[A-Za-z]/gm)].map((q) => q[1]), { defs: ofModel(m[2]) }), file, text, m)), kinds.set(m[1].toLowerCase(), [...m[2].matchAll(/^\s*(\w+)\s+([A-Z]\w*)\??\s+@relation/gm)].map((q) => [q[1], q[2].toLowerCase()]));
  });
  // An invoice has no owner of its own, its subscription has.
  for (const [name, cols] of out) cols.kinds = kinds.get(name) ?? [];
  for (const [name, cols] of out) cols.through = () => kinds.get(name)?.find(([, to]) => PEOPLE.test(to) || out.get(to)?.some((c) => OWNER.test(c) || OWNS.test(c)))?.[0] ?? null;
  return out;
}


// crew_members(user_id, crew_id, role): a table that does nothing but put users
// in something says that it is a group, whatever its name.
const HOW_PLACED = /^(?:_?id|uuid|role|status|state|position|permissions?|is_?(?:admin|owner|active|default)|(?:joined|invited|added|created|updated|accepted|deleted|left)_?(?:at|on|by|date)|i?serial)$/i;
// One that also says what part each has in it is no list of favourites.
const RANKS = /^(?:\w+_)?(?:role|permissions?|rank)$/i;
function pairedIn(cols) {
  const rest = cols.filter((c) => !HOW_PLACED.test(c) && !OWNER.test(c));
  return cols.some((c) => OWNER.test(c)) && rest.length && new Set(rest.map(plain)).size === 1 && /\w(?:_id|Id)$/.test(rest[0]) ? [plain(rest[0])] : [];
}
// The columns of a table by whatever declares it, for the file of a route:
// { of(op), named(table) }, null where nothing that was read does.
export function columnsIn(root, gaps, sql = sqlFilesOf(root, gaps), seen = new Map()) {
  const models = modelsOf(root, gaps);
  const whole = new Map();
  const drizzle = new Map();
  for (const r of apps(root).routes) for (const { op } of accesses(r.trace)) if (op.declares && op.columns && !drizzle.has(tableName(op.table))) drizzle.set(tableName(op.table), Object.assign([...op.columns], { at: op.declares, defs: ofCall(op.declares) }));
  // Prisma's schema is the table as it stands: SQLite's migrations drop one and
  // rename another, and what they made first is what the SQL alone would say.
  const isPrisma = (op) => op.links.some((l) => /^@prisma\/|\.prisma\//.test(specOf(l.v) ?? ''));
  return (file) => {
    const project = projectOf(root, file);
    const tables = tablesFor(root, sql, project, seen);
    if (!whole.has(tables)) {
      const all = new Map(tables);
      for (const [t, column, text] of tables.added ?? []) if (all.has(t)) { const had = all.get(t); all.set(t, Object.assign([...had, column], { at: had.at, defs: new Map([...had.defs, ...fromText([[column, text]])]) })); }
      whole.set(tables, all);
    }
    const all = whole.get(tables);
    const model = (t) => models.get(t?.replace(/_/g, '')) ?? null;
    let byName = null;
    let paired = null;
    const every = () => byName ??= new Map([...[...models].map(([k, c]) => [tableName(k), c]), ...[...all].map(([k, c]) => [tableName(k), c]), ...drizzle]);
    return {
      of: (op) => op.columns ?? (isPrisma(op) ? model(op.table) : null) ?? all.get(op.table) ?? model(op.table),
      named: (t) => every().get(tableName(t)) ?? null,
      // Of whichever tables have such a column: { guests: { some: { accessToken } } }
      // asks another table than the one it is asked of.
      everywhere: (column) => [...every().values()].map((c) => c.defs?.get(plain(column))).filter(Boolean),
      groups: () => paired ??= Object.assign(new Set([...every().values()].flatMap(pairedIn)), { ranked: new Set([...every().values()].filter((c) => c.some((k) => RANKS.test(k))).flatMap(pairedIn)) }),
    };
  };
}

// new Schema({ email: String, role: String }), which a mongoose model is made with.
export function ofMongoose(op) {
  const s = settled(op?.declares?.args?.[1] ?? { k: 'c' });
  const o = s.k === 'x' && s.name === 'Schema' ? settled(s.args?.[0] ?? { k: 'c' }) : null;
  return o?.k === 'obj' && !o.spread.length ? [...o.props.keys()] : null;
}
