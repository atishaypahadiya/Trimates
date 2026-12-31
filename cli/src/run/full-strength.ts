import { madeUpValue, type Service, VALUE_KINDS, valueAs } from './apps.js';
import { aboveOf, type Node, programOf, walk } from './js-tree.js';
import { asData } from '../tools/paths.js';
import { secretSetting } from './recipe-model.js';
import { type Files, MAX_CHARS, valuesShipped, word } from './shipped-settings.js';
import { onlyElsewhere, type Parts, partsOf } from './reached.js';
import { strongValue } from './weakens.js';
import { ROUTE_FREE } from './live-proof.js';
import type { ProvedFinding } from './types.js';

// "Proved" says the app does it, and the running copy is the app only as far as its settings are the app's. A plain
// setting that came from a sample file, a model or Trimates may turn something on or off that the real one has the
// other way, whatever it is called. So what was seen on a copy, or not seen, goes to the person when such a setting is
// read on the way of the request, or when that cannot be told.

// from: where the value came from, in words. NODE_ENV has none when the copy was started without it.
export type Doubt = { name: string; from: string };

const SOURCE = /\.[cm]?[jt]sx?$/i;
const TEST = /(?:^|\/)(?:__tests__|__mocks__|tests?|e2e|cypress|playwright)\/|\.(?:test|spec|stories|d)\.[cm]?[jt]sx?$/i;
const MAX_FILES = 3000;
const MAX_MENTIONS = 500;
const MADE_UP = 'trimates-made-up-';

export const sourcesOf = (files: Files) => files.files.filter((f) => SOURCE.test(f) && !TEST.test(f));
const literal = (n: Node | undefined): string | undefined => (n?.type === 'StringLiteral' || n?.type === 'NumericLiteral' || n?.type === 'BooleanLiteral' ? String(n.value) : n?.type === 'TemplateLiteral' && n.quasis.length === 1 ? (n.quasis[0].value.cooked as string) : undefined);
const nameOf = (n: Node | undefined): string | undefined => (n?.type === 'Identifier' ? (n.name as string) : n?.type === 'StringLiteral' ? (n.value as string) : undefined);
const isFunction = (n: Node) => /Function|ObjectMethod|ClassMethod/.test(n.type);
const names = (n: Node, name: string) => nameOf(n) === name || (n.type === 'TemplateElement' && word(name).test(n.value?.raw ?? '')) || (n.type === 'StringLiteral' && word(name).test(n.value));

// The value the code itself falls back on: env.X ?? 'a', { X = 'a' }, z.string().default('a'), str({ default: 'a' }).
function defaultAt(node: Node, above: Node[]): string | undefined {
  let at = node;
  for (let i = above.length - 1; i >= 0; i--) {
    const up = above[i]!;
    if (/MemberExpression$/.test(up.type) && up.property === at) at = up;
    else if (up.type === 'LogicalExpression' && up.left === at) return up.operator === '&&' ? undefined : literal(up.right);
    else if (up.type === 'AssignmentPattern' && up.left === at) return literal(up.right);
    else if (up.type === 'ObjectProperty' && up.key === node) {
      if (up.value.type === 'AssignmentPattern') return literal(up.value.right);
      let found: string | undefined;
      walk(up.value, (n) => {
        if (n.type === 'CallExpression' && nameOf(n.callee.property) === 'default') found ??= literal(n.arguments[0]);
        if (n.type === 'ObjectProperty' && nameOf(n.key) === 'default') found ??= literal(n.value);
      });
      return found;
    } else return undefined;
  }
  return undefined;
}

type Mention = { file: string; line: number; node: Node; above: Node[] };
// Every place the code names a setting; unread: a file that does and could not be read.
export function mentionsOf(files: Files, name: string): { all: Mention[]; unread?: string } {
  const all: Mention[] = [];
  const sources = sourcesOf(files);
  if (sources.length > MAX_FILES) return { all, unread: `${sources.length} files of code` };
  files.load?.(sources);
  for (const file of sources) {
    const text = files.read(file);
    if (text === undefined || text.length > MAX_CHARS) return { all, unread: file };
    if (!word(name).test(text)) continue;
    const program = programOf(file, text);
    if (!program || !walk(program, (node, at) => {
      if (!names(node, name)) return;
      const above = all.length < MAX_MENTIONS ? aboveOf(at) : [];
      all.push({ file, line: node.loc?.start.line ?? above.at(-1)?.loc?.start.line ?? 0, node, above });
    })) return { all, unread: file };
  }
  return all.length > MAX_MENTIONS ? { all, unread: `all ${all.length} places that name it` } : { all };
}

const METHODS = /^(?:get|post|put|patch|delete|options|head|all|on|route)$/i;
const parts = (path: string) => path.split('?')[0]!.split('/').filter(Boolean).map((p) => (/^[:{[*]/.test(p) ? '*' : p.toLowerCase()));
// Whether a route written so in the code can be the one that was asked: a router may be mounted under any path.
function mayBe(written: string, asked: string): boolean {
  // A pattern may take in any path.
  if (/[*(+?]/.test(written)) return true;
  const [w, a] = [parts(written), parts(asked.replace(/^\S+\s+/, ''))];
  if (w.length > a.length) return false;
  if (!w.length || w.at(-1) === '*' && w.length === 1) return true;
  return w.every((p, i) => { const q = a[a.length - w.length + i]!; return p === '*' || q === '*' || p === q; });
}

// A place that plainly has no part in how the routes asked were answered: the port it listens on, a line it logs, or
// the handler of another route.
function outOfTheWay({ node, above }: Mention, routes: string[]): boolean {
  let within = false;
  for (let i = above.length - 1; i >= 0; i--) {
    const up = above[i]!;
    if (up.type === 'CallExpression' && up.callee !== (above[i + 1] ?? node)) {
      const callee = up.callee as Node;
      const called = /MemberExpression$/.test(callee.type) ? nameOf(callee.property) : nameOf(callee);
      const on = /MemberExpression$/.test(callee.type) ? nameOf(callee.object) : undefined;
      if (!within && (called === 'listen' || (called === 'serve' && portOf(above.slice(i + 1))))) return true;
      if (!within && /^(?:console|log|logger)$/.test(on ?? '')) return true;
      const path = literal(up.arguments[0]);
      if (within && METHODS.test(called ?? '') && path?.startsWith('/') && routes.length && !routes.some((r) => mayBe(path, r))) return true;
    }
    if (isFunction(up)) within = true;
    if (up.type === 'IfStatement' && up.test === (above[i + 1] ?? node) && onlyTells(up, node)) return true;
  }
  return onlyTells(above.findLast((n) => n.type === 'IfStatement'), node, true);
}
// if (!env.TOLD) { env.TOLD = '1'; console.warn(…) }: it decides on a line in the log and on itself.
function onlyTells(on: Node | undefined, node: Node, inside = false): boolean {
  if (!on || on.alternate) return false;
  const body = (on.consequent.type === 'BlockStatement' ? on.consequent.body : [on.consequent]) as Node[];
  const own = (n: Node) => /MemberExpression$/.test(n.type) && nameOf(n.property) === nameOf(node) && nameOf(node) !== undefined;
  let sets = false;
  const plain = body.every((s) => {
    const e = s.type === 'ExpressionStatement' ? (s.expression as Node) : undefined;
    if (e?.type === 'AssignmentExpression') return own(e.left) && literal(e.right) !== undefined && (sets ||= e.left.property === node || !inside, true);
    return e?.type === 'CallExpression' && /MemberExpression$/.test(e.callee.type) && nameOf(e.callee.object) === 'console' && (e.arguments as Node[]).every((a) => literal(a) !== undefined);
  });
  return plain && (!inside || sets);
}
const portOf = (above: Node[]) => above.some((n) => n.type === 'ObjectProperty' && /^(?:port|host|hostname)$/.test(nameOf(n.key) ?? ''));

// Only says there is such a setting, as the key of a list of them; what is done with it stands where it is read.
const onlyListed = ({ node, above }: Mention) => {
  const up = above.at(-1);
  if (up?.type === 'ObjectProperty' && up.key === node) return !above.some((n) => n.type === 'ObjectPattern');
  // X: process.env.X
  const over = above.at(-2);
  return Boolean(up && /MemberExpression$/.test(up.type) && up.property === node && over?.type === 'ObjectProperty' && nameOf(over.key) === nameOf(node));
};

// A name in a message or a list says nothing of where its value goes.
const isRead = ({ node, above }: Mention) => node.type === 'Identifier' || (node.type === 'StringLiteral' && /MemberExpression$/.test(above.at(-1)?.type ?? ''));

// What is put on get answers a HEAD as well.
const answers = (method: string, asked: string) => { const m = asked.split(' ')[0]!.toLowerCase(); return method === 'all' || !METHODS.test(m) || method === m || (method === 'get' && m === 'head'); };
const known = new WeakMap<Files, { parts?: Parts; by: Map<string, ReturnType<typeof onlyElsewhere>> }>();
function elsewhere(files: Files, routes: string[]): ReturnType<typeof onlyElsewhere> {
  let k = known.get(files);
  if (!k) known.set(files, (k = { parts: partsOf(files, sourcesOf(files)), by: new Map() }));
  if (!k.parts || !routes.length) return () => false;
  const key = [...routes].sort().join('\n');
  if (!k.by.has(key)) k.by.set(key, onlyElsewhere(k.parts, (method, path) => !routes.some((r) => answers(method, r) && mayBe(path, r))));
  return k.by.get(key)!;
}
// Why a setting may have had a part in the answer to these routes; undefined when it plainly had none.
export function onTheWay(files: Files, name: string, routes: string[]): string | undefined {
  const { all, unread } = mentionsOf(files, name);
  if (unread) return `Trimates could not read ${asData(unread)} to see where it is used`;
  const used = all.filter((m) => !onlyListed(m));
  // NODE_ENV is set for the packages an app uses, so an app that never names it has no code of its own that asks.
  if (!used.length) return name === 'NODE_ENV' ? undefined : 'Trimates found no place that says what it is used for';
  const other = elsewhere(files, routes);
  const near = used.filter((x) => !outOfTheWay(x, routes) && !other(x.file, x.node));
  const m = near.find(isRead) ?? near[0];
  return m && `${asData(m.file)}:${m.line} ${isRead(m) ? 'reads' : 'names'} it, which may be on the way of that request`;
}

// The settings whose values are neither the project's own for production, nor a default of its code.
// given: those of the copy that are plain and not Trimates' own services, with where each came from.
export function doubtsOf(files: Files, dir: string, given: { name: string; value?: string; from: string }[]): Doubt[] {
  return given.flatMap(({ name, value, from }) => {
    if (value !== undefined) {
      if (valuesShipped(files, dir, name).has(value)) return [];
      if (mentionsOf(files, name).all.some((m) => defaultAt(m.node, m.above) === value)) return [];
    }
    return [{ name, from }];
  });
}

// A start command that puts the app in production mode itself, by name or as these servers do when nobody set one.
export const runsInProduction = (start: string): boolean => /\bNODE_ENV=["']?production\b|\bnext\s+start\b|\bremix-serve\b|\breact-router-serve\b/.test(start) && !/\bNODE_ENV=["']?(?!production)\w/.test(start);

// Answered by a package itself in another way when NODE_ENV is not production, whether or not the app names it.
const BY_PACKAGE = new Set(['error-detail']);
// Why what a copy showed of a rule on these routes, or did not, says nothing sure of the app; undefined when it does.
// names: the settings that say it, NODE_ENV among them; none when it is not for a setting.
export type Held = ((rule: string, routes: string[], seen: boolean) => string | undefined) & { names?: (rule: string, routes: string[], seen: boolean) => string[] };
// What a developer's command often leaves out of its own accord.
const BY_DEVELOPER = new Set([...ROUTE_FREE, 'error-detail', 'cookie-flags', 'auth-rate-limit', 'csrf']);
export function heldBack(files: Files, doubts: Doubt[], production: boolean, dev = false): Held {
  const known = new Map<string, string | undefined>();
  const ask = (name: string, routes: string[]) => {
    const key = `${name}\n${[...routes].sort().join('\n')}`;
    if (!known.has(key)) known.set(key, onTheWay(files, name, routes));
    return known.get(key);
  };
  const names = (rule: string, routes: string[], seen: boolean) =>
    dev && seen && BY_DEVELOPER.has(rule) ? [] : [...(!production && (BY_PACKAGE.has(rule) || ask('NODE_ENV', routes)) ? ['NODE_ENV'] : []), ...doubts.filter((d) => ask(d.name, routes)).map((d) => d.name)];
  const why = (rule: string, routes: string[], seen: boolean) => {
    if (dev && seen && BY_DEVELOPER.has(rule)) return 'it was started with a developer\'s command, which may leave that out where the live app has it';
    if (!production) {
      const why = BY_PACKAGE.has(rule) ? 'packages that answer an error say more without it' : ask('NODE_ENV', routes);
      if (why) return `the copy ran without NODE_ENV=production, and ${why}`;
    }
    for (const d of doubts) {
      const why = ask(d.name, routes);
      if (why) return `its ${d.name} is ${asData(d.from)}, not from the project's production files or its code, and ${why}`;
    }
    return undefined;
  };
  return Object.assign(why, { names });
}
export const byHand = (seen: boolean, why: string) => `${seen ? 'seen' : 'not seen'} on the copy, but ${why}; check it by hand`;
export function atFullStrength(findings: ProvedFinding[], routesOf: (i: number) => string[], held: Held): ProvedFinding[] {
  return findings.map((f, i) => {
    const why = f.proof.state === 'couldnt-test' ? undefined : held(f.rule, routesOf(i), f.proof.state === 'proved');
    return why ? { ...f, proof: { state: 'couldnt-test', reason: byHand(f.proof.state === 'proved', why) } } : f;
  });
}

// The settings of a copy whose values are plain and not the VM's own services: a secret made up for the copy is as good
// as the app's, and its databases are where they must be.
export function givenOf(recipe: { env: Record<string, string>; services?: Service[]; shapes?: Record<string, unknown>; store?: { name: string }; mail?: { names: string[] } }, from: Record<string, string>, added: string[] = []): { name: string; value?: string; from: string }[] {
  const services = recipe.services ?? [];
  const its = (n: string, v: string) => madeUpValue(n, services) !== madeUpValue(n, []) || services.some((s) => VALUE_KINDS.some((k) => k.startsWith(`${s}.`) && valueAs(k) === v));
  // By its value too: a switch or a mode can be named like a secret (AUTH_MODE).
  const plain = (n: string, v = strongValue(n) ?? MADE_UP) => !/^(?:PORT|HOST|HOSTNAME|NODE_ENV|NODE_CONFIG)$/.test(n) && !(secretSetting(n) && (v.startsWith(MADE_UP) || recipe.shapes?.[n] !== undefined));
  const store = recipe.store?.name;
  const mail = new Set(recipe.mail?.names);
  const given = Object.entries(recipe.env).filter(([n, v]) => mail.has(n) || (plain(n, v) && !its(n, v))).map(([name, value]) => mail.has(name) ? { name, from: 'set for a stand-in for its mail server, run by Trimates' } : name === store ? { name, from: 'the address of a stand-in for its file store, run by Trimates' } : ({ name, value, from: recipe.shapes?.[name] || value === madeUpValue(name, services) ? 'made up by Trimates' : from[name] ? `from ${from[name]}` : 'chosen by a model' }));
  // What the VM gave it later stands in place of the recipe's, and only the setting's name is known here.
  return [...given.filter((g) => !added.includes(g.name)), ...added.filter((n) => plain(n) && !its(n, '')).map((name) => ({ name, from: 'made up by Trimates' }))];
}
