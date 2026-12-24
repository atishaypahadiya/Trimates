// What the code around an answer says of the error it sends, for a line that
// no followed route reached: read from where it stands, not from a trace.

const BUILT_IN = /^(?:Error|TypeError|RangeError|SyntaxError|ReferenceError|EvalError|URIError|AggregateError|DOMException|Object)$/;
const LEAVES = new Set(['ReturnStatement', 'ThrowStatement', 'ContinueStatement', 'BreakStatement']);

const bare = (n) => (n && /^(?:TS(?:As|Satisfies|NonNull|TypeAssertion)|Parenthesized)/.test(n.type) ? bare(n.expression) : n);
const kids = (n) => Object.entries(n).flatMap(([k, v]) => (['loc', 'extra', 'typeAnnotation'].includes(k) ? [] : Array.isArray(v) ? v : [v])).filter((v) => typeof v?.type === 'string');
const some = (n, f) => f(n) || kids(n).some((k) => some(k, f));

function pathTo(node, at, path = []) {
  path.push(node);
  const next = kids(node).find((k) => k.start <= at && at < k.end);
  return next ? pathTo(next, at, path) : path;
}
const leaves = (n) => LEAVES.has(n?.type) || n?.type === 'BlockStatement' && LEAVES.has(n.body.at(-1)?.type);

// Classes of the app's own that are given another error's text when made.
export function wrappers(programs) {
  const out = new Set();
  for (const p of programs) some(p, (n) => {
    if (n.type === 'NewExpression' && n.callee.type === 'Identifier' && !BUILT_IN.test(n.callee.name) && n.arguments.some((a) => some(a, (w) => w.type === 'MemberExpression' && w.property.name === 'message' || w.type === 'CallExpression' && w.callee.name === 'String' || w.type === 'Identifier' && /^(?:e|err|error|cause|ex)$/.test(w.name)))) out.add(n.callee.name);
    return false;
  });
  return out;
}

// A text of the app's own errors that no library's error has too: 'not
// found' and 'Access denied' are anyone's.
export const itsOwn = (said, texts) => said.length > 9 && / /.test(said) && !/not found|required|invalid|denied|fail|error|unauthori[sz]ed|forbidden|exist|time[ds]? ?out|duplicate|expired|not allowed|unexpected|unknown/i.test(said) && texts.some((t) => t.includes(said));
// What the app writes in the errors it raises.
export function raisedTexts(programs) {
  const out = [];
  for (const p of programs) some(p, (n) => {
    if (n.type === 'NewExpression') for (const a of n.arguments.map(bare)) { if (a.type === 'StringLiteral') out.push(a.value); if (a.type === 'TemplateLiteral') out.push(...a.quasis.map((q) => q.value.cooked ?? '')); }
    return false;
  });
  return out;
}

// Whether the error named so is one the app wrote itself where the program
// stands at an offset, or no caught error at all.
// The database driver's: what it says is the database's own text.
const DRIVER = /^(?:pg|postgres|mysql2?|mongodb|mongoose|better-sqlite3|@prisma|drizzle-orm|typeorm|sequelize|knex|kysely|@libsql|@neondatabase|@supabase|@planetscale)(?:[-/]|$)/;
export function ownError(program, at, name, wraps, texts = []) {
  const path = pathTo(program, at);
  const is = (n) => bare(n)?.type === 'Identifier' && bare(n).name === name;
  const drivers = new Set((program.body ?? []).filter((s) => s.type === 'ImportDeclaration' && DRIVER.test(s.source.value)).flatMap((s) => s.specifiers.map((q) => q.local.name)));
  const own = (n) => { const c = bare(n); let root = c; while (root?.object) root = bare(root.object); if (drivers.has(root?.name)) return false; const called = c?.name ?? c?.property?.name; return !!called && !BUILT_IN.test(called) && !wraps.has(called); };
  const text = (n) => { const m = bare(n); return /^(?:Optional)?MemberExpression$/.test(m?.type) && m.property.name === 'message' && is(m.object); };
  // What holds of it where the test came out as `yes`.
  const says = (n, yes) => {
    const t = bare(n);
    if (t?.type === 'UnaryExpression' && t.operator === '!') return says(t.argument, !yes);
    if (t?.type === 'LogicalExpression') return (t.operator === '&&') === yes ? says(t.left, yes) || says(t.right, yes) : says(t.left, yes) && says(t.right, yes);
    if (/^(?:Optional)?CallExpression$/.test(t?.type) && yes && ['includes', 'startsWith'].includes(bare(t.callee).property?.name) && text(bare(t.callee).object)) { const [a] = t.arguments; return a?.type === 'StringLiteral' && itsOwn(a.value, texts); }
    if (t?.type === 'BinaryExpression') return t.operator === 'instanceof' ? yes && is(t.left) && own(t.right) : /^[!=]==?$/.test(t.operator) && (t.operator[0] === '=') === yes && [[t.left, t.right], [t.right, t.left]].some(([a, b]) => text(a) && b.type === 'StringLiteral');
    return false;
  };
  for (let i = path.length - 1; i >= 0; i--) {
    const [n, next] = [path[i], path[i + 1]];
    if (['IfStatement', 'ConditionalExpression'].includes(n.type) && next && next !== n.test && says(n.test, next === n.consequent)) return true;
    if (n.type === 'LogicalExpression' && next === n.right && says(n.left, n.operator === '&&')) return true;
    if (Array.isArray(n.body)) for (const s of n.body.slice(0, Math.max(0, n.body.indexOf(next)))) {
      if (s.type === 'IfStatement' && !s.alternate && leaves(s.consequent) && says(s.test, false)) return true;
      const d = s.type === 'VariableDeclaration' && s.declarations.find((q) => q.id.name === name && q.init);
      if (d) return !some(d.init, (w) => w.type === 'Identifier' && /^(?:e|err|error|ex|cause|reason)\w*$/i.test(w.name));
    }
    if (n.type === 'CatchClause' && n.param?.name === name || n.params?.some((p) => p.name === name)) return false;
  }
  return false;
}
