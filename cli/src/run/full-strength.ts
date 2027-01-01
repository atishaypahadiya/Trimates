import { MADE_HERE, madeUpValue, SECRET_ITSELF, type Service, VALUE_KINDS, valueAs } from './apps.js';
import { aboveOf, type Node, programOf, walk } from './js-tree.js';
import { asData } from '../tools/paths.js';
import { secretSetting } from './recipe-model.js';
import { filesNamed, packagesOf } from './brought-in.js';
import { type Files, MAX_CHARS, NOT_SHIPPED, valuesShipped, word } from './shipped-settings.js';
import { isFunctionValue, isPlain, type Kind, onlyElsewhere, type Parts, partsOf, pathsAsked, putOn, turnsOn } from './reached.js';
import { strongValue } from './weakens.js';
import { ROUTE_FREE } from './live-proof.js';
import type { ProvedFinding } from './types.js';
import { isTest, testOnly } from './test-only.js';

// "Proved" says the app does it, and the running copy is the app only as far as its settings are the app's. A plain
// setting that came from a sample file, a model or Trimates may turn something on or off that the real one has the
// other way, whatever it is called. So what was seen on a copy, or not seen, goes to the person when such a setting is
// read on the way of the request, or when that cannot be told.

// from: where the value came from, in words. NODE_ENV has none when the copy was started without it.
export type Doubt = { name: string; from: string };

const SOURCE = /\.[cm]?[jt]sx?$/i;
const MAX_FILES = 3000;
const MAX_MENTIONS = 500;
export const MADE_UP = 'trimates-made-up-';

const BRINGS = /\b(?:from|import|require|URL)\s*\(?\s*['"`]([^'"`\n]{1,300})['"`]/g;
const bringing = (files: Files, by: string[], among: string[]) => {
  const packages = packagesOf(files);
  files.load?.(by);
  return new Set(by.flatMap((f) => [...(files.read(f) ?? '').matchAll(BRINGS)].flatMap((m) => filesNamed(among, packages, f, m[1]!).filter((x) => x !== f))));
};
export const broughtIn = (files: Files) => bringing(files, sourcesOf(files), sourcesOf(files));
const listed = new WeakMap<Files, string[]>();
// The code of the app: without its tests, but for those that the rest of it brings in.
export function sourcesOf(files: Files): string[] {
  const had = listed.get(files);
  if (had) return had;
  const only = testOnly(files);
  const code = files.files.filter((f) => SOURCE.test(f) && !only.has(f));
  const out = code.filter((f) => !isTest(f));
  let left = code.filter(isTest);
  if (left.length && out.length <= MAX_FILES) {
    for (let next = out; next.length; ) {
      const named = bringing(files, next, left);
      next = [...named];
      out.push(...next);
      left = left.filter((f) => !named.has(f));
    }
  }
  listed.set(files, out);
  return out;
}
// A program of its own, such as one that puts sample rows into the database: no file of the app brings it in or names it,
// it hands nothing out that something could load, and nothing it leads to answers a request. So it reads no setting on
// the way of one. Where a file is loaded by a name made while the app runs, none can be told to stand alone.
const ANSWERS = /\blisten\s*\(|\bcreate(?:Secure)?Server\b|\bserve\s*\(|\.(?:get|post|put|patch|delete|all|use|route|register|addHook|on)\s*\(\s*['"`](?:\/|request\b|\*)/;
const HANDS_OUT = /^\s*export\b|\bmodule\.exports\b|\bexports\.\w|\bglobalThis\b/m;
const BY_MADE_NAME = /\beval\s*\(|new Function\b|\b(?:import|require)\s*\(\s*(?!['"`][^$`]*['"`]\s*[,)])|\bimport\.meta\.glob\b/;
// What runs before the app as it starts, or is loaded into it there, has a part in what it answers.
const STARTS = /(?:^|\/)(?:[^/]*Dockerfile[^/]*|Procfile|[^/]*compose[^/]*\.ya?ml|[^/]*\.sh)$/;
function startText(files: Files): string {
  return files.files.flatMap((f) => {
    if (STARTS.test(f)) return [files.read(f) ?? ''];
    if (!/(?:^|\/)package\.json$/.test(f) || /node_modules/.test(f)) return [];
    try {
      const scripts = Object.entries((JSON.parse(files.read(f) ?? '') as { scripts?: Record<string, string> }).scripts ?? {});
      return scripts.filter(([k, v]) => /^(?:pre|post)?(?:start|serve|prod)/.test(k) || /--(?:import|require|(?:experimental-)?loader)\b|\s-r\b/.test(v)).map(([, v]) => v);
    } catch {
      return [];
    }
  }).join('\n');
}
const standing = new WeakMap<Files, (file: string) => boolean>();
export function standsAlone(files: Files): (file: string) => boolean {
  const had = standing.get(files);
  if (had) return had;
  const sources = sourcesOf(files);
  let is = (_: string) => false;
  if (sources.length <= MAX_FILES) {
    files.load?.(sources);
    const texts = new Map(sources.map((f) => [f, files.read(f)]));
    const whole = [...texts.values()].every((t) => t !== undefined && t.length <= MAX_CHARS);
    if (whole && ![...texts.values()].some((t) => BY_MADE_NAME.test(t!))) {
      const takes = new Map(sources.map((f) => [f, bringing(files, [f], sources)]));
      const by = new Map<string, string[]>();
      for (const [f, to] of takes) for (const t of to) by.set(t, [...(by.get(t) ?? []), f]);
      const along = (from: string, next: (f: string) => Iterable<string>) => { const seen = new Set([from]); for (const f of seen) for (const t of next(f)) seen.add(t); return [...seen]; };
      const ends = (f: string) => f.split('/').at(-1)!.replace(SOURCE, '');
      const named = (f: string) => { const at = new RegExp(`['"\`/]${ends(f).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.\\w+)?['"\`]`); return [...texts].some(([o, t]) => o !== f && at.test(t!)); };
      const start = startText(files);
      const starts = (f: string) => word(ends(f)).test(start);
      // Without a file that answers requests nothing says which one the app is.
      const found = sources.some((f) => ANSWERS.test(texts.get(f)!));
      const own = (f: string) => found && !starts(f) && !HANDS_OUT.test(texts.get(f)!) && !named(f) && !along(f, (x) => takes.get(x) ?? []).some((x) => ANSWERS.test(texts.get(x)!));
      const known = new Map<string, boolean>();
      is = (file) => {
        if (!texts.has(file)) return false;
        if (!known.has(file)) {
          const first = along(file, (x) => by.get(x) ?? []).filter((x) => !by.get(x)?.length);
          known.set(file, first.length > 0 && first.every(own));
        }
        return known.get(file)!;
      };
    }
  }
  standing.set(files, is);
  return is;
}
export const literal = (n: Node | undefined): string | undefined => (n?.type === 'StringLiteral' || n?.type === 'NumericLiteral' || n?.type === 'BooleanLiteral' ? String(n.value) : n?.type === 'TemplateLiteral' && n.quasis.length === 1 ? (n.quasis[0].value.cooked as string) : undefined);
export const isMember = (n: Node | undefined): n is Node => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
export const nameOf = (n: Node | undefined): string | undefined => (n?.type === 'Identifier' ? (n.name as string) : n?.type === 'StringLiteral' ? (n.value as string) : undefined);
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

// The mode an app runs in goes by other names than NODE_ENV's: Express's app.get('env'), and import.meta.env.DEV.
const MODE = /\bget\s*\(\s*['"`]env['"`]|\bsettings\b|\bimport\.meta\b/;
function asksMode(n: Node, up: Node | undefined, over: Node | undefined): boolean {
  if (literal(n) === 'env') return up?.type === 'CallExpression' && up.arguments[0] === n && nameOf(up.callee.property) === 'get';
  if (nameOf(n) !== 'env' || !isMember(up) || up.property !== n) return false;
  if (up.object.type === 'MetaProperty') return !(isMember(over) && over.object === up && !over.computed && !/^(?:PROD|DEV|MODE)$/.test(nameOf(over.property) ?? ''));
  return nameOf(isMember(up.object) ? up.object.property : up.object) === 'settings';
}

export type Mention = { file: string; line: number; node: Node; above: Node[] };
// Every place the code names a setting; unread: a file that does and could not be read.
export function mentionsOf(files: Files, name: string): { all: Mention[]; unread?: string } {
  const all: Mention[] = [];
  const sources = sourcesOf(files);
  if (sources.length > MAX_FILES) return { all, unread: `${sources.length} files of code` };
  files.load?.(sources);
  for (const file of sources) {
    const text = files.read(file);
    if (text === undefined || text.length > MAX_CHARS) return { all, unread: file };
    const mode = name === 'NODE_ENV' && MODE.test(text);
    if (!mode && !word(name).test(text)) continue;
    const program = programOf(file, text);
    if (!program || !walk(program, (node, at) => {
      if (!names(node, name) && !(mode && asksMode(node, at.in?.node, at.in?.in?.node))) return;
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

const CAST = /^(?:Number|parseInt|parseFloat|String|Boolean)$/;
const turned = (n: Node) => n.type === 'CallExpression' && (CAST.test(nameOf(n.callee) ?? '') || (nameOf(n.callee.object) === 'JSON' && nameOf(n.callee.property) === 'stringify'));
const isPort = (n: Node) => n.type !== 'ObjectExpression' && isPlain(n, turned);
const SAYS = /^(?:log|info|warn|error|debug|trace|fatal|verbose|silly|notice|dir|table)$/;
// What only says where the app listens, or what it writes in its log: the value itself, since a call beside it may make
// the app of it.
function onlySaid(call: Node, arg: Node, within: Node | undefined): boolean {
  const { callee } = call;
  const called = nameOf(isMember(callee) ? callee.property : callee);
  if (called === 'listen' && isMember(callee) && isPort(arg)) return true;
  if ((called === 'listen' || called === 'serve') && arg.type === 'ObjectExpression') return within?.type === 'ObjectProperty' && /^(?:port|host|hostname)$/.test(nameOf(within.key) ?? '') && isPort(within.value);
  return isMember(callee) && /^(?:console|log|logger)$/.test(nameOf(callee.object) ?? '') && SAYS.test(called ?? '') && isPlain(arg, turned);
}

// A place that plainly has no part in how the routes asked were answered: the port it listens on, a line it logs, or
// the handler of another route.
function outOfTheWay({ node, above }: Mention, routes: string[]): boolean {
  let within = false;
  for (let i = above.length - 1; i >= 0; i--) {
    const up = above[i]!;
    const at = above[i + 1] ?? node;
    if (up.type === 'CallExpression' && up.callee !== at) {
      if (!within && onlySaid(up, at, above[i + 2])) return true;
      const on = isFunctionValue(at) ? putOn(up) : undefined;
      if (on && routes.length && !routes.some((r) => mayBe(on[1], r))) return true;
    }
    if (isFunction(up)) within = true;
    if (up.type === 'IfStatement' && up.test === at && isPlain(up.test) && onlyTells(up, node)) return true;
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

// Only says there is such a setting, as the key of a list of them; what is done with it stands where it is read.
export const onlyListed = ({ node, above }: Mention) => {
  const up = above.at(-1);
  if (up?.type === 'ObjectProperty' && up.key === node) return !above.some((n) => n.type === 'ObjectPattern');
  // X: process.env.X
  const over = above.at(-2);
  return Boolean(up && /MemberExpression$/.test(up.type) && up.property === node && over?.type === 'ObjectProperty' && nameOf(over.key) === nameOf(node));
};

// A name in a message or a list says nothing of where its value goes.
const isRead = ({ node, above }: Mention) => node.type === 'Identifier' || (node.type === 'StringLiteral' && /MemberExpression$/.test(above.at(-1)?.type ?? ''));

// Where settings come from as they were given: process.env, Bun.env, import.meta.env.
export const isGiven = (n: Node | undefined) => isMember(n) && nameOf(n.property) === 'env' && (n.object.type === 'MetaProperty' || /^(?:process|Bun)$/.test(nameOf(n.object) ?? ''));
// Taken by its name off something else, as off the list that holds it.
function takenOff({ node, above }: Mention): boolean {
  const up = above.at(-1);
  if (isMember(up) && up.property === node) return !isGiven(up.object);
  return up?.type === 'ObjectProperty' && up.key === node && above.at(-2)?.type === 'ObjectPattern' && !isGiven(above.at(-3)?.init);
}
// GUEST_READS, by the name that a turned list gives it. Of one word, the name says too little.
export const turnedName = (name: string) => (/[A-Z]_[A-Z]/.test(name) ? name.toLowerCase().replace(/_+(\w)/g, (_, c: string) => c.toUpperCase()) : undefined);

// What is put on get answers a HEAD as well.
const answers = (method: string, asked: string) => { const m = asked.split(' ')[0]!.toLowerCase(); return method === 'all' || !METHODS.test(m) || method === m || (method === 'get' && m === 'head'); };
type Way = { asked: string[]; other: ReturnType<typeof onlyElsewhere>; turns?: (kind: Kind) => ReturnType<typeof turnsOn> };
// What these show is settled by one piece of code: the redirect, or the limit and whom the app takes a caller for.
const KIND: Record<string, Kind> = { 'unsafe-url-scheme': 'redirect', 'redirect-filter': 'redirect', 'limiter-spoofable-key': 'limit' };
const known = new WeakMap<Files, { parts?: Parts; by: Map<string, Way> }>();
// asked: these routes with those that they ask in turn, none when that cannot be told. other: what only the rest leads to.
function wayOf(files: Files, routes: string[]): Way {
  let k = known.get(files);
  if (!k) known.set(files, (k = { parts: partsOf(files, sourcesOf(files)), by: new Map() }));
  if (!k.parts || !routes.length) return { asked: [], other: () => false };
  const key = [...routes].sort().join('\n');
  if (!k.by.has(key)) {
    const asked = [...routes];
    const isOther = (method: string, path: string) => !asked.some((r) => answers(method, r) && mayBe(path, r));
    for (;;) {
      const paths = pathsAsked(k.parts, isOther)?.map((p) => `ANY ${p}`);
      const more = paths?.filter((p) => !asked.includes(p));
      if (!more) asked.length = 0;
      if (!more?.length) break;
      asked.push(...more);
    }
    const parts = k.parts;
    const kinds = new Map<Kind, ReturnType<typeof turnsOn>>();
    const turns = (kind: Kind) => { if (!kinds.has(kind)) kinds.set(kind, turnsOn(parts, (method, path) => !routes.some((r) => answers(method, r) && mayBe(path, r)), kind)); return kinds.get(kind); };
    k.by.set(key, { turns, asked, other: k.parts.blind || !asked.length ? () => false : onlyElsewhere(k.parts, isOther) });
  }
  return k.by.get(key)!;
}
// Why a setting may have had a part in the answer to these routes; undefined when it plainly had none.
// kind: what was seen there, where it is known what that turns on.
export function onTheWay(files: Files, name: string, routes: string[], kind?: Kind): string | undefined {
  const { all, unread } = mentionsOf(files, name);
  const could = (what: string) => `Trimates could not read ${asData(what)} to see where it is used`;
  if (unread) return could(unread);
  // NODE_ENV is set for the packages an app uses, so an app that never names it has no code of its own that asks.
  if (!all.length && name === 'NODE_ENV') return undefined;
  const list = all.find(onlyListed);
  const turned = list && turnedName(name) ? mentionsOf(files, turnedName(name)!) : { all: [] };
  if (turned.unread) return could(turned.unread);
  const used = [...all, ...turned.all].filter((m) => !onlyListed(m));
  if (!used.length && name !== 'NODE_ENV' && !(kind && wayOf(files, routes).turns?.(kind))) return 'Trimates found no place that says what it is used for';
  const { asked, other, turns } = wayOf(files, routes);
  const decides = kind && turns?.(kind);
  const alone = standsAlone(files);
  const near = used.filter((x) => (!decides || decides(x.file, x.node, x.above)) && !alone(x.file) && !outOfTheWay(x, asked) && !other(x.file, x.node));
  const m = near.find(isRead) ?? near[0];
  if (m) return `${asData(m.file)}:${m.line} ${isRead(m) ? 'reads' : 'names'} it, which may be on the way of that request`;
  return list && !decides && !used.some(takenOff) ? `${asData(list.file)}:${list.line} lists it, and no place takes it from there by a name Trimates knows` : undefined;
}

// Whether the app has this value when nobody sets it: only when every place that reads the setting falls back on the
// same. A script's default is none of the app's.
function fallsBackOn(files: Files, name: string, value: string): boolean {
  const { all, unread } = mentionsOf(files, name);
  if (unread) return false;
  const holds = (n: Node, ok: (x: Node) => boolean) => { let found = false; return walk(n, (x) => void (found ||= ok(x))) && found; };
  const gives = all.filter((m) => defaultAt(m.node, m.above) === value && !NOT_SHIPPED.test(m.file));
  // A list hands on the default it gives, or the one it was given.
  const byList = all.some((m) => onlyListed(m) && (gives.includes(m) || gives.some((g) => g.above.includes(m.above.at(-1)!))));
  return gives.length > 0 && all.every((m) => {
    const { node, above } = m;
    const falls = defaultAt(node, above);
    if (falls !== undefined) return falls === value;
    const up = above.at(-1);
    // A key with a written value gives the setting to something, and reads none.
    if (up?.type === 'ObjectProperty' && up.key === node && above.at(-2)?.type !== 'ObjectPattern') return literal(up.value) !== undefined || holds(up.value, (x) => names(x, name) || /^(?:optional|nullish)$/.test(nameOf(x) ?? ''));
    if (onlyListed(m) || takenOff(m)) return byList;
    if (node.type === 'Identifier') return !(isMember(up) && up.property === node) && !(up?.type === 'ObjectProperty' && up.key === node);
    // A name alone may be asked for by it; one in a sentence is not.
    return !(isMember(up) && up.property === node) && (node.type === 'TemplateElement' ? node.value.raw : node.value) !== name;
  });
}

// The settings whose values are neither the project's own for production, nor a default of its code.
// given: those of the copy that are plain and not Trimates' own services, with where each came from.
export function doubtsOf(files: Files, dir: string, given: { name: string; value?: string; from: string }[]): Doubt[] {
  return given.flatMap(({ name, value, from }) => {
    if (value !== undefined) {
      if (valuesShipped(files, dir, name).has(value)) return [];
      if (fallsBackOn(files, name, value)) return [];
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
// free: a setting that nothing names (unnamed.ts). said: what goes beside a proof all the same: the settings of the copy that are not the app's, and that nothing names.
export type Held = ((rule: string, routes: string[], seen: boolean) => string | undefined) & { names?: (rule: string, routes: string[], seen: boolean) => string[]; said?: () => string | undefined };
// What a developer's command often leaves out of its own accord.
const BY_DEVELOPER = new Set([...ROUTE_FREE, 'error-detail', 'cookie-flags', 'auth-rate-limit', 'csrf', 'plan-page']);
export function heldBack(files: Files, doubts: Doubt[], production: boolean, dev = false, free: (name: string) => boolean = () => false): Held {
  const known = new Map<string, string | undefined>();
  // What was not seen is not ruled out for it: that would be a silence, and it has no place to say what the copy had.
  const ask = (name: string, routes: string[], seen: boolean, rule: string) => {
    if (seen && free(name)) return undefined;
    // What was not seen is not ruled out by it: another setting may have let it through.
    const kind = seen ? KIND[rule] : undefined;
    const key = `${kind ?? ''}\n${name}\n${[...routes].sort().join('\n')}`;
    if (!known.has(key)) known.set(key, onTheWay(files, name, routes, kind));
    return known.get(key);
  };
  const said = () => {
    const on = doubts.filter((d) => free(d.name));
    return on.length ? `seen on a copy with ${on.map((d) => `${d.name} ${asData(d.from)}`).join(', ')}, which neither the project's files nor its packages name` : undefined;
  };
  const names = (rule: string, routes: string[], seen: boolean) =>
    dev && seen && BY_DEVELOPER.has(rule) ? [] : [...(!production && (BY_PACKAGE.has(rule) || ask('NODE_ENV', routes, seen, rule)) ? ['NODE_ENV'] : []), ...doubts.filter((d) => ask(d.name, routes, seen, rule)).map((d) => d.name)];
  const why = (rule: string, routes: string[], seen: boolean) => {
    if (dev && seen && BY_DEVELOPER.has(rule)) return 'it was started with a developer\'s command, which may leave that out where the live app has it';
    if (!production) {
      const why = BY_PACKAGE.has(rule) ? 'packages that answer an error say more without it' : ask('NODE_ENV', routes, seen, rule);
      if (why) return `the copy ran without NODE_ENV=production, and ${why}`;
    }
    for (const d of doubts) {
      const why = ask(d.name, routes, seen, rule);
      if (why) return `its ${d.name} is ${asData(d.from)}, not from the project's production files or its code, and ${why}`;
    }
    return undefined;
  };
  return Object.assign(why, { names, said });
}
export const byHand = (seen: boolean, why: string) => `${seen ? 'seen' : 'not seen'} on the copy, but ${why}; check it by hand`;
export function atFullStrength(findings: ProvedFinding[], routesOf: (i: number) => string[], held: Held): ProvedFinding[] {
  return findings.map((f, i) => {
    const why = f.proof.state === 'couldnt-test' ? undefined : held(f.rule, routesOf(i), f.proof.state === 'proved');
    if (why) return { ...f, proof: { state: 'couldnt-test', reason: byHand(f.proof.state === 'proved', why) } };
    const given = f.proof.state === 'proved' ? held.said?.() : undefined;
    return given && f.proof.state === 'proved' ? { ...f, proof: { ...f.proof, given } } : f;
  });
}

type Given = { env: Record<string, string>; services?: Service[]; shapes?: Record<string, unknown>; store?: { name: string }; mail?: { names: string[] } };
function kindsOf(recipe: Given) {
  const services = recipe.services ?? [];
  return {
    its: (n: string, v: string) => madeUpValue(n, services) !== madeUpValue(n, []) || services.some((s) => VALUE_KINDS.some((k) => k.startsWith(`${s}.`) && valueAs(k) === v)),
    fixed: (n: string) => /^(?:PORT|HOST|HOSTNAME|NODE_ENV|NODE_CONFIG)$/.test(n),
    // By its value too: a switch or a mode can be named like a secret (AUTH_MODE).
    // JWT_SECRET is one all the same, and got no value of a switch.
    secret: (n: string, v = (SECRET_ITSELF.test(n) ? undefined : strongValue(n)) ?? MADE_UP) => secretSetting(n) && (v.startsWith(MADE_UP) || recipe.shapes?.[n] !== undefined),
  };
}
// The settings of a copy whose values are plain and not the VM's own services: a secret made up for the copy is as good
// as the app's, and its databases are where they must be.
export function givenOf(recipe: Given, from: Record<string, string>, added: string[] = []): { name: string; value?: string; from: string }[] {
  const { its, fixed, secret } = kindsOf(recipe);
  const plain = (n: string, v?: string) => !fixed(n) && !secret(n, v);
  const store = recipe.store?.name;
  const services = recipe.services ?? [];
  const mail = new Set(recipe.mail?.names);
  const given = Object.entries(recipe.env).filter(([n, v]) => mail.has(n) || (plain(n, v) && !its(n, v))).map(([name, value]) => mail.has(name) ? { name, from: 'set for a stand-in for its mail server, run by Trimates' } : name === store ? { name, from: 'the address of a stand-in for its file store, run by Trimates' } : ({ name, value, from: recipe.shapes?.[name] || value === madeUpValue(name, services) || from[name] === MADE_HERE ? MADE_HERE : from[name] ? `from ${from[name]}` : 'chosen by a model' }));
  // What the VM gave it later stands in place of the recipe's, and only the setting's name is known here.
  return [...given.filter((g) => !added.includes(g.name)), ...added.filter((n) => plain(n) && !its(n, '')).map((name) => ({ name, from: MADE_HERE }))];
}
// The secrets made up for it, of which only that they are set at all can differ from the app's (set-at-all.ts).
export function secretsOf(recipe: Given, added: string[] = []): string[] {
  const { its, fixed, secret } = kindsOf(recipe);
  const env = Object.entries(recipe.env).filter(([n, v]) => !added.includes(n) && !fixed(n) && secret(n, v) && !its(n, v)).map(([n]) => n);
  return [...env, ...added.filter((n) => !fixed(n) && secret(n) && !its(n, ''))];
}
