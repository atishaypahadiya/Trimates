import type { Node } from './js-tree.js';
import type { ProbeRow } from './live-proof.js';
import { mentionsOf } from './full-strength.js';
import type { Files } from './shipped-settings.js';
import { weakens } from './weakens.js';

// What was seen on a copy goes to a person when a setting nobody vouches for may have decided it. Here the copy is
// asked: started once more with that setting the other way, and sent the same requests. Seen again, it holds whatever
// the setting is. Only what was seen is asked again: two copies that both show nothing prove little.

export const MAX_AGAIN = 4;
const YES_NO: Record<string, string> = { true: 'false', false: 'true', yes: 'no', no: 'yes', on: 'off', off: 'on', enabled: 'disabled', disabled: 'enabled' };
const NUMBER = /^(\d{1,9})(ms|s|m|h|d|kb|mb|gb|k)?$/i;

const TESTS = /^(?:includes|startsWith|endsWith|indexOf|equals|is|eq)$/;
const text = (n: Node | null | undefined): string[] => (n?.type === 'StringLiteral' || n?.type === 'NumericLiteral' ? [String(n.value)] : n?.type === 'ArrayExpression' ? (n.elements as (Node | null)[]).flatMap(text) : []);
const called = (n: Node): string | undefined => (n.type === 'Identifier' ? n.name : /MemberExpression$/.test(n.type) && n.property.type === 'Identifier' ? n.property.name : undefined);
const within = (n: Node, visit: (x: Node) => void) => {
  const left: Node[] = [n];
  for (let k = 0; left.length && k < 500; k++) {
    const x = left.pop()!;
    visit(x);
    for (const v of Object.values(x)) for (const y of Array.isArray(v) ? v : [v]) if (y && typeof y === 'object' && typeof y.type === 'string') left.push(y as Node);
  }
};

type Use = { asked: Set<string>; required: boolean; vague?: true; given?: true };
const MAX_NAMES = 8;
// What the code does with a setting, under its own name and those it is kept under: the words it compares it with or
// lists for it, since two values that are neither would agree and say nothing of the one it asks for. required: a check
// of the settings says it must be there. vague: a word went where what is asked of it was not followed.
// given: a call was handed it, and a package may ask for words of its own (sameSite: 'none').
function useOf(files: Files, name: string): Use | undefined {
  const use: Use = { asked: new Set(), required: false };
  const names = [name];
  const fields = new Set<string>();
  for (let k = 0; k < names.length; k++) {
    if (names.length > MAX_NAMES) return undefined;
    const { all, unread } = mentionsOf(files, names[k]!);
    if (unread || (k === 0 && !all.length)) return undefined;
    // A field no line reads by its name goes on in its object, to whatever that is handed to.
    if (fields.has(names[k]!) && !all.some(({ node, above }) => { const o = above.at(-1); return o && ((/MemberExpression$/.test(o.type) && o.property === node) || (o.type === 'ObjectProperty' && above.at(-2)?.type === 'ObjectPattern')); })) use.given = true;
    const keep = (n: string | undefined) => void (n !== undefined && !names.includes(n) && names.push(n));
    for (const { node, above } of all) {
      let at = node;
      let raw = true;
      let key = false;
      // Only what is read of it: a text that holds its name is none of its values.
      if (node.type === 'StringLiteral' && k > 0) continue;
      for (let i = above.length - 1; i >= 0; i--) {
        const up = above[i]!;
        if (up.type === 'SwitchStatement' && up.discriminant === at) (up.cases as Node[]).forEach((c) => text(c.test).forEach((w) => use.asked.add(w)));
        // What a function gives back is asked for where that function is called, under no name of the setting's.
        if (raw && (up.type === 'ReturnStatement' || (up.type === 'ArrowFunctionExpression' && up.body === at))) return undefined;
        if (/Statement$|Function|^ObjectMethod$|^ClassMethod$/.test(up.type)) break;
        if (/MemberExpression$/.test(up.type)) {
          // env.NAME is the setting; NAME.something, or a table looked up by it, is something made of it.
          if (up.object === at && !(up.property.type === 'Identifier' && !up.computed)) use.vague = true;
          if (up.computed && up.property === at && at.type !== 'StringLiteral') use.vague = true;
        } else if (up.type === 'LogicalExpression' && up.left === at) text(up.right).forEach((w) => use.asked.add(w));
        else if (up.type === 'BinaryExpression') text(up.left === at ? up.right : up.left).forEach((w) => use.asked.add(w));
        else if (up.type === 'CallExpression' || up.type === 'NewExpression' || up.type === 'OptionalCallExpression') {
          const fn = called(up.callee);
          const others = [...text(up.callee.object), ...(up.arguments as Node[]).flatMap(text)].filter((w) => w !== names[k]);
          const logs = /^(?:console|log|logger)$/.test(called(up.callee.object ?? up) ?? '');
          if (!logs && others.length && !(fn && TESTS.test(fn))) use.vague = true;
          if (!logs && !(fn && TESTS.test(fn)) && at !== up.callee && !key && at.type !== 'StringLiteral') use.given = true;
          if (!logs) others.forEach((w) => use.asked.add(w));
          if ((up.arguments as Node[]).some((a) => a.type === 'RegExpLiteral') || up.callee.object?.type === 'RegExpLiteral') use.vague = true;
          // A function of the project's own may ask anything of what it is given.
          if (fn && (up.arguments as Node[]).includes(at) && mentionsOf(files, fn).all.some((m) => { const o = m.above.at(-1); return o && ((o.type === 'FunctionDeclaration' && o.id === m.node) || (o.type === 'VariableDeclarator' && o.id === m.node && /Function/.test(o.init?.type ?? ''))); })) use.vague = true;
        } else if (up.type === 'AssignmentPattern' && up.left === at) text(up.right).forEach((w) => use.asked.add(w));
        else if (up.type === 'VariableDeclarator' && up.init === at) keep(up.id.type === 'Identifier' ? up.id.name : undefined);
        else if (up.type === 'AssignmentExpression' && up.right === at) keep(called(up.left));
        else if (up.type === 'ObjectProperty') {
          if (up.value === at && called(up.key) !== name) fields.add(called(up.key) ?? '');
          if (up.value === at) keep(called(up.key));
          else if (up.key === at) {
            key = true;
            // { NAME: x } taken apart gives it another name; in a check of the settings the rest says what it may be.
            if (above[i - 1]?.type === 'ObjectPattern') keep(called(up.value.type === 'AssignmentPattern' ? up.value.left : up.value));
            else {
              const words: string[] = [];
              within(up.value, (x) => void (/^(?:CallExpression|MemberExpression)$/.test(x.type) && words.push(called(x.type === 'CallExpression' ? x.callee : x) ?? '')));
              if (words.includes('string') && !words.some((w) => /^(?:optional|nullish|nullable|default|catch)$/.test(w))) use.required = true;
              within(up.value, (x) => void (x.type === 'ArrayExpression' && text(x).forEach((w) => use.asked.add(w))));
              if (words.some((w) => /^(?:regex|pattern|refine|superRefine|transform|enum|nativeEnum)$/.test(w)) && !use.asked.size) use.vague = true;
            }
          }
        }
        if (!/^(?:MemberExpression|OptionalMemberExpression|LogicalExpression|TS\w+|ParenthesizedExpression|AwaitExpression)$/.test(up.type)) raw = false;
        at = up;
      }
    }
  }
  use.asked.delete('');
  use.asked.delete(name);
  return use;
}

const MAX_WAYS = 3;
const ADDRESS = /^([a-z][a-z0-9+.-]{1,15}):\/\/[^\s]+$/i;
const MAIL = /^[^\s@,]+@[^\s@,]+$/;
const WORD = /^[A-Za-z0-9][\w.-]{0,79}$/;
// The other values of a setting that, with its own, cover what the code can do with it; undefined when that is not known.
// null is the setting left out. A number is asked at both ends, since a limit can lie on either side of it.
export function otherWay(files: Files, name: string, value: string | undefined): (string | null)[] | undefined {
  if (value === undefined) return undefined;
  const v = value.trim();
  const low = v.toLowerCase();
  const flip = Object.hasOwn(YES_NO, low) ? YES_NO[low]! : undefined;
  const number = NUMBER.exec(v);
  const address = ADDRESS.exec(v);
  if (!flip && !number && !address && !MAIL.test(v) && !WORD.test(v)) return undefined;
  const use = useOf(files, name);
  if (!use) return undefined;
  const asked = [...use.asked];
  let ways: (string | null)[];
  if (flip || number) {
    if (asked.some((a) => !Object.hasOwn(YES_NO, a.toLowerCase()) && !/^\d+$/.test(a))) return undefined;
    ways = flip ? [v === low ? flip : v === v.toUpperCase() ? flip.toUpperCase() : flip] : v === '0' || v === '1' ? [v === '0' ? '1' : '0', '1000000'] : [`1${number![2] ?? ''}`, `${Math.min(Number(number![1]) * 1000, 2_000_000_000)}${number![2] ?? ''}`];
  } else {
    if (use.vague || (use.given && !address && !MAIL.test(v))) return undefined;
    // Names under .test belong to nobody, and the copy reaches none.
    const other = address ? (/^https?$/i.test(address[1]!) ? ['https://other.example.test', 'http://other.example.test'] : [`${address[1]}://other.example.test`]) : [MAIL.test(v) ? 'other@example.test' : 'trimates-other'];
    ways = [...asked.filter((a) => a !== v && !other.some((o) => o.startsWith(a))), ...other, ...(use.required ? [] : [null])];
    if (ways.length > MAX_WAYS) return undefined;
  }
  // A copy weaker than the app is what all this is there to avoid.
  return ways.some((w) => w !== null && weakens(name, w)) ? undefined : ways;
}

// What a copy asked again says of a finding seen on the first: seen on every route it was, not seen on one of them, or no
// answer, as when the probe did not judge one.
export function sameAgain(rows: ProbeRow[], rule: string, where: string[]): 'same' | 'other' | 'unsure' {
  const of = rows.filter((r) => r.rule === rule);
  const said = (where.length ? where : [...new Set(of.map((r) => r.route))].slice(0, 1)).map((route) => {
    const mine = of.filter((r) => r.route === route);
    return mine.some((r) => r.outcome === 'seen') ? 'same' : mine.length && mine.every((r) => r.outcome === 'not-seen') ? 'other' : 'unsure';
  });
  if (!where.length && of.some((r) => r.outcome === 'seen')) return 'same';
  return !said.length || said.includes('unsure') ? 'unsure' : said.includes('other') ? 'other' : 'same';
}

export type Turn = Record<string, string | null>;
type Asked = { rule: string; where: string[]; names: string[] };
type Values = Record<string, string | null>;
// Every mix of what these settings may be, but the one the first copy had. Two turned together can hide each other: a
// limit of 1 says nothing on a copy that switches limits off. A number's own value lies between its two ends, so it is
// not asked in a mix again.
function mixesOf(names: string[], ways: Map<string, (string | null)[]>, was: Turn): Values[] {
  let mixes: Values[] = [{}];
  for (const n of names) {
    const own = was[n] ?? null;
    const others = ways.get(n) ?? [];
    const ends = others.map((w) => Number.parseInt(w ?? '', 10));
    const between = names.length > 1 && own !== null && NUMBER.test(own) && ends.length === 2 && ends[0]! < Number.parseInt(own, 10) && Number.parseInt(own, 10) < ends[1]!;
    mixes = mixes.flatMap((m) => [...others, ...(between ? [] : [own])].map((v) => ({ ...m, [n]: v })));
    if (mixes.length > MAX_AGAIN + 1) return [];
  }
  return mixes.filter((m) => names.some((n) => m[n] !== (was[n] ?? null)));
}

// The most copies that asking with these settings can take.
export function mostAgain(ways: Map<string, (string | null)[]>): number {
  return ways.size > 1 ? MAX_AGAIN : Math.min(MAX_AGAIN, [...ways.values()][0]?.length ?? 0);
}

export type Settled = { held: true; said: string } | { held: false; said: string } | undefined;
const shown = (t: Turn, names: string[]) => names.map((n) => (t[n] === null || t[n] === undefined ? `${n} not set` : `${n}=${t[n]}`)).join(', ');

// Each finding asked again, and what came of it: undefined where the copies gave no answer or it takes too many. run
// starts one copy with these settings and gives the probe's rows, or undefined when it did not start as the first did.
export async function askAgain(findings: Asked[], ways: Map<string, (string | null)[]>, was: Turn, run: (t: Turn) => Promise<ProbeRow[] | undefined>): Promise<Settled[]> {
  // One copy answers for findings that hang on different settings, and for the same mix of the same ones.
  let copies: Values[] = [];
  const needs = findings.map((f) => mixesOf(f.names, ways, was));
  const taken = new Set<number>();
  for (const i of findings.map((_, k) => k).sort((a, b) => needs[a]!.length - needs[b]!.length)) {
    if (!needs[i]!.length) continue;
    const next = copies.map((c) => ({ ...c }));
    const used = new Set<Values>();
    for (const mix of needs[i]!) {
      const fits = next.find((c) => !used.has(c) && Object.entries(mix).every(([n, v]) => !Object.hasOwn(c, n) || c[n] === v));
      const copy = fits ?? {};
      if (!fits) next.push(copy);
      Object.assign(copy, mix);
      used.add(copy);
    }
    if (next.length > MAX_AGAIN) continue;
    copies = next;
    taken.add(i);
  }
  const answers = (i: number, c: Values) => needs[i]!.some((m) => findings[i]!.names.every((n) => Object.hasOwn(c, n) && c[n] === m[n]));
  const rows = new Map<Values, ProbeRow[] | undefined>();
  const out: Settled[] = findings.map(() => undefined);
  const said = (i: number, c: Values) => {
    const r = rows.get(c);
    return r ? sameAgain(r, findings[i]!.rule, findings[i]!.where) : 'unsure';
  };
  for (const c of copies) rows.set(c, await run(Object.fromEntries(Object.entries(c).filter(([n, v]) => v !== (was[n] ?? null)))));
  for (const i of taken) {
    const { names } = findings[i]!;
    const mine = copies.filter((c) => answers(i, c));
    const other = mine.filter((c) => said(i, c) === 'other');
    if (other.length) {
      const turned = (c: Values) => names.filter((n) => c[n] !== (was[n] ?? null));
      const by = [...other].sort((a, b) => turned(a).length - turned(b).length)[0]!;
      const which = turned(by);
      out[i] = { held: false, said: `seen on the copy with ${shown(was, which)}, but not with ${shown(by, which)}; check it by hand, by what your live app has` };
    } else if (mine.every((c) => said(i, c) === 'same')) {
      out[i] = { held: true, said: `seen on ${mine.length + 1} copies, with ${[was, ...mine].map((t) => shown(t, names)).join('; with ')}` };
    }
  }
  return out;
}
