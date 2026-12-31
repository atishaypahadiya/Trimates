import { broughtIn, type Doubt, isMember, literal, type Mention, mentionsOf, nameOf, onlyListed, turnedName } from './full-strength.js';
import { type Node, programOf, walk } from './js-tree.js';
import { type Files, valuesShipped } from './shipped-settings.js';

// A secret made up for a copy is as good as the app's, but that it is set at all may shut a door that stands open where
// the live app has none. So one that the code asks for being there is in doubt, unless the app cannot do without it.

const ONLY_TYPES = /^(?:ParenthesizedExpression|TSNonNullExpression|TSAsExpression|TSSatisfiesExpression|TSTypeAssertion|AwaitExpression)$/;
const isNothing = (n: Node | undefined) => n?.type === 'NullLiteral' || nameOf(n) === 'undefined' || literal(n) === '';
const isFunction = (n: Node) => /Function|Method/.test(n.type);

// Where the value goes on to: a name of the same file, or one taken off something (off: by what name, if that is known).
type Next = { name: string; file?: string; off?: string | true };
type Found = 'asks' | 'needs' | Next | undefined;

// The app stops there: it throws, ends itself, or finds fault with its settings before it starts.
function stops(body: Node): boolean {
  const last = (body.type === 'BlockStatement' ? body.body.at(-1) : body) as Node | undefined;
  if (last?.type === 'ThrowStatement') return true;
  const called = last?.type === 'ExpressionStatement' && last.expression.type === 'CallExpression' ? nameOf(last.expression.callee.property) : undefined;
  return called === 'exit' || called === 'addIssue';
}

// Whether the app runs this file, as far as another brings it in or its start names it: a script's needs are its own.
function isRun(files: Files, file: string): boolean {
  if (broughtIn(files).has(file)) return true;
  const base = file.replace(/^.*\//, '').replace(/\.\w+$/, '');
  return files.files.some((f) => {
    if (!/(?:^|\/)(?:package\.json|[^/]*Dockerfile[^/]*)$/.test(f) || /node_modules/.test(f)) return false;
    let text = files.read(f) ?? '';
    if (f.endsWith('.json')) {
      try {
        const { main, scripts } = JSON.parse(text) as { main?: string; scripts?: Record<string, string> };
        text = `${main ?? ''} ${scripts?.start ?? ''}`;
      } catch {
        return false;
      }
    }
    return new RegExp(`(?:^|[\\s"'/])${base.replace(/\W/g, '\\$&')}(?:\\.\\w+)?(?=$|[\\s"'])`, 'm').test(text);
  });
}

// A default that is always there: the code never sees the setting missing.
function always(files: Files, file: string, n: Node): boolean {
  if (literal(n) !== undefined) return literal(n) !== '';
  if (n.type !== 'Identifier') return false;
  let found = false;
  const program = programOf(file, files.read(file) ?? '');
  if (program) walk(program, (d) => { if (d.type === 'VariableDeclarator' && nameOf(d.id) === n.name && literal(d.init)) found = true; });
  return found;
}

function asked(files: Files, file: string, node: Node, above: Node[]): Found {
  let at = node;
  let missing = false;
  for (let i = above.length - 1; i >= 0; i--) {
    const up = above[i]!;
    const called = up.type === 'CallExpression' || up.type === 'OptionalCallExpression';
    if (ONLY_TYPES.test(up.type) || (isMember(up) && up.property === at)) {
      at = up;
      continue;
    }
    if (isMember(up) && up.object === at) {
      if (up.type === 'OptionalMemberExpression' && up.optional) return 'asks';
      if (!/^(?:trim|toString|length)$/.test(nameOf(up.property) ?? '')) return undefined;
    } else if (called && up.callee === at) {
      // What a function gives, or the same text trimmed.
    } else if (called) return nameOf(up.callee) === 'Boolean' ? 'asks' : undefined;
    else if (up.type === 'UnaryExpression') {
      if (up.operator !== '!' || missing) return 'asks';
      missing = true;
    } else if (up.type === 'BinaryExpression') {
      if (up.operator === 'in') return 'asks';
      if (!/^[!=]==?$/.test(up.operator) || !isNothing(up.left === at ? up.right : up.left)) return undefined;
      if (up.operator.startsWith('!')) return 'asks';
      missing = true;
    } else if (up.type === 'LogicalExpression') {
      if (!missing && up.left === at) {
        if (up.operator === '&&') return 'asks';
        if (always(files, file, up.right)) return undefined;
        if (!isNothing(up.right)) return 'asks';
      } else if (missing && up.operator === '&&' && !/production/.test(JSON.stringify(up))) return 'asks';
    } else if (up.type === 'IfStatement' && missing && up.test === at && stops(up.consequent)) {
      const fault = !above.slice(0, i).some((n) => isFunction(n) || n.type === 'IfStatement') || /addIssue/.test(JSON.stringify(up.consequent));
      return fault && isRun(files, file) ? 'needs' : undefined;
    } else if (/^(?:If|While|DoWhile|For)Statement$/.test(up.type) || (up.type === 'ConditionalExpression' && up.test === at)) return 'asks';
    else if (up.type === 'ConditionalExpression') {
      // Its value is what the whole gives.
    } else if (missing) return 'asks';
    else return goesTo(file, at, above.slice(0, i + 1));
    at = up;
  }
  return missing ? 'asks' : undefined;
}

function goesTo(file: string, at: Node, above: Node[]): Next | undefined {
  const up = above.at(-1)!;
  if (up.type === 'VariableDeclarator') return up.id.type === 'Identifier' ? { name: up.id.name, ...(above.some((n) => /^Export/.test(n.type)) ? {} : { file }) } : undefined;
  if (up.type === 'AssignmentExpression' && up.right === at) return isMember(up.left) ? { name: nameOf(up.left.property) ?? '', off: nameOf(up.left.object) ?? true, file } : { name: nameOf(up.left) ?? '', file };
  if (up.type === 'ReturnStatement' || up.type === 'ArrowFunctionExpression') {
    const i = above.findLastIndex(isFunction);
    const name = above[i]?.id ?? (above[i - 1]?.type === 'VariableDeclarator' ? above[i - 1]!.id : above[i - 1]?.key ?? above[i]?.key);
    return nameOf(name) ? { name: nameOf(name)! } : undefined;
  }
  if (up.type !== 'ObjectProperty' || up.value !== at) return undefined;
  // Of a settings object, and not of what a call is given: a password is a field of much else.
  const over = above.slice(0, -1).findLast((n) => n.type !== 'ObjectExpression' && !ONLY_TYPES.test(n.type));
  const off = over?.type === 'ObjectProperty' ? nameOf(over.key) : over?.type === 'VariableDeclarator' ? nameOf(over.id) : over?.type === 'ExportDefaultDeclaration' ? true : undefined;
  if (off === undefined || above.some((n) => /^(?:Optional)?CallExpression$|^NewExpression$/.test(n.type))) return undefined;
  return { name: nameOf(up.key) ?? '', off };
}

// Whether a mention of a name reads the value that went there.
function reads({ node, above }: Mention, by: Next): boolean {
  const up = above.at(-1);
  const taken = isMember(up) && up.property === node;
  if (by.off === undefined) return node.type === 'Identifier' && !taken && !(up?.type === 'VariableDeclarator' && up.id === node) && !(up?.type === 'ObjectProperty' && up.key === node && up.value !== node);
  return taken && (by.off === true || nameOf(isMember(up.object) ? up.object.property : up.object) === by.off);
}

// The other name in const { KEY: name } = process.env, which its pattern gives it.
function named({ file, node, above }: Mention): Next | undefined {
  const [pattern, property] = above.slice(-2) as [Node?, Node?];
  if (property?.type !== 'ObjectProperty' || property.key !== node || pattern?.type !== 'ObjectPattern') return undefined;
  const to = property.value.type === 'AssignmentPattern' ? property.value.left : property.value;
  if (property.value.type === 'AssignmentPattern' && literal(property.value.right)) return undefined;
  return to.type === 'Identifier' ? { name: to.name, file } : undefined;
}

const MAX_NAMES = 40;
function asksFor(files: Files, name: string): boolean {
  const { all, unread } = mentionsOf(files, name);
  if (unread) return true;
  const found: Found[] = all.map((m) => {
    if (onlyListed(m)) return undefined;
    const up = m.above.at(-1);
    if (up?.type === 'BinaryExpression' && up.operator === 'in' && up.left === m.node) return 'asks';
    return named(m) ?? ((isMember(up) && up.property === m.node) ? asked(files, m.file, m.node, m.above) : undefined);
  });
  const next = found.filter((f): f is Next => typeof f === 'object');
  if (turnedName(name) && all.some(onlyListed)) next.push({ name: turnedName(name)!, off: true });
  const done = new Set<string>();
  while (next.length) {
    const by = next.pop()!;
    const key = JSON.stringify(by);
    if (!by.name || done.has(key)) continue;
    if (done.size >= MAX_NAMES) return true;
    done.add(key);
    const at = mentionsOf(by.file ? { files: [by.file], read: (f) => files.read(f) } : files, by.name);
    if (at.unread) return true;
    for (const m of at.all) {
      if (!reads(m, by)) continue;
      const f = asked(files, m.file, m.node, m.above);
      found.push(f);
      if (typeof f === 'object') next.push(f);
    }
  }
  return found.includes('asks') && !found.includes('needs');
}

// Whether the production files give it a value of their own, or do not start without one.
const isSet = (v: string) => v !== '' && !/^\$\{?\w+\}?$/.test(v);
export function maybeUnset(files: Files, dir: string, secrets: string[]): Doubt[] {
  return secrets.filter((name) => ![...valuesShipped(files, dir, name)].some(isSet) && asksFor(files, name)).map((name) => ({ name, from: 'made up by Trimates' }));
}
