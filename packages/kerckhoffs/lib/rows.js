// Which columns of which stored rows an answer carries, read by following
// the answer back to the query that filled it (lib/flow.js has the files and
// their names). A column that the code picks out, leaves out or deletes is
// taken as it does so. Read: Prisma, Drizzle, Mongoose, Sequelize, Supabase's
// client, and SQL written as text.
//
// Not followed: a value kept on an object, one that a package's function
// hands back, and a table whose declaration is not in the repository. What is
// not followed is left out of the answer, and never guessed.

import { isAside } from './aside.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from './env.js';
import { decode } from './isolate.js';
import { bare, children } from './flow.js';
import { fromText, plain, sqlFilesOf, tableName } from './app/columns.js';
import { apps } from './app/index.js';
import { projectOf } from './refs.js';
import { routesIn } from './routes.js';

// routesIn without what may be Hono's or Fastify's. lib/app/ claims the lines
// it reads, and a plugin that nothing was seen to register it only names as
// not read: taken for Express here, its hooks would go unseen.
export function ownRoutes(root, file, text, tokens) {
  const read = routesIn(file, text, tokens);
  if (!apps(root).projects.has(projectOf(root, file) ?? '.') || /['"]express['"]/.test(text)) return read;
  return { ...read, routes: read.routes.filter((r) => r.kind) };
}

const FN = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod|ClassPrivateMethod)$/;
export const isFn = (n) => !!n && FN.test(n.type);
const isCall = (n) => n?.type === 'CallExpression' || n?.type === 'OptionalCallExpression';
const isMember = (n) => n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression';
export const keyOf = (p) => { const k = p?.key ?? p; return !k || p?.computed && k.type === 'Identifier' ? null : k.type === 'Identifier' ? k.name : k.type === 'StringLiteral' || k.type === 'NumericLiteral' ? String(k.value) : null; };
const DEEP = 40;
// The expressions one answer may be followed through before it is given up.
const STEPS = 20_000;
const WRITES_OUT = /\btoJSON\b/;
const ONLY_ADDS = /\b(?:toJSON|toObject)['"]?\s*[:,]\s*\{(?:\s*(?:virtuals|getters|versionKey|flattenMaps|minimize)\s*:\s*(?:true|false)\s*,?)*\s*\}/g;
const NONE = { k: 'none' };

// The calls and names an expression is chained from, first to last.
export function linksOf(node) {
  const links = [];
  let n = bare(node);
  for (;;) {
    if (isCall(n) || n?.type === 'NewExpression') {
      const callee = bare(n.callee);
      if (n.type === 'NewExpression' || !isMember(callee)) { links.unshift({ name: callee?.type === 'Identifier' ? callee.name : null, args: n.arguments, node: n, first: true, made: n.type === 'NewExpression' }); return { root: callee, links }; }
      links.unshift({ name: callee.computed && callee.property.type !== 'StringLiteral' ? null : callee.property.name ?? callee.property.value, args: n.arguments, node: n });
      n = bare(callee.object);
    } else if (isMember(n)) { links.unshift({ name: n.computed && n.property.type !== 'StringLiteral' ? null : n.property.name ?? n.property.value ?? null, node: n }); n = bare(n.object); } else return { root: n, links };
  }
}

// ---- Tables ----

const table = (name, more = {}) => ({ name, cols: new Map(), rels: new Map(), ...more });
const LISTS = /^(?:pg|mysql|sqlite|singlestore|gel)Table$/;

export class Rows {
  constructor(flow, files) {
    this.flow = flow;
    this.root = flow.root;
    this.files = files;
    this.declaredAt = new Map();
    this.fresh();
  }

  // Called before each answer: what was followed for one is not kept for all.
  fresh() { this.had = new WeakMap(); this.steps = 0; this.cut = false; }

  get prisma() {
    if (this.models) return this.models;
    this.models = new Map();
    for (const file of walk(this.root, (n) => n.endsWith('.prisma'))) {
      let text;
      try { text = decode(readFileSync(join(this.root, file))); } catch { continue; }
      for (const m of text.matchAll(/^\s*model\s+(\w+)\s*\{([\s\S]*?)^\s*\}/gm)) {
        const t = table(m[1], { kind: 'prisma', file, line: text.slice(0, m.index).split('\n').length + (m[0].match(/^\s*\n/) ? 1 : 0) });
        const lines = [...m[2].matchAll(/^\s*([A-Za-z_]\w*)\s+([A-Za-z]\w*)(\[\])?(\?)?(.*)$/gm)];
        const defs = fromText(lines.map((l) => [l[1], l[0]]));
        for (const [, name, type, many, empty] of lines) t.cols.set(name, { name, type, list: !!many, ...defs.get(plain(name)), empty: !!empty });
        this.models.set(m[1].toLowerCase(), t);
      }
    }
    for (const t of this.models.values()) for (const [name, c] of t.cols) if (this.models.has(c.type.toLowerCase())) { t.cols.delete(name); t.rels.set(name, { to: this.models.get(c.type.toLowerCase()), many: c.list }); }
    return this.models;
  }

  get sql() {
    if (this.tables) return this.tables;
    this.tables = new Map();
    for (const s of sqlFilesOf(this.root, [])) {
      for (const [name, cols] of s.tables) {
        if (this.tables.has(tableName(name))) continue;
        const t = table(name, { kind: 'sql', file: cols.at.file, line: cols.at.line });
        for (const c of cols) if (!/^(?:constraint|primary|foreign|unique|check|index|key|exclude)$/i.test(c)) t.cols.set(c, { name: c, ...cols.defs.get(plain(c)) });
        this.tables.set(tableName(name), t);
      }
      for (const [name, column, text] of s.added) this.tables.get(tableName(name))?.cols.set(column, { name: column, ...fromText([[column, text]]).get(plain(column)) });
    }
    // CREATE TABLE in a string that the program runs as it starts.
    for (const file of this.files) {
      const text = this.flow.text(file);
      if (!text || !/create\s+table/i.test(text)) continue;
      for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?[`"\\]*(?:\w+\.)?[`"\\]*(\w+)[`"\\]*\s*\(([\s\S]*?)\)\s*(?:;|`|"|'|\)|engine)/gi)) {
        if (this.tables.has(tableName(m[1]))) continue;
        const t = table(m[1], { kind: 'sql', file, line: text.slice(0, m.index).split('\n').length });
        for (const c of m[2].split(/,(?![^(]*\))/)) { const q = c.trim().match(/^[`"\\]*([A-Za-z_]\w*)[`"\\]*\s+([\s\S]*)/); if (q && !/^(?:constraint|primary|foreign|unique|check|index|key)$/i.test(q[1])) t.cols.set(q[1], { name: q[1], ...fromText([q.slice(1)]).get(plain(q[1])) }); }
        if (t.cols.size > 1) this.tables.set(tableName(m[1]), t);
      }
    }
    return this.tables;
  }

  // new PrismaClient({ omit: { user: { password: true } } }): model -> columns
  // that no answer of the client's has.
  get omitted() {
    if (this.leftOut) return this.leftOut;
    this.leftOut = new Map();
    // Which client a query runs on is not followed: only what every client of
    // the app leaves out is taken to be left out.
    const clients = [];
    for (const file of this.files) {
      const text = this.flow.text(file);
      if (!text || !/PrismaClient\s*(?:<[^>]*>)?\s*\(/.test(text) || isAside(file) || /(?:^|\/)(?:prisma|scripts?|seeds?)\/|(?:^|\/)seed\.[cm]?[jt]s$/.test(file)) continue;
      const f = this.flow.open(file);
      for (const c of f?.calls.get('PrismaClient') ?? []) clients.push(new Map((this.object(this.prop(this.object(c.arguments[0], f), 'omit'), f)?.properties ?? []).map((p) => [keyOf(p)?.toLowerCase(), (this.object(p.value, f)?.properties ?? []).filter((q) => bare(q.value)?.value === true).map(keyOf)])));
    }
    for (const [model, cols] of clients[0] ?? []) this.leftOut.set(model, cols.filter((c) => clients.every((m) => m.get(model)?.includes(c))));
    return this.leftOut;
  }

  // Drizzle tables by the name they are kept under, for db.query.users.
  get drizzle() {
    if (this.lists) return this.lists;
    this.lists = new Map();
    const relations = [];
    for (const file of this.files) {
      if (!/(?:Table|relations)\s*\(/.test(this.flow.text(file) ?? '') || !/drizzle-orm/.test(this.flow.text(file))) continue;
      const f = this.flow.open(file);
      if (!f) continue;
      for (const [name, b] of f.top.names) {
        const init = b.kind === 'var' && !b.path.length ? bare(b.init) : null;
        if (!isCall(init)) continue;
        const t = this.declared(init, f);
        if (t) this.lists.set(name, t);
        else if (bare(init.callee).name === 'relations') relations.push([init, f]);
      }
    }
    for (const [n, f] of relations) {
      const t = this.declared(this.flow.def(n.arguments[0], f)?.node, f);
      const fn = bare(n.arguments[1]);
      const body = isFn(fn) ? bare(fn.body.type === 'BlockStatement' ? fn.body.body.find((s) => s.type === 'ReturnStatement')?.argument : fn.body) : null;
      if (t && body?.type === 'ObjectExpression') for (const p of body.properties) {
        const c = bare(p.value);
        if (!isCall(c) || !/^(?:one|many)$/.test(bare(c.callee).name ?? '')) continue;
        const d = this.flow.def(c.arguments[0], f);
        const to = d && this.declared(d.node, d.f);
        if (to) t.rels.set(keyOf(p), { to, many: bare(c.callee).name === 'many' });
      }
    }
    return this.lists;
  }

  // The table a node declares: pgTable('users', { ... }), model('User', new
  // Schema({ ... })), sequelize.define('user', { ... }).
  declared(node, f) {
    const n = bare(node);
    if (!n || !f) return null;
    if (this.declaredAt.has(n)) return this.declaredAt.get(n);
    this.declaredAt.set(n, null);
    let t = null;
    if (n.type === 'LogicalExpression') t = this.declared(n.right, f) ?? this.declared(n.left, f);
    else if (n.type === 'ClassDeclaration') t = this.initialised(n, f);
    else if (isCall(n)) {
      const { root, links } = linksOf(n);
      const last = links.at(-1);
      const name = last.name;
      const [first, second] = last.args ?? [];
      const at = { file: f.file, line: n.loc.start.line };
      if (LISTS.test(name ?? '') || name === 'table' && links.length === 2 && /schema/i.test(root?.name ?? '')) {
        t = table(bare(first)?.value ?? '', { kind: 'drizzle', ...at });
        if (this.object(second, f)?.properties.some((p) => p.type === 'SpreadElement')) t.spread = true;
        for (const p of this.object(second, f)?.properties ?? []) if (keyOf(p)) {
          const said = linksOf(p.value).links;
          t.cols.set(keyOf(p), { name: keyOf(p), as: bare(said[0]?.args?.[0])?.value, ...fromText([['c', said.map((l) => `${l.name} ${this.words(l.args)}`).join(' ')]]).get('c'), type: said[0]?.name });
        }
      } else if (name === 'model' && first && bare(first).type === 'StringLiteral' && second) {
        t = this.schema(second, f, table(bare(first).value, { kind: 'mongoose', ...at }));
      } else if (name === 'define' && first && bare(first).type === 'StringLiteral' && second) t = this.attributes(second, f, table(bare(first).value, { kind: 'sequelize', ...at }), last.args[2]);
    }
    this.declaredAt.set(n, t);
    return t;
  }

  // The call or the new that a name stands for, in whichever file: flow's
  // def() stops at a package's class, and the arguments are what is wanted.
  madeAt(node, f, depth = 0) {
    const n = bare(node);
    if (!n || !f || depth > 8) return null;
    if (n.type !== 'Identifier') return { node: n, f };
    const b = this.flow.lookup(n.top ? f.top : this.flow.scopeOf(f, n), n.name);
    if (b?.kind === 'var' && b.init && !b.path.length) return this.madeAt(b.init, f, depth + 1);
    if (b?.kind !== 'import') return null;
    let m = this.flow.module(f.file, b.from).f;
    let want = b.want;
    for (let k = 0; m && k < 8; k++) {
      const e = m.exports.get(want);
      if (e?.node) return this.madeAt(e.node, m, depth + 1);
      if (e?.name) return this.madeAt({ type: 'Identifier', name: e.name, top: true }, m, depth + 1);
      if (!e?.from) return null;
      want = e.want;
      m = this.flow.module(m.file, e.from).f;
    }
    return null;
  }

  words(args) { return (args ?? []).map((a) => { const n = bare(a); return isFn(n) || isCall(n) ? JSON.stringify(n, (k, v) => (k === 'loc' ? undefined : v)).match(/(?<="name":")[^"]+/g)?.join(' ') ?? '' : ''; }).join(' '); }

  object(node, f) {
    const n = bare(node);
    if (n?.type === 'ObjectExpression') return n;
    const d = n && this.flow.def(n, f);
    return bare(d?.node)?.type === 'ObjectExpression' ? bare(d.node) : null;
  }

  schema(node, f, t) {
    const d = this.madeAt(node, f);
    const n = d?.node;
    if (n?.type !== 'NewExpression' || !/Schema$/.test(linksOf(n).links[0].name ?? n.callee.property?.name ?? '')) return null;
    const o = this.object(n.arguments[0], d.f);
    if (!o) return null;
    for (const p of o.properties) {
      const key = keyOf(p);
      if (!key) continue;
      let v = bare(p.value);
      const list = v?.type === 'ArrayExpression';
      if (list) v = bare(v.elements[0]);
      const own = v?.type === 'ObjectExpression' ? v.properties : [];
      const get = (k) => bare(own.find((q) => keyOf(q) === k)?.value);
      const ref = get('ref')?.value;
      if (ref) t.rels.set(key, { ref, many: list, ofId: true });
      else t.cols.set(key, { name: key, type: (v?.type === 'ObjectExpression' ? get('type') : v)?.name ?? null, hidden: get('select')?.value === false });
    }
    if (o.properties.some((p) => p.type === 'SpreadElement') || /\.plugin\s*\(|schema\w*\s*\.\s*add\s*\(/i.test(d.f.text)) t.spread = true;
    if (this.schemaDrops(d.f, n)) t.drops = true;
    t.cols.set('_id', { name: '_id' });
    return t;
  }

  // toJSON: { transform }, schema.methods.toJSON: what they leave out is not
  // read, so whether a column is sent is in doubt. { virtuals: true } only adds.
  schemaDrops(f, n) { return WRITES_OUT.test(f.text.replace(ONLY_ADDS, '')) || !!n.arguments[1] && this.object(n.arguments[1], f) === null; }

  attributes(node, f, t, options) {
    const o = this.object(node, f);
    if (!o) return null;
    for (const p of o.properties) if (keyOf(p)) t.cols.set(keyOf(p), { name: keyOf(p), type: f.text.slice(p.value?.start ?? p.start, p.end).match(/\b(?:DataTypes|Sequelize|DT)\.(\w+)/)?.[1] ?? null, ...(/autoIncrement/.test(f.text.slice(p.start, p.end)) ? { counted: true } : {}) });
    if (o.properties.some((p) => p.type === 'SpreadElement')) t.spread = true;
    if (options && /defaultScope/.test(f.text.slice(options.start, options.end)) || WRITES_OUT.test(f.text)) t.drops = true;
    t.cols.set('id', t.cols.get('id') ?? { name: 'id', counted: true });
    return t;
  }

  // class User extends Model {} and User.init({ ... }).
  initialised(n, f) {
    const c = (f.calls.get('init') ?? []).find((x) => bare(x.callee).object?.name === n.id?.name);
    return c ? this.attributes(c.arguments[0], f, table(n.id.name, { kind: 'sequelize', file: f.file, line: c.loc.start.line }), c.arguments[1]) : null;
  }

  mongooseNamed(name) {
    if (!this.named) {
      this.named = new Map();
      for (const file of this.files) {
        const text = this.flow.text(file);
        if (!text || !/\bmodel\s*(?:<[^>]*>)?\s*\(/.test(text)) continue;
        const f = this.flow.open(file);
        for (const c of f?.calls.get('model') ?? []) { const t = this.declared(c, f); if (t) this.named.set(t.name, t); }
      }
    }
    return this.named.get(name) ?? null;
  }

  to(rel) { return rel.to ?? (rel.ref ? this.mongooseNamed(rel.ref) : null); }

  // ---- Queries ----

  // A query as { table, pick, many, where, node, f }, or null. pick says which
  // columns come back: { all, less, cols, rels }.
  query(node, f) {
    const n = bare(node);
    if (n?.type === 'TaggedTemplateExpression') {
      const { links, root } = linksOf(n.tag);
      const name = links.at(-1)?.name ?? root?.name;
      return /^(?:sql|\$queryRaw|query|db|client|pool)$/.test(name ?? '') ? this.fromSql(n.quasi, n, f) : null;
    }
    if (!isCall(n)) return null;
    const { root, links } = linksOf(n);
    const at = (names) => links.findIndex((l) => l.args && names.test(l.name ?? ''));
    let i = at(/^(?:findMany|findFirst|findUnique|findFirstOrThrow|findUniqueOrThrow|create|update|upsert|delete)$/);
    if (i > 0 && !links[i - 1].args && links[i - 1].name) {
      const model = links[i - 1].name;
      const many = links[i].name === 'findMany';
      const arg = this.object(links[i].args[0], f);
      const write = /^(?:create|update|upsert|delete)$/.test(links[i].name);
      const known = this.prisma.get(model.toLowerCase());
      const query = links[i - 2]?.name === 'query' || root?.name === 'query';
      if (known && !query) return { table: known, many, write, pick: this.picked(arg, known, f, 'select', 'include'), where: this.prop(arg, 'where'), limits: this.prop(arg, 'take'), node: n, f, unclear: !!links[i].args[0] && !arg };
      const listed = query && this.drizzle.get(model);
      if (listed) return { table: listed, many, pick: this.picked(arg, listed, f, 'columns', 'with'), where: this.prop(arg, 'where'), node: n, f, unclear: !!links[i].args[0] && !arg };
    }
    i = at(/^from$/);
    const s = at(/^(?:select|selectDistinct|selectDistinctOn)$/);
    if (i >= 0 && s >= 0 && s < i) {
      const t = this.tableAt(links[i].args[0], f);
      if (t) {
        const joined = links.slice(i + 1).filter((l) => /Join$/.test(l.name ?? '')).map((l) => this.tableAt(l.args?.[0], f)).filter(Boolean);
        const chosen = links[s].args.length ? this.chosen(this.object(links[s].args.at(-1), f), f) : null;
        const all = { all: true, less: new Set(), cols: new Map(), rels: new Map() };
        const pick = chosen ?? (joined.length ? { cols: new Map(), rels: new Map([t, ...joined].map((x) => [x.name, { table: x, pick: all }])) } : all);
        return { table: t, joined, many: true, pick, where: links.slice(i + 1).find((l) => l.name === 'where')?.args?.[0] ?? null, node: n, f, unclear: links[s].args.length > 0 && !chosen };
      }
    }
    if (i >= 0 && s > i && bare(links[i].args[0])?.type === 'StringLiteral') return this.fromSupabase(links, i, s, root, n, f);
    i = at(/^returning$/);
    if (i > 0) {
      const w = links.find((l) => l.args && /^(?:insert|update|delete)$/.test(l.name ?? ''));
      const t = w && this.tableAt(w.args[0], f);
      if (t) return { table: t, many: false, write: true, pick: links[i].args.length ? this.chosen(this.object(links[i].args[0], f), f) ?? { cols: new Map(), rels: new Map() } : { all: true, less: new Set(), cols: new Map(), rels: new Map() }, node: n, f };
    }
    i = at(/^(?:find|findOne|findById|findAll|findByPk|findAndCountAll|findOneAndUpdate|findByIdAndUpdate|findByIdAndDelete|findOneAndDelete)$/);
    if (i >= 0) {
      const t = this.modelAt(links.slice(0, i), root, f);
      if (t) return this.fromModel(t, links, i, n, f);
    }
    i = at(/^(?:query|execute|all|get|any|many|manyOrNone|one|oneOrNone|raw|unsafe|prepare|\$queryRawUnsafe|\$queryRaw)$/);
    if (i >= 0) {
      const named = bare(links[i].args[0]);
      const text = named?.type === 'Identifier' ? bare(this.flow.def(named, f)?.node) : named?.type === 'ObjectExpression' ? bare(this.prop(named, 'text') ?? this.prop(named, 'sql')) : named?.type === 'TaggedTemplateExpression' ? named.quasi : named;
      return this.fromSql(text, n, f);
    }
    return null;
  }

  prop(o, name) { return o?.properties.find((p) => keyOf(p) === name)?.value ?? null; }

  tableAt(node, f) {
    const d = node && this.flow.def(node, f);
    return d?.node ? this.declared(d.node, d.f) : null;
  }

  modelAt(links, root, f) {
    if (root?.type !== 'Identifier') return null;
    let d = this.flow.def(root, f);
    for (const l of links) { if (!l.name || l.args) return null; d = d && this.flow.field(d, l.name, 0); }
    const t = d?.node ? this.declared(d.node, d.f) : null;
    return t && /^(?:mongoose|sequelize)$/.test(t.kind) ? t : null;
  }

  // { id: true, name: true }, and what a relation is asked for with.
  picked(arg, t, f, only, plus) {
    const pick = { all: true, less: new Set(t.kind === 'prisma' ? this.omitted.get(t.name.toLowerCase()) : []), cols: new Map(), rels: new Map() };
    if (!arg) return pick;
    const rel = (key, v) => {
      const r = t.rels.get(key);
      const to = r && this.to(r);
      if (!to || v?.type === 'BooleanLiteral' && !v.value) return;
      const own = v?.type === 'BooleanLiteral' ? null : this.object(v, f);
      pick.rels.set(key, { table: to, many: r.many, pick: this.picked(own, to, f, only, plus), unclear: v?.type !== 'BooleanLiteral' && !own });
    };
    const chosen = this.object(this.prop(arg, only), f);
    if (chosen) {
      const yes = chosen.properties.filter((p) => !(bare(p.value)?.type === 'BooleanLiteral' && !bare(p.value).value));
      if (!yes.length) for (const p of chosen.properties) pick.less.add(keyOf(p));
      else { pick.all = false; for (const p of yes) { const key = keyOf(p); if (t.cols.has(key)) pick.cols.set(key, { table: t, col: t.cols.get(key) }); else if (key) rel(key, bare(p.value)); } }
    }
    for (const p of this.object(this.prop(arg, plus), f)?.properties ?? []) if (keyOf(p)) rel(keyOf(p), bare(p.value));
    for (const p of this.object(this.prop(arg, 'omit'), f)?.properties ?? []) if (bare(p.value)?.type === 'BooleanLiteral' && !bare(p.value).value) pick.less.delete(keyOf(p)); else pick.less.add(keyOf(p));
    return pick;
  }

  // Drizzle's select({ id: users.id, owner: users }).
  chosen(o, f) {
    if (!o) return null;
    const pick = { cols: new Map(), rels: new Map() };
    for (const p of o.properties) {
      const v = bare(p.value);
      const key = keyOf(p);
      if (!key) continue;
      if (isMember(v)) { const t = this.tableAt(v.object, f); const col = t?.cols.get(v.property.name); if (col) pick.cols.set(key, { table: t, col }); } else if (v?.type === 'Identifier') { const t = this.tableAt(v, f); if (t) pick.rels.set(key, { table: t, pick: { all: true, less: new Set(), cols: new Map(), rels: new Map() } }); } else if (v?.type === 'ObjectExpression') { const inner = this.chosen(v, f); pick.rels.set(key, { table: [...inner.cols.values()][0]?.table, pick: inner }); }
    }
    return pick;
  }

  fromModel(t, links, i, n, f) {
    const verb = links[i].name;
    const byId = /ById|ByPk/.test(verb);
    const args = links[i].args;
    const pick = { all: true, less: new Set(), cols: new Map(), rels: new Map() };
    const mongo = t.kind === 'mongoose';
    const options = !mongo ? this.object(args[byId ? 1 : 0], f) : null;
    const said = (node, into, from) => {
      const v = bare(node);
      const words = v?.type === 'StringLiteral' ? v.value.split(/\s+/).filter(Boolean) : v?.type === 'ObjectExpression' ? v.properties.map((p) => (bare(p.value)?.value === 0 || bare(p.value)?.value === false ? '-' : '') + keyOf(p)) : v?.type === 'ArrayExpression' ? v.elements.map((e) => bare(e)?.value).filter(Boolean) : null;
      if (!words) return !!v;
      const plus = words.filter((w) => !/^[-+]/.test(w));
      for (const w of words) { if (w[0] === '-') into.less.add(w.slice(1)); if (w[0] === '+') (into.shown ??= new Set()).add(w.slice(1)); }
      if (plus.length && !(plus.length === 1 && plus[0] === '_id')) { into.all = false; for (const w of plus) if (from.cols.has(w)) into.cols.set(w, { table: from, col: from.cols.get(w) }); else if (from.rels.has(w)) into.kept = (into.kept ?? new Set()).add(w); }
      return false;
    };
    let unclear = !mongo && !!args[byId ? 1 : 0] && !options;
    const where = mongo || byId ? args[0] ?? null : this.prop(options, 'where');
    if (mongo) {
      if (/^find(?:One|ById)?$/.test(verb)) unclear = said(args[1], pick, t) || unclear;
      for (const l of links.slice(i + 1)) {
        if (l.name === 'select') unclear = said(l.args?.[0], pick, t) || unclear;
        else if (l.name === 'populate' && l.args) {
          const o = this.object(l.args[0], f);
          const paths = o ? [bare(this.prop(o, 'path'))?.value] : (bare(l.args[0])?.value ?? '').split?.(/\s+/) ?? [];
          for (const path of paths) {
            const r = t.rels.get(path);
            const to = r && this.to(r);
            if (!to) continue;
            const inner = { all: true, less: new Set(), cols: new Map(), rels: new Map() };
            const bad = said(o ? this.prop(o, 'select') : l.args[1], inner, to);
            pick.rels.set(path, { table: to, many: r.many, pick: inner, unclear: bad });
          }
        }
      }
    } else if (options) {
      const a = bare(this.prop(options, 'attributes'));
      if (a?.type === 'ObjectExpression') for (const e of bare(this.prop(a, 'exclude'))?.elements ?? []) pick.less.add(bare(e)?.value);
      else if (a) unclear = said(a, pick, t) || unclear;
      const inc = bare(this.prop(options, 'include'));
      for (const e of inc?.type === 'ArrayExpression' ? inc.elements : inc ? [inc] : []) {
        const o = bare(e);
        const to = this.tableAt(o?.type === 'ObjectExpression' ? this.prop(o, 'model') : o, f);
        if (!to) continue;
        const inner = { all: true, less: new Set(), cols: new Map(), rels: new Map() };
        const b = o.type === 'ObjectExpression' ? bare(this.prop(o, 'attributes')) : null;
        let bad = false;
        if (b?.type === 'ObjectExpression') for (const x of bare(this.prop(b, 'exclude'))?.elements ?? []) inner.less.add(bare(x)?.value);
        else if (b) bad = said(b, inner, to);
        pick.rels.set(o.type === 'ObjectExpression' ? bare(this.prop(o, 'as'))?.value ?? to.name : to.name, { table: to, many: true, pick: inner, unclear: bad });
      }
    }
    return { table: t, many: /^(?:find|findAll|findAndCountAll)$/.test(verb), byId, write: /And(?:Update|Delete)/.test(verb), pick, where, node: n, f, unclear };
  }

  fromSupabase(links, i, s, root, n, f) {
    const name = bare(links[i].args[0]).value;
    const t = this.sql.get(tableName(name)) ?? table(name, { unread: true });
    const text = bare(links[s].args[0]);
    const said = !text ? '*' : text.type === 'StringLiteral' ? text.value : text.type === 'TemplateLiteral' && !text.expressions.length ? text.quasis[0].value.cooked : null;
    const read = (list, of) => {
      const pick = { all: false, less: new Set(), cols: new Map(), rels: new Map() };
      for (const part of list.split(/,(?![^(]*\))/).map((p) => p.trim()).filter(Boolean)) {
        const m = part.match(/^(?:(\w+)\s*:\s*)?(\w+)(?:!\w+)*\s*\(([\s\S]*)\)$/);
        if (m) { const to = this.sql.get(tableName(m[2])) ?? table(m[2], { unread: true }); pick.rels.set(m[1] ?? m[2], { table: to, pick: read(m[3], to) }); } else if (part === '*') pick.all = true;
        else { const [as, col] = part.includes(':') ? part.split(':').map((x) => x.trim()) : [part, part]; pick.cols.set(as, { table: of, col: of.cols.get(col) ?? { name: col } }); }
      }
      return pick;
    };
    const rest = links.slice(s + 1);
    return { table: t, many: !rest.some((l) => /^(?:single|maybeSingle)$/.test(l.name ?? '')), pick: read(said ?? '', t), filters: rest.filter((l) => l.args && /^(?:eq|in|match|filter|ilike|contains|is)$/.test(l.name ?? '')).map((l) => ({ column: bare(l.args[0])?.value, value: l.args[1] })), node: n, f, wrap: 'data', supabase: root, unclear: said === null };
  }

  fromSql(text, n, f) {
    if (!text || !/^(?:StringLiteral|TemplateLiteral)$/.test(text.type)) return null;
    const holes = [];
    const said = text.type === 'StringLiteral' ? text.value : text.quasis.map((q, i) => (q.value.cooked ?? '') + (text.expressions[i] ? ` $hole${holes.push(text.expressions[i])} ` : '')).join('');
    const m = said.match(/^\s*select\s+(?:distinct\s+)?([\s\S]*?)\s+from\s+["`[]?(?:\w+["`\]]?\.["`[]?)?(\w+)["`\]]?(?:\s+(?:as\s+)?(?!where\b|join\b|left\b|right\b|inner\b|full\b|cross\b|order\b|group\b|limit\b|on\b|natural\b)(\w+))?([\s\S]*)$/i);
    if (!m) return null;
    const of = new Map();
    const add = (name, as) => { const t = this.sql.get(tableName(name)) ?? table(name, { unread: true }); of.set((as ?? name).toLowerCase(), t); of.set(name.toLowerCase(), t); return t; };
    const main = add(m[2], m[3]);
    for (const j of m[4].matchAll(/\bjoin\s+["`[]?(?:\w+["`\]]?\.["`[]?)?(\w+)["`\]]?(?:\s+(?:as\s+)?(?!on\b|using\b|where\b|left\b|join\b|inner\b)(\w+))?/gi)) add(j[1], j[2]);
    const pick = { all: false, less: new Set(), cols: new Map(), rels: new Map() };
    for (const part of m[1].split(/,(?![^(]*\))/).map((p) => p.trim())) {
      const q = part.match(/^(?:["`]?(\w+)["`]?\.)?(\*|["`]?\w+["`]?)(?:\s+(?:as\s+)?["`]?(\w+)["`]?)?$/i);
      if (!q) continue;
      const t = q[1] ? of.get(q[1].toLowerCase()) : null;
      const every = [...new Set(of.values())];
      const name = q[2].replace(/["`]/g, '');
      if (name === '*') { if (!t || t === main) pick.all = true; for (const x of t ? [t] : every) if (x !== main) for (const c of x.cols.values()) pick.cols.set(c.name, { table: x, col: c }); } else { const x = t ?? every.find((y) => y.cols.has(name)) ?? main; pick.cols.set(q[3] ?? name, { table: x, col: x.cols.get(name) ?? { name } }); }
    }
    const cond = m[4].match(/\bwhere\b([\s\S]*?)(?:\border\s+by\b|\bgroup\s+by\b|\blimit\b|$)/i)?.[1] ?? '';
    return { table: main, many: true, pick, cond, node: n, f, wrap: 'rows', sql: said };
  }

  // ---- Values ----

  // What an expression holds: { k: 'row', op, table, pick } for a stored row or
  // a list of them, { k: 'cell' } for one column, { k: 'obj' }, { k: 'alt' },
  // { k: 'fn' }, or nothing that was stored.
  value(node, f, env = null, depth = 0) {
    const n = bare(node);
    if (!n || depth > DEEP) return NONE;
    const kept = this.had.get(env ?? this) ?? new Map();
    if (kept.has(n)) return kept.get(n);
    if (++this.steps > STEPS) { this.cut = true; return NONE; }
    this.had.set(env ?? this, kept);
    kept.set(n, NONE);
    const v = this.worth(n, f, env, depth);
    kept.set(n, v);
    return v;
  }

  worth(n, f, env, depth) {
    const go = (x, e = env) => this.value(x, f, e, depth + 1);
    const op = this.query(n, f);
    if (op) return { k: 'row', op, table: op.table, pick: op.pick, unclear: op.unclear };
    switch (n.type) {
      case 'Identifier': return this.name(n, f, env, depth);
      case 'ObjectExpression': {
        const out = { k: 'obj', props: new Map(), spread: [] };
        for (const p of n.properties) if (p.type === 'SpreadElement') out.spread.push(this.but(go(p.argument), [...out.props.keys()], false)); else if (keyOf(p)) { const v = p.type === 'ObjectMethod' ? NONE : go(p.value); out.props.set(keyOf(p), v); out.spread = out.spread.map((s) => this.but(s, [keyOf(p)])); }
        return out;
      }
      case 'ArrayExpression': return this.alt(n.elements.filter(Boolean).map((e) => go(e.type === 'SpreadElement' ? e.argument : e)), true);
      case 'ConditionalExpression': return this.alt([go(n.consequent), go(n.alternate)]);
      case 'LogicalExpression': return n.operator === '&&' ? go(n.right) : this.alt([go(n.left), go(n.right)]);
      case 'AssignmentExpression': return go(n.right);
      case 'SequenceExpression': return go(n.expressions.at(-1));
      case 'ArrowFunctionExpression': case 'FunctionExpression': case 'FunctionDeclaration': case 'ObjectMethod': case 'ClassMethod': return { k: 'fn', node: n, f, env };
      case 'MemberExpression': case 'OptionalMemberExpression': {
        const of = go(n.object);
        const key = n.computed && n.property.type !== 'StringLiteral' ? '0' : n.property.name ?? n.property.value;
        if (of !== NONE) return this.member(of, key);
        const d = this.flow.def(n, f);
        return d?.node && d.node !== n ? this.value(d.node, d.f, null, depth + 1) : NONE;
      }
      case 'CallExpression': case 'OptionalCallExpression': case 'NewExpression': return this.call(n, f, env, depth);
      default: return NONE;
    }
  }

  alt(of, list = false) {
    const real = of.filter((v) => v !== NONE);
    return list ? { k: 'list', of } : real.length > 1 ? { k: 'alt', of: real } : real[0] ?? NONE;
  }

  name(n, f, env, depth) {
    const b = this.flow.lookup(n.top ? f.top : this.flow.scopeOf(f, n), n.name);
    if (!b) return NONE;
    if (b.kind === 'fn') return { k: 'fn', node: b.init, f, env };
    if (b.kind === 'import') { const d = this.flow.def(n, f); return d?.node ? this.value(d.node, d.f, null, depth + 1) : NONE; }
    let v = NONE;
    if (b.kind === 'param') { let e = env; while (e && e.fn !== b.fn) e = e.up; v = e?.args[b.index] ?? NONE; } else if (b.kind === 'var') v = this.alt([...(b.init ? [this.value(b.init, f, env, depth + 1)] : []), ...b.writes.map((w) => this.value(w, f, env, depth + 1))]);
    v = b.path.reduce((at, p) => this.member(at, p === '*' ? '0' : p), v);
    const holder = b.id && f.parent.get(b.id);
    if (holder?.type === 'RestElement') v = this.but(v, (f.parent.get(holder)?.properties ?? []).filter((p) => p !== holder).map(keyOf));
    // delete user.password, user.password = undefined
    const gone = [...f.text.matchAll(new RegExp(`\\bdelete\\s+\\(?${n.name.replace(/\$/g, '\\$')}(?:\\s+as\\s+\\w+\\))?\\??\\.(?:_doc\\.)?(\\w+)`, 'g'))].map((m) => m[1]);
    for (const p of b.puts) if (p.path.length === 1 && p.path[0] !== '*') gone.push(p.path[0]);
    if (gone.length) v = this.but(v, gone);
    const pushed = b.kind === 'var' ? b.puts.filter((p) => p.path.length === 1).map((p) => ({ key: p.path[0], v: this.value(p.node, f, env, depth + 1) })).filter((p) => p.v !== NONE) : [];
    if (pushed.length) v = this.alt([v, ...pushed.map((p) => (p.key === '*' ? { k: 'list', of: [p.v] } : { k: 'obj', props: new Map([[p.key, p.v]]), spread: [] }))]);
    return v;
  }

  // A value without some of its fields.
  but(v, names) {
    if (!names.length || v === NONE) return v;
    if (v.k === 'row') return { ...v, pick: { ...v.pick, less: new Set([...(v.pick.less ?? []), ...names]), cols: new Map([...v.pick.cols].filter(([k]) => !names.includes(k))), rels: new Map([...v.pick.rels].filter(([k]) => !names.includes(k))) } };
    if (v.k === 'obj') return { ...v, props: new Map([...v.props].filter(([k]) => !names.includes(k))), spread: v.spread.map((s) => this.but(s, names)) };
    if (v.k === 'alt') return { ...v, of: v.of.map((x) => this.but(x, names)) };
    return v;
  }

  member(v, key) {
    if (v.k === 'alt') return this.alt(v.of.map((x) => this.member(x, key)));
    if (v.k === 'list') return /^\d+$/.test(key) ? v.of.length > 1 && v.of[key] ? v.of[key] : this.alt(v.of) : NONE;
    if (v.k === 'obj') return v.props.get(key) ?? this.alt(v.spread.map((s) => this.member(s, key)));
    if (v.k !== 'row') return NONE;
    if (/^\d+$/.test(key) || key === '_doc' || key === 'dataValues' || !v.inside && (key === v.op.wrap || key === 'rows' || key === 'data' && v.op.wrap)) return v;
    const rel = v.pick.rels.get(key);
    if (rel) return { k: 'row', op: v.op, table: rel.table, pick: rel.pick, via: key, inside: true, unclear: v.unclear || rel.unclear };
    const own = v.pick.cols.get(key);
    if (own) return { k: 'cell', op: v.op, ...own, inside: v.inside };
    const col = v.pick.all && !v.pick.less.has(key) ? v.table.cols.get(key) : null;
    return col && (!col.hidden || v.pick.shown?.has(key)) ? { k: 'cell', op: v.op, table: v.table, col, inside: v.inside } : NONE;
  }

  call(n, f, env, depth) {
    const go = (x) => this.value(x, f, env, depth + 1);
    const callee = bare(n.callee);
    const name = callee?.type === 'Identifier' ? callee.name : isMember(callee) && !callee.computed ? callee.property.name : null;
    if (isMember(callee)) {
      const owner = bare(callee.object);
      if (/^(?:NextResponse|Response)$/.test(owner?.name ?? '') && name === 'json') return go(n.arguments[0]);
      if (owner?.name === 'JSON' && /^(?:stringify|parse)$/.test(name)) return go(n.arguments[0]);
      if (owner?.name === 'Promise' && /^(?:all|resolve)$/.test(name)) return go(n.arguments[0]);
      if (owner?.name === 'Object' && name === 'assign') return this.alt(n.arguments.map(go));
      if (/^(?:map|flatMap|then)$/.test(name)) {
        const of = go(callee.object);
        const fn = go(n.arguments[0]);
        const got = fn.k === 'fn' && of !== NONE ? this.run(fn, [name === 'then' ? of : this.member(of, '0')], depth) : NONE;
        return name === 'then' ? got : got === NONE ? NONE : { k: 'list', of: [got] };
      }
      if (/^(?:filter|slice|sort|reverse|toSorted|toReversed|find|findLast|at|concat|flat|exec|lean|toObject|toJSON|catch|finally|toArray|get|values|execute|limit|offset|orderBy|single)$/.test(name)) { const of = go(callee.object); if (of !== NONE) return name === 'filter' || name === 'find' ? this.sifted(of, n.arguments[0], f) : of; }
    } else if (/^(?:Response|NextResponse)$/.test(name ?? '') && n.type === 'NewExpression' || /^(?:structuredClone|String)$/.test(name ?? '')) return go(n.arguments[0]);
    let fn = callee?.type === 'Identifier' ? go(callee) : NONE;
    if (fn.k !== 'fn') { const d = this.flow.def(callee, f) ?? this.injected(callee, f); if (d?.node && isFn(bare(d.node))) fn = { k: 'fn', node: bare(d.node), f: d.f, env: null }; }
    if (fn.k !== 'fn') return NONE;
    const who = standIn(fn, n.arguments, f, this.flow);
    const got = this.run(fn, n.arguments.map(go), depth);
    return who ? this.alt([got, { k: 'as', who, node: n, f }]) : got;
  }

  // this.orders.all(), where the constructor is handed orders: OrderService, or
  // sets this.orders = new OrderService().
  injected(callee, f) {
    const held = isMember(callee) ? bare(callee.object) : null;
    if (!isMember(held) || bare(held.object)?.type !== 'ThisExpression' || held.computed) return null;
    const cls = this.flow.def(bare(held.object), f);
    const own = held.property.name;
    let of = null;
    for (const m of cls?.node.body.body ?? []) {
      if (m.kind === 'constructor') {
        for (const p of m.params) { const id = bare(p.type === 'TSParameterProperty' ? p.parameter : p); if (id?.name === own) of ??= id.typeAnnotation?.typeAnnotation?.typeName; }
        for (const s of m.body.body) if (s.expression?.type === 'AssignmentExpression' && isMember(s.expression.left) && s.expression.left.property.name === own && bare(s.expression.left.object)?.type === 'ThisExpression') { const v = bare(s.expression.right); of ??= v.type === 'NewExpression' ? v.callee : m.params.map((p) => bare(p.type === 'AssignmentPattern' ? p.left : p)).find((p) => p?.name === v.name)?.typeAnnotation?.typeAnnotation?.typeName; }
      } else if (keyOf(m) === own) of ??= m.typeAnnotation?.typeAnnotation?.typeName ?? null;
    }
    const to = of && this.flow.def(of, f);
    return to?.node && /^Class/.test(to.node.type) ? this.flow.field(to, callee.property.name, 0) : null;
  }

  // rows.filter((r) => r.published): the names asked about are kept with it.
  sifted(v, test, f) {
    const by = test && f.text.slice(test.start, test.end);
    const mark = (x) => (x.k === 'row' ? { ...x, sifted: [...(x.sifted ?? []), by] } : x.k === 'alt' ? { ...x, of: x.of.map(mark) } : x);
    return mark(v);
  }

  run(fn, args, depth) {
    if (depth > DEEP) return NONE;
    for (let e = fn.env, k = 0; e; e = e.up) if (e.fn === fn.node && ++k > 1) return NONE;
    const env = { fn: fn.node, args, up: fn.env };
    this.stack ??= [];
    if (this.stack.filter((x) => x === fn.node).length > 1) return NONE;
    this.stack.push(fn.node);
    try { return this.alt(returnsOf(fn.node).map((r) => this.value(r, fn.f, env, depth + 1))); } finally { this.stack.pop(); }
  }

  // Every column a value carries: [{ op, table, col, inside, unclear }], where
  // inside is a row reached through another. out.as is a call whose caller was
  // written in the code.
  // Plain objects out of the database, with no toJSON of the schema's.
  lean(op) {
    const { node, f } = op;
    op.lean ??= /\.lean\s*\(/.test(f.text.slice(node.start, node.end + 200).split(';')[0]);
    return op.lean;
  }

  carried(v, out = [], depth = 0) {
    if (depth > 12) return out;
    if (v.k === 'alt' || v.k === 'list') for (const x of v.of) this.carried(x, out, depth + 1);
    else if (v.k === 'obj') for (const x of [...v.props.values(), ...v.spread]) this.carried(x, out, depth + 1);
    else if (v.k === 'cell') out.push(v);
    else if (v.k === 'as') out.as = v;
    else if (v.k === 'row') {
      const { pick } = v;
      if (v.table.drops && !this.lean(v.op)) v = { ...v, unclear: true };
      if (pick.all) for (const [key, col] of v.table.cols) if (!pick.less.has(key) && !pick.cols.has(key) && (!col.hidden || pick.shown?.has(key))) out.push({ op: v.op, table: v.table, col, inside: v.inside, unclear: v.unclear, whole: true, sifted: v.sifted });
      for (const c of pick.cols.values()) out.push({ op: v.op, ...c, inside: v.inside || c.table !== v.op.table, unclear: v.unclear, sifted: v.sifted });
      for (const [key, r] of pick.rels) this.carried({ k: 'row', op: v.op, table: r.table, pick: r.pick, via: key, inside: true, unclear: v.unclear || r.unclear, sifted: v.sifted }, out, depth + 1);
    }
    return out;
  }
}

// The expressions a function gives back, without those of a function in it.
export function returnsOf(fn) {
  if (fn.body.type !== 'BlockStatement') return [fn.body];
  const out = [];
  const visit = (n) => { if (isFn(n)) return; if (n.type === 'ReturnStatement') { if (n.argument) out.push(n.argument); return; } for (const c of children(n)) visit(c); };
  for (const c of children(fn.body)) visit(c);
  return out;
}

const CALLER_PARAM = /^_?(?:user|session|caller|viewer|currentUser|authUser|actor|principal|member)$/;
const SAYS_WHO = /^(?:id|_id|sub|uid|(?:user|org|organi[sz]ation|tenant|workspace|team|account)_?id|role|email)$/i;
// getProject({ orgId: 'org_a' }, id), where getProject(user, id) asks who is
// calling: the caller is written in the code. The argument, or null.
function standIn(fn, args, f, flow) {
  for (const [i, p] of fn.node.params.entries()) {
    const name = bare(p.type === 'AssignmentPattern' ? p.left : p);
    if (name?.type !== 'Identifier' || !CALLER_PARAM.test(name.name) || !args[i]) continue;
    const given = bare(args[i]);
    const o = given.type === 'ObjectExpression' ? given : bare(flow.def(given, f)?.node);
    if (o?.type === 'ObjectExpression' && o.properties.length && o.properties.every((q) => keyOf(q) && /^(?:String|Numeric|Boolean)Literal$/.test(bare(q.value)?.type ?? '')) && o.properties.some((q) => SAYS_WHO.test(keyOf(q)))) return { param: name.name, node: args[i], f };
  }
  return null;
}

const SENDS = /^(?:json|send|jsonp|end)$/;
// What a handler answers with: [{ value, node }]. Express answers through the
// object it is handed, a Next.js route and a server action by what they return.
export function answersOf(rows, fn, f, express) {
  const out = [];
  rows.fresh();
  if (!express) {
    for (const r of returnsOf(fn)) out.push({ value: rows.value(r, f, { fn, args: [], up: null }), node: r, f });
    return out;
  }
  const visit = (body, at, env, res, depth, top) => {
    const walkIn = (n) => {
      if (isCall(n)) {
        const { root, links } = linksOf(n);
        if (root?.type === 'Identifier' && root.name === res && SENDS.test(links.at(-1).name ?? '') && links.at(-1).args?.length) out.push({ value: rows.alt(links.at(-1).args.map((a) => rows.value(a, at, env))), node: top ?? n, f });
        else {
          const k = depth < 4 ? n.arguments.findIndex((a) => bare(a)?.type === 'Identifier' && bare(a).name === res) : -1;
          const d = k >= 0 ? rows.flow.def(n.callee, at) : null;
          const to = bare(d?.node);
          if (isFn(to) && bare(to.params[k])?.type === 'Identifier') visit(to.body, d.f, { fn: to, args: n.arguments.map((a) => rows.value(a, at, env)), up: null }, bare(to.params[k]).name, depth + 1, top ?? n);
        }
        n.arguments.forEach((a) => {
          const cb = bare(a);
          if (!isFn(cb)) return;
          const name = links.at(-1).name;
          const op = rows.query(n, at);
          const of = op ? { k: 'row', op, table: op.table, pick: op.pick } : name === 'then' ? rows.value(bare(n.callee).object, at, env) : NONE;
          visit(cb.body, at, { fn: cb, args: op ? [NONE, of] : [of], up: env }, res, depth, top);
        });
        for (const c of children(n)) if (!isFn(bare(c))) walkIn(c);
        return;
      }
      if (isFn(n)) return;
      for (const c of children(n)) walkIn(c);
    };
    walkIn(body);
  };
  const res = bare(fn.params[1]);
  if (res?.type === 'Identifier') visit(fn.body, f, { fn, args: [], up: null }, res.name, 0, null);
  return out;
}

// The function that answers a route, and the file it is in.
export function handlerOf(r, file, tokens, flow) {
  const f = flow.open(file);
  if (!f) return null;
  if (r.kind) {
    let fn = null;
    for (let i = r.handler?.from ?? 0; r.handler && i <= r.handler.to && !fn; i++) {
      const s = tokens[i]?.start;
      if (!Number.isInteger(s)) continue;
      for (const n of f.parent.keys()) if (isFn(n) && n.body.start <= s && s <= n.body.end && (!fn || n.body.start >= fn.body.start)) fn = n;
      if (fn && !r.handler.name && i > r.handler.from + 6) break;
    }
    return fn && { fn, f };
  }
  const at = tokens[r.call]?.start;
  const call = [...f.calls.values()].flat().find((c) => c.start === at && c.arguments.length > 1 && bare(c.callee).property);
  const last = bare(call?.arguments.at(-1));
  const as = (n) => { if (isFn(n)) return { fn: n, f }; const d = n && flow.def(n, f); return d?.node && isFn(bare(d.node)) ? { fn: bare(d.node), f: d.f } : d?.node && d.node !== n ? wrapped(bare(d.node), d.f) : null; };
  const wrapped = (n, g) => { if (n?.type !== 'CallExpression') return null; const inner = bare(n.arguments[0]); if (isFn(inner)) return { fn: inner, f: g }; const d = inner && flow.def(inner, g); return d?.node && isFn(bare(d.node)) ? { fn: bare(d.node), f: d.f } : null; };
  // list('public'), where list gives back the handler it makes.
  const makes = (n) => { if (n?.type !== 'CallExpression') return null; const d = flow.def(n.callee, f); const fn = d?.node && bare(d.node); if (!isFn(fn)) return null; const got = returnsOf(fn).map(bare).find(isFn); return got ? { fn: got, f: d.f } : null; };
  return as(last) ?? wrapped(last, f) ?? makes(last);
}
