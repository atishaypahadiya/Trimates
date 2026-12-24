// Where a schema goes, by its name and by what is made of it, through the
// files of a repository: the older reader sees a schema and not its use, and
// one of an answer, a job or a form is held to no request.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decode } from '../isolate.js';
import { parseText } from '../parse.js';
import { isSchemaLib } from './schema.js';

const PARSE = /^(?:parse|safeParse|parseAsync|safeParseAsync|validate|validateSync|validateAsync|cast|assert|Check|Parse|Decode|is|spa)$/;
const VALIDATOR = /validat(?:or|e)|^(?:parseBody|parseQuery|jsonBody)$/i;
const ANSWER = /^(?:responses?|output|returns|[1-5](?:\d\d|xx))$/i;
const ASKED = /^(?:body|querystring|query|params|request|input)$/;
// The names a request, or a part of one, goes by.
const REQUEST = /^(?:req|request|c|ctx|context|body|rawBody|query|params|form|formData|payload|input)$/;
// What makes a schema of a schema, whatever the library.
const MAKES = /^(?:object|strictObject|looseObject|array|list|record|tuple|set|map|union|discriminatedUnion|variant|intersection|intersect|and|or|concat|pipe|extend|safeExtend|merge|assign|keys|partial|pick|omit|required|optional|nullable|nullish|lazy|preprocess|promise|openapi|meta|describe|brand|refine|transform)$/;
const FETCHES = /^(?:fetch|\$fetch|ofetch|axios|ky|got)$/;
const isFn = (n) => /Function|^(?:Object|Class)(?:Private)?Method$/.test(n.type);
const root = (n) => { let at = n; while (at && at.type !== 'Identifier') at = at.type === 'CallExpression' ? at.callee : at.object ?? at.expression ?? null; return at?.name ?? ''; };
const rank = { nothing: 0, perhaps: 1, request: 2 };
const best = (a, b) => (rank[a] >= rank[b] ? a : b);
const nameOf = (n) => n?.type === 'Identifier' ? n.name : n?.type === 'StringLiteral' || n?.type === 'NumericLiteral' ? String(n.value) : '';
const calledAs = (n) => nameOf(n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression' ? n.property : n);
// What only a type is made of is used by nothing that runs.
export const typing = (n) => /^TS/.test(n.type) && !/^TS(?:AsExpression|SatisfiesExpression|NonNullExpression|TypeAssertion|InstantiationExpression|ExportAssignment|ModuleDeclaration|ModuleBlock|ParameterProperty|EnumDeclaration|EnumBody|EnumMember)$/.test(n.type);

const kids = (n) => {
  const out = [];
  for (const k in n) if (k !== 'loc' && k !== 'extra' && !/[cC]omments$/.test(k)) { const v = n[k]; for (const c of Array.isArray(v) ? v : [v]) if (c && typeof c.type === 'string') out.push([k, c]); }
  return out;
};
// Every node that runs, with those above it: [{ n, k }], the nearest last.
function visit(program, f) {
  const open = [[program, []]];
  while (open.length) {
    const [n, up] = open.pop();
    if (typing(n)) continue;
    f(n, up);
    for (const [k, c] of kids(n)) open.push([c, [...up, { n, k }]]);
  }
}

export class Held {
  constructor(root, modules, files, parsed) {
    Object.assign(this, { root, modules, files, parsed });
    this.texts = new Map();
    this.programs = new Map();
    this.known = new Map();
  }

  text(file) {
    if (!this.texts.has(file)) { let t = ''; try { t = decode(readFileSync(join(this.root, file))); } catch { t = ''; } this.texts.set(file, t); }
    return this.texts.get(file);
  }

  program(file) {
    if (!this.programs.has(file)) { let p = this.parsed.get(file)?.program ?? null; if (!p) try { p = parseText(file, this.text(file)); } catch { p = null; } this.programs.set(file, p); }
    return this.programs.get(file);
  }

  // What the schema written at a line is held to: 'request', 'perhaps' where
  // that cannot be told, or 'nothing' that a request is.
  of(file, line, field) {
    const key = `${file}:${line}:${field}`;
    if (!this.known.has(key)) this.known.set(key, this.follow(file, line, field));
    return this.known.get(key);
  }

  follow(file, line, field) {
    const program = this.program(file);
    if (!program) return 'perhaps';
    let at = null;
    visit(program, (n, up) => { if (!at && n.type === 'ObjectProperty' && n.key.loc.start.line === line && nameOf(n.key) === field) at = up; });
    if (!at) return 'perhaps';
    const names = [];
    const seen = new Set();
    let said = 'nothing';
    const go = (up, f) => { const r = this.climb(up, f); if (typeof r === 'string') said = best(said, r); else if (!seen.has(`${r.file}:${r.name}`)) { seen.add(`${r.file}:${r.name}`); names.push(r); } };
    go(at, file);
    for (let i = 0; i < names.length && said !== 'request'; i++) {
      if (i > 60) return best(said, 'perhaps');
      for (const [f, up] of this.places(names[i])) go(up, f);
    }
    return said;
  }

  // Up from a use, to what it is a use for: an answer, or { file, name } of
  // what is made with it.
  climb(up, file) {
    let handed = false;
    let returned = false;
    for (let i = up.length - 1; i >= 0; i--) {
      const { n, k } = up[i];
      if (n.type === 'ObjectProperty' && k === 'value' && !this.inSchema(up, i)) {
        const key = n.computed && n.key.type === 'MemberExpression' ? n.key : nameOf(n.key);
        // { [HttpStatusCodes.OK]: ... }
        if (typeof key !== 'string' ? /status/i.test(nameOf(key.object)) : ANSWER.test(key)) return 'nothing';
        if (typeof key === 'string' && ASKED.test(key)) return 'request';
      }
      if (/^(?:Optional)?CallExpression$/.test(n.type)) {
        const name = calledAs(n.callee);
        const above = up.slice(0, i);
        if (k === 'callee' && PARSE.test(name)) return this.given(n.arguments[0], above, file);
        if (k === 'arguments') {
          const n1 = up[i + 1]?.n;
          if (PARSE.test(name) && n.arguments.length > 1) return this.given(n.arguments[n1 && n1 === n.arguments[1] ? 0 : 1], above, file);
          // A form's own, in a browser.
          if (/Resolver$/.test(name) || name === 'output') return 'nothing';
          if (VALIDATOR.test(name) || name === 'input') return 'request';
          if (!MAKES.test(name) && !this.fromLib(file, root(n.callee))) handed = true;
        }
      }
      if (n.type === 'ReturnStatement') returned = true;
      const inside = up.slice(0, i).some((q) => isFn(q.n));
      if (n.type === 'VariableDeclarator' && k === 'init') return n.id.type !== 'Identifier' || handed && inside ? 'perhaps' : { file, name: n.id.name };
      if (isFn(n)) {
        if (n.body.type === 'BlockStatement' && !returned) return 'perhaps';
        returned = false;
        if (n.type === 'FunctionDeclaration' && n.id) return { file, name: n.id.name };
      }
      if (n.type === 'ExportDefaultDeclaration') return { file, name: 'default' };
      if (n.type === 'AssignmentExpression' || /^Class/.test(n.type)) return 'perhaps';
    }
    return 'perhaps';
  }

  fromLib(file, name) {
    const key = `lib:${file}`;
    if (!this.known.has(key)) this.known.set(key, new Set((this.program(file)?.body ?? []).filter((s) => s.type === 'ImportDeclaration' && isSchemaLib(s.source.value)).flatMap((s) => s.specifiers.map((q) => q.local.name))));
    return this.known.get(key).has(name);
  }

  inSchema(up, i) {
    const call = up.slice(0, i).findLast(({ n }) => n.type !== 'ObjectExpression' && n.type !== 'ObjectProperty');
    return !!call && /^(?:Optional)?CallExpression$/.test(call.n.type) && /^(?:object|strictObject|looseObject|Object|type|extend|merge|interface)$/.test(calledAs(call.n.callee));
  }

  // What is parsed: a request's own, by the names it goes by, or not said.
  given(value, up, file, depth = 0) {
    if (!value) return 'perhaps';
    let said = 'nothing';
    const past = [];
    visit(value, (n, above) => {
      const p = above.at(-1);
      // What a service answered, or whoever deploys it wrote.
      if (/CallExpression$/.test(n.type) && FETCHES.test(root(n.callee)) || /MemberExpression$/.test(n.type) && nameOf(n.property) === 'env') past.push(n);
      if (n.type !== 'Identifier' || p && (/MemberExpression$/.test(p.n.type) && p.k === 'property' || p.n.type === 'ObjectProperty' && p.k === 'key') && !p.n.computed || said === 'request') return;
      if (past.some((e) => e.start <= n.start && n.end <= e.end)) return;
      const made = depth < 4 ? this.local(n.name, up) : null;
      said = best(said, made ? this.given(made, up, file, depth + 1) : REQUEST.test(n.name) ? 'request' : depth < 4 ? this.passed(n.name, up, file, depth) : 'perhaps');
    });
    return said;
  }

  // A parameter: what those that call the function give for it.
  passed(name, up, file, depth) {
    const i = up.findLastIndex(({ n }) => isFn(n));
    const fn = up[i]?.n;
    const n = fn?.params.findIndex((p) => nameOf(p) === name) ?? -1;
    const own = fn?.type === 'FunctionDeclaration' ? fn.id : up[i - 1]?.n.type === 'VariableDeclarator' ? up[i - 1].n.id : null;
    if (n < 0 || own?.type !== 'Identifier') return 'perhaps';
    const calls = this.places({ file, name: own.name });
    if (!calls.length) return 'perhaps';
    return calls.map(([f, above]) => { const c = above.at(-1); return c.k === 'callee' && /CallExpression$/.test(c.n.type) ? this.given(c.n.arguments[n], above, f, depth + 1) : 'perhaps'; }).reduce(best);
  }

  // const raw = await c.req.json(), in the function that parses it.
  local(name, up) {
    const fn = up.findLast(({ n }) => isFn(n))?.n;
    if (!fn) return null;
    const found = [];
    visit(fn, (n) => { if (n.type === 'VariableDeclarator' && n.init && n.id.type === 'Identifier' && n.id.name === name) found.push(n.init); });
    return found.length === 1 ? found[0] : null;
  }

  // Where a name of a file's is used, there and by those that import it:
  // [file, those above it].
  places({ file, name }) {
    const out = [];
    const at = (f, program, local) => visit(program, (n, up) => {
      const p = up.at(-1);
      if (n.type !== 'Identifier' || n.name !== local || !p) return;
      if (/^(?:Import|Export)\w*Specifier$/.test(p.n.type) || p.n.type === 'VariableDeclarator' && p.k === 'id' || isFn(p.n) && (p.k === 'id' || p.k === 'params')) return;
      if (/MemberExpression$/.test(p.n.type) && p.k === 'property' && !p.n.computed || p.n.type === 'ObjectProperty' && p.k === 'key' && !p.n.shorthand) return;
      if (p.n.type === 'ObjectProperty' && p.k === 'key') return;
      out.push([f, up]);
    });
    const own = this.program(file);
    if (own && name !== 'default') at(file, own, name);
    // Handed on by export { a } from and export * from, as deep as it goes.
    const given = new Set([`${file}\0${name}`]);
    for (const g of given) {
      const [from, as] = g.split('\0');
      for (const f of this.files) {
        if (f === from) { const p = as !== 'default' && this.program(f); if (p) for (const s of p.body) if (s.type === 'ExportNamedDeclaration' && !s.source) for (const q of s.specifiers) if (nameOf(q.local) === as && nameOf(q.exported) !== as) given.add(`${f}\0${nameOf(q.exported)}`); continue; }
        const text = this.text(f);
        if (as !== 'default' && !text.includes(as) && !/\bexport\s*\*|\*\s*as\b/.test(text)) continue;
        const p = this.program(f);
        if (!p) continue;
        for (const s of p.body) {
          if (!s.source || s.importKind === 'type' || s.exportKind === 'type' || this.modules.resolve(f, s.source.value).file !== from) continue;
          if (s.type === 'ExportAllDeclaration') given.add(`${f}\0${as}`);
          for (const q of s.specifiers ?? []) {
            if (s.type === 'ExportNamedDeclaration') { if (nameOf(q.local) === as) given.add(`${f}\0${nameOf(q.exported)}`); } else if (q.type === 'ImportDefaultSpecifier' ? as === 'default' : q.type === 'ImportSpecifier' && nameOf(q.imported) === as) {
              at(f, p, q.local.name);
              for (const w of p.body) if (w.type === 'ExportNamedDeclaration' && !w.source) for (const z of w.specifiers) if (nameOf(z.local) === q.local.name) given.add(`${f}\0${nameOf(z.exported)}`);
            } else if (q.type === 'ImportNamespaceSpecifier') visit(p, (n, up) => { if (/MemberExpression$/.test(n.type) && nameOf(n.object) === q.local.name && nameOf(n.property) === as) out.push([f, up]); });
          }
        }
      }
      if (given.size > 60) break;
    }
    return out;
  }
}
