// An app that answers only the computer it runs on: before anything else, each
// request is asked which host it was sent to, and any but localhost is refused.
// The one who calls it is who owns it, so how often, at what cost and with what
// words it answers is that person's own matter. Listening on 127.0.0.1 is not
// enough: a proxy on the same machine passes on what the world sends.

import { walk } from './env.js';
import { OUTPUT_DIRS, projectOf } from './refs.js';
import { isAside } from './aside.js';
import { ErrorText } from './error-text.js';

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const FRONT = /^(?:src\/)?(?:proxy|middleware)\.[cm]?[jt]s$/;
const STARTS = /\.listen\s*\(|\bserve\s*\(|\bBun\.serve\b/;
const OWN = /^(?:localhost|127\.0\.0\.1|\[?::1\]?)(?::\d+)?$/;
const OURS = new Set(['auth-rate-limit', 'costly-unlimited', 'error-detail']);

const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const isFn = (n) => /^(?:Arrow)?Function/.test(n?.type ?? '') && Array.isArray(n.params);
const bare = (n) => (n && /^(?:TS(?:As|Satisfies|NonNull|TypeAssertion)|Parenthesized|Await)/.test(n.type) ? bare(n.expression ?? n.argument) : n);
const kids = (n) => Object.entries(n).flatMap(([k, v]) => (['loc', 'extra', 'typeAnnotation'].includes(k) ? [] : Array.isArray(v) ? v : [v])).filter((v) => typeof v?.type === 'string');
const some = (n, f) => f(n) || kids(n).some((k) => some(k, f));
const listed = (n) => { const q = bare(n); const list = q?.type === 'NewExpression' && q.callee.name === 'Set' ? bare(q.arguments[0]) : q; return list?.type === 'ArrayExpression' ? list.elements : null; };
const own = (n) => n?.type === 'StringLiteral' && OWN.test(n.value);

class Fronts {
  constructor(root) { this.texts = new ErrorText(root, []); }

  // Whether a value is true only for the names of this computer.
  local(file, n, depth = 0) {
    const t = bare(n);
    if (!t || depth > 3) return false;
    if (t.type === 'LogicalExpression') return t.operator === '||' ? this.local(file, t.left, depth) && this.local(file, t.right, depth) : this.local(file, t.left, depth) || this.local(file, t.right, depth);
    if (t.type === 'BinaryExpression') return /^===?$/.test(t.operator) && (own(t.left) || own(t.right));
    if (!isCall(t)) return false;
    const callee = bare(t.callee);
    if (isMember(callee) && ['has', 'includes'].includes(callee.property.name)) {
      const name = bare(callee.object).name;
      const made = name && this.texts.program(file)?.body.map((s) => s.declaration ?? s).find((s) => s.type === 'VariableDeclaration' && s.kind === 'const' && s.declarations.some((d) => d.id.name === name));
      const all = listed(name ? made?.declarations.find((d) => d.id.name === name).init : callee.object);
      return !!all?.length && all.every(own);
    }
    const { fn, at } = this.fn(file, callee.name);
    if (!fn) return false;
    const said = fn.body.type !== 'BlockStatement' ? fn.body : fn.body.body.length === 1 && fn.body.body[0].type === 'ReturnStatement' ? fn.body.body[0].argument : null;
    return !!said && this.local(at, said, depth + 1);
  }

  // Whether a test holds for every request that was sent to another host.
  others(file, n) {
    const t = bare(n);
    if (t?.type === 'LogicalExpression' && t.operator === '||') return this.others(file, t.left) || this.others(file, t.right);
    if (t?.type === 'LogicalExpression') return this.others(file, t.left) && this.others(file, t.right);
    if (!/host/i.test(this.texts.text(file).slice(t?.start, t?.end))) return false;
    if (t.type === 'BinaryExpression') return /^!==?$/.test(t.operator) && (own(t.left) || own(t.right));
    return t.type === 'UnaryExpression' && t.operator === '!' && this.local(file, t.argument);
  }

  fn(file, name) {
    const program = name && this.texts.program(file);
    if (!program) return {};
    const by = program.body.find((s) => s.type === 'ImportDeclaration' && s.specifiers.some((q) => q.local.name === name));
    return { fn: this.texts.fn(file, name), at: by ? this.texts.resolve(file, by.source.value).file : file };
  }

  // Whether a function turns such a request away before it does anything else that ends it.
  refuses(file, fn, depth = 0) {
    if (!fn || fn.body.type !== 'BlockStatement' || depth > 2) return false;
    const text = (n) => this.texts.text(file).slice(n.start, n.end);
    const away = (n) => /\b(?:400|401|403|404|421)\b|\bok\s*:\s*false\b/.test(text(n)) || some(n, (q) => q.type === 'ThrowStatement');
    const leaves = (n) => /^(?:Return|Throw)Statement$/.test(n.type) || n.type === 'BlockStatement' && /^(?:Return|Throw)Statement$/.test(n.body.at(-1)?.type ?? '');
    const asked = new Set();
    for (const s of fn.body.body) {
      if (s.type === 'VariableDeclaration') for (const d of s.declarations) {
        const call = bare(d.init);
        const by = isCall(call) ? this.fn(file, bare(call.callee).name) : {};
        if (by.fn && d.id.type === 'Identifier' && this.refuses(by.at, by.fn, depth + 1)) asked.add(d.id.name);
      }
      if (s.type === 'ReturnStatement') return false;
      if (s.type !== 'IfStatement') continue;
      const t = bare(s.test);
      const no = t.type === 'UnaryExpression' && t.operator === '!' ? bare(t.argument) : null;
      const refused = no && asked.has(isMember(no) && no.property.name === 'ok' ? bare(no.object).name : null);
      if (leaves(s.consequent) && away(s.consequent) && (refused || this.others(file, t))) return true;
      if (some(s, (q) => q.type === 'ReturnStatement')) return false;
    }
    return false;
  }

  // proxy.ts of Next.js, where it stands in front of the routes too.
  front(file) {
    const program = this.texts.program(file);
    if (!program) return false;
    const matcher = /\bmatcher\s*:\s*(\[[^\]]*\]|['"`][^'"`]*['"`])/.exec(this.texts.text(file))?.[1];
    if (/\bmatcher\b/.test(this.texts.text(file)) && !matcher) return false;
    if (matcher && ![...matcher.matchAll(/['"`]([^'"`]*)['"`]/g)].some(([, m]) => /^\/(?::path\*|\(\.\*\)|\(\(\?!(?!.*\bapi\b).*)$/.test(m))) return false;
    return ['proxy', 'middleware', 'default'].some((name) => this.refuses(file, this.texts.fn(file, name)));
  }

  // createServer((req, res) => ...), or app.use(...) before any route.
  server(file) {
    const program = this.texts.program(file);
    if (!program) return false;
    const given = (a) => (isFn(bare(a)) ? { fn: bare(a), at: file } : this.fn(file, bare(a)?.name));
    const refuses = (a) => { const g = given(a); return !!g.fn && this.refuses(g.at, g.fn); };
    let first = false;
    some(program, (n) => { if (isCall(n) && /^createServer$/.test(bare(n.callee).name ?? bare(n.callee).property?.name ?? '') && n.arguments.some((a) => refuses(a))) first = true; return first; });
    if (first) return true;
    for (const s of program.body) {
      const call = s.type === 'ExpressionStatement' ? bare(s.expression) : null;
      const does = isCall(call) && isMember(bare(call.callee)) ? bare(call.callee).property.name : null;
      if (/^(?:get|post|put|patch|delete|all|route)$/.test(does ?? '')) return false;
      if (does !== 'use') continue;
      const at = call.arguments[0]?.type === 'StringLiteral' ? call.arguments[0].value : '*';
      if (!/^\/?\*?$/.test(at)) return false;
      if (call.arguments.some((a) => refuses(a))) return true;
    }
    return false;
  }
}

export function ownComputer(root) {
  let files = null;
  const by = new Map();
  const fronts = new Fronts(root);
  const alone = (project) => {
    if (by.has(project)) return by.get(project);
    files ??= walk(root, (n) => CODE.test(n)).filter((f) => !isAside(f) && !f.split('/').some((p) => OUTPUT_DIRS.has(p)));
    const inside = files.filter((f) => projectOf(root, f) === project);
    const front = inside.find((f) => FRONT.test((project ?? '.') === '.' ? f : f.slice(project.length + 1)));
    const servers = inside.filter((f) => STARTS.test(fronts.texts.text(f)));
    // Every server of the project, since a report does not say which one it is of.
    const yes = front ? fronts.front(front) : servers.length > 0 && servers.every((f) => fronts.server(f));
    by.set(project, yes);
    return yes;
  };
  return (f) => OURS.has(f.check) && f.where.locations?.length > 0 && f.where.locations.every((l) => alone(projectOf(root, l.file)));
}
