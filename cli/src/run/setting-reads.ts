import { mentionsOf, sourcesOf } from './full-strength.js';
import { type Node, programOf, walk } from './js-tree.js';
import { type Files, word } from './shipped-settings.js';

const written = (n: Node | null | undefined): string | undefined => (n?.type === 'StringLiteral' && n.value !== '' ? (n.value as string) : undefined);
const isNothing = (n: Node) => n.type === 'NullLiteral' || (n.type === 'Identifier' && n.name === 'undefined');
const keyOf = (n: Node): string | undefined => (!n.computed && n.property?.type === 'Identifier' ? n.property.name : n.computed && n.property?.type === 'StringLiteral' ? n.property.value : undefined);
const isMember = (n: Node | undefined): n is Node => n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression';
const isEnv = (n: Node | undefined) => isMember(n) && n.object.type === 'Identifier' && n.object.name === 'process' && keyOf(n) === 'env';
// Changes nothing of the value.
const ONLY_TYPES = /^(?:ParenthesizedExpression|TSNonNullExpression|TSAsExpression|TSSatisfiesExpression|TSTypeAssertion)$/;

type Local = { file: string; name: string };
type Found = { words: Set<string>; locals: Local[]; truth: boolean; missing: boolean };

// Follows one read to where it is asked something. False when it goes anywhere else.
function followed(found: Found, file: string, node: Node, above: Node[]): boolean {
  let at = node;
  for (let i = above.length - 1; i >= 0; i--) {
    const up = above[i]!;
    if (ONLY_TYPES.test(up.type)) { at = up; continue; }
    switch (up.type) {
      case 'ExpressionStatement':
        return true;
      case 'BinaryExpression': {
        const other = up.left === at ? up.right : up.left;
        if (!/^[!=]==?$/.test(up.operator)) return false;
        if (isNothing(other)) return (found.missing = true);
        const w = written(other);
        if (w === undefined) return false;
        found.words.add(w);
        return true;
      }
      case 'UnaryExpression':
        return up.operator === '!' && (found.truth = true);
      case 'IfStatement':
      case 'WhileStatement':
      case 'DoWhileStatement':
      case 'ForStatement':
        return up.test === at && (found.truth = true);
      case 'ConditionalExpression':
        if (up.test === at) return (found.truth = true);
        break;
      case 'LogicalExpression':
        if (up.left === at) {
          if (up.operator === '??') found.missing = true;
          else found.truth = true;
          if (up.operator !== '&&' && up.right.type !== 'StringLiteral') return false;
        }
        break;
      case 'SwitchStatement': {
        if (up.discriminant !== at) return false;
        for (const c of up.cases as Node[]) {
          if (!c.test) continue;
          const w = written(c.test);
          if (w === undefined) return false;
          found.words.add(w);
        }
        return true;
      }
      case 'CallExpression': {
        if (up.arguments.length !== 1 || up.arguments[0] !== at) return false;
        if (up.callee.type === 'Identifier' && up.callee.name === 'Boolean') return (found.truth = true);
        if (!isMember(up.callee) || keyOf(up.callee) !== 'includes' || up.callee.object.type !== 'ArrayExpression') return false;
        for (const e of up.callee.object.elements as (Node | null)[]) {
          const w = written(e);
          if (w === undefined) return false;
          found.words.add(w);
        }
        return true;
      }
      case 'VariableDeclarator':
        return up.init === at && up.id.type === 'Identifier' && keeps(found, file, up.id.name, above.slice(0, i));
      default:
        return false;
    }
    at = up;
  }
  return false;
}

// A name of this file alone: one that is exported is read where it is not followed.
function keeps(found: Found, file: string, name: string, above: Node[]): boolean {
  const by = above.at(-1);
  if (by?.type !== 'VariableDeclaration' || !/^(?:const|let)$/.test(by.kind) || above.some((n) => /^Export/.test(n.type))) return false;
  if (!found.locals.some((l) => l.file === file && l.name === name)) found.locals.push({ file, name });
  return true;
}

// Only a label here, and not the variable of that name.
const isLabel = (node: Node, up: Node | undefined) =>
  (isMember(up) && up.property === node && !up.computed) || (/^(?:ObjectProperty|ObjectMethod|ClassMethod|ClassProperty)$/.test(up?.type ?? '') && up!.key === node && !up!.computed);

function readsOfLocal(files: Files, { file, name }: Local, found: Found): boolean {
  const { all, unread } = mentionsOf({ files: [file], read: (f) => files.read(f) }, name);
  let declared = 0;
  return !unread && all.every(({ node, above }) => {
    const up = above.at(-1);
    if (node.type !== 'Identifier' || isLabel(node, up)) return true;
    if ((up?.type === 'VariableDeclarator' && up.id === node) || isPatternName(node, above)) return ++declared === 1;
    return followed(found, file, node, above);
  });
}

// The x of const { NAME: x = 'a' } = process.env, which says so in its pattern.
function isPatternName(node: Node, above: Node[]): boolean {
  let i = above.length - 1;
  if (above[i]?.type === 'AssignmentPattern' && above[i]!.left === node) i--;
  return above[i]?.type === 'ObjectProperty' && above[i]!.key !== node && above[i - 1]?.type === 'ObjectPattern';
}

function takenApart(found: Found, file: string, node: Node, above: Node[]): boolean {
  const [declarator, pattern, property] = above.slice(-3) as [Node?, Node?, Node?];
  if (property?.type !== 'ObjectProperty' || property.key !== node || property.computed || pattern?.type !== 'ObjectPattern' || declarator?.type !== 'VariableDeclarator' || declarator.id !== pattern || !isEnv(declarator.init)) return false;
  let to = property.value as Node;
  if (to.type === 'AssignmentPattern') {
    if (to.right.type !== 'StringLiteral') return false;
    found.missing = true;
    to = to.left;
  }
  return to.type === 'Identifier' && keeps(found, file, to.name, above.slice(0, -3));
}

// Code Trimates does not read as a tree, or a file whose reader is a package.
const ELSEWHERE = /\.(?:vue|svelte|astro|mdx|html?|ejs|pug|hbs|sh|bash|zsh|prisma|json|py|rb|php|go)$|(?:^|\/)(?:Procfile|Makefile)$/i;
const NO_READER = /(?:^|\/)(?:package-lock|npm-shrinkwrap|tsconfig[^/]*)\.json$/i;
const DOCKERFILE = /(?:^|\/)(?:[^/]*\.)?Dockerfile[^/]*$/i;
function namedElsewhere(files: Files, name: string): boolean {
  const others = files.files.filter((f) => (ELSEWHERE.test(f) && !NO_READER.test(f)) || DOCKERFILE.test(f));
  files.load?.(others);
  // A shell reads $NAME, which word() takes for another name. A Dockerfile that only sets it reads nothing.
  const used = new RegExp(`\\$\\{?${name}(?![A-Za-z0-9_])`);
  return others.some((f) => { const text = files.read(f); return text === undefined || used.test(text) || (!DOCKERFILE.test(f) && word(name).test(text)); });
}

// Whether every read of process.env says which setting it takes. One by a name put together, or the whole of it handed
// on, may be a read of any.
const known = new WeakMap<Files, boolean>();
function readByName(files: Files): boolean {
  if (known.has(files)) return known.get(files)!;
  const plain = sourcesOf(files).every((file) => {
    const text = files.read(file);
    if (text === undefined) return false;
    if (!/\bprocess\b/.test(text)) return true;
    const program = programOf(file, text);
    let ok = Boolean(program);
    return Boolean(program && walk(program, (node, at) => {
      if (/^(?:node:)?process$/.test(node.type === 'StringLiteral' ? node.value : '')) ok = false;
      if (node.type !== 'Identifier' || node.name !== 'process') return;
      const up = at.in?.node;
      if (up?.type === 'UnaryExpression' && up.operator === 'typeof') return;
      if (isMember(up) && up.property === node && !up.computed) { if (/^(?:globalThis|global|window|self)$/.test(up.object.name ?? '')) ok = false; return; }
      if (isLabel(node, up)) return;
      if (!isMember(up) || up.object !== node) { ok = false; return; }
      const key = keyOf(up);
      if (key !== 'env') { if (key === undefined) ok = false; return; }
      const over = at.in?.in?.node;
      if (isMember(over) && over.object === up && keyOf(over) !== undefined) return;
      if (over?.type === 'VariableDeclarator' && over.init === up && over.id.type === 'ObjectPattern' && (over.id.properties as Node[]).every((p) => p.type === 'ObjectProperty' && !p.computed)) return;
      ok = false;
    }) && ok);
  });
  known.set(files, plain);
  return plain;
}

// What the code asks of a setting, where every place that reads it is one of a few forms read whole: compared with a
// word written right there, looked for in a list written there, a switch with written cases, true or false as such, or
// a written default before one of these. Two copies that answer the same say so of every value only then, so anything
// else is not known: an export, a call it is handed to, a name in place of the word.
// truth: whether it is there; missing: whether it is set at all.
export type Asks = { words: Set<string>; truth: boolean; missing: boolean };
export function wordsAsked(files: Files, name: string): Set<string> | undefined { return asksOf(files, name)?.words; }
export function asksOf(files: Files, name: string): Asks | undefined {
  if (!/^\w+$/.test(name)) return undefined;
  const { all, unread } = mentionsOf(files, name);
  if (unread || !all.length || namedElsewhere(files, name) || !readByName(files)) return undefined;
  const found: Found = { words: new Set(), locals: [], truth: false, missing: false };
  const bare: Local[] = [];
  let reads = 0;
  for (const { file, node, above } of all) {
    const up = above.at(-1);
    if (isMember(up) && up.property === node && keyOf(up) === name && isEnv(up.object)) {
      if (!followed(found, file, up, above.slice(0, -1))) return undefined;
      reads++;
    } else if (node.type === 'Identifier' && !isLabel(node, up)) bare.push({ file, name });
    else if (node.type === 'Identifier') {
      if (!takenApart(found, file, node, above)) return undefined;
      reads++;
    } else if (!/\s/.test(node.type === 'TemplateElement' ? node.value.raw : node.value)) return undefined;
  }
  for (const l of found.locals) if (!readsOfLocal(files, l, found)) return undefined;
  if (!reads || bare.some((b) => !found.locals.some((l) => l.file === b.file && l.name === b.name))) return undefined;
  // An empty text is there and yet false, which neither another word nor none at all is.
  return found.truth && found.missing ? undefined : found;
}
