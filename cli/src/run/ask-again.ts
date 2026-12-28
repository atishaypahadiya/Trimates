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

// The words the code itself compares a setting with, or lists for it: two values it asks for neither of would agree and
// say nothing of the one it does ask for.
function askedFor(files: Files, name: string): string[] | undefined {
  const { all, unread } = mentionsOf(files, name);
  if (unread || !all.length) return undefined;
  const text = (n: Node | undefined): string[] => (n?.type === 'StringLiteral' || n?.type === 'NumericLiteral' ? [String(n.value)] : n?.type === 'ArrayExpression' ? (n.elements as Node[]).flatMap(text) : []);
  return all.flatMap(({ node, above }) => {
    const out: string[] = [];
    let at = node;
    for (let i = above.length - 1; i >= 0 && !/Statement$|Function/.test(above[i]!.type); i--) {
      const up = above[i]!;
      if (up.type === 'LogicalExpression') out.push(...text(up.right));
      if (up.type === 'BinaryExpression') out.push(...text(up.left === at ? up.right : up.left));
      else if (up.type === 'CallExpression') out.push(...text(up.callee.object), ...(up.arguments as Node[]).flatMap(text));
      else if (up.type === 'ObjectProperty' && up.key === at) {
        const left: Node[] = [up.value];
        for (let n = 0; left.length && n < 500; n++) {
          const x = left.pop()!;
          if (x.type === 'ArrayExpression') out.push(...text(x));
          for (const v of Object.values(x)) for (const y of Array.isArray(v) ? v : [v]) if (y && typeof y === 'object' && typeof y.type === 'string') left.push(y as Node);
        }
      }
      at = up;
    }
    const over = above.find((n) => n.type === 'SwitchStatement');
    if (over) out.push(...(over.cases as Node[]).flatMap((c) => text(c.test)));
    return out;
  });
}

// The other values of a setting that, with its own, cover what the code can do with it; undefined when that is not known.
// So far only a switch and a number: a number at both ends, since a limit can lie on either side of it.
export function otherWay(files: Files, name: string, value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const v = value.trim();
  const low = v.toLowerCase();
  const flip = Object.hasOwn(YES_NO, low) ? YES_NO[low]! : undefined;
  const number = NUMBER.exec(v);
  if (!flip && !number) return undefined;
  const asked = askedFor(files, name);
  if (!asked || asked.some((a) => a !== '' && a !== name && !Object.hasOwn(YES_NO, a.toLowerCase()) && !/^\d+$/.test(a))) return undefined;
  const ways = flip ? [v === low ? flip : v === v.toUpperCase() ? flip.toUpperCase() : flip] : v === '0' || v === '1' ? [v === '0' ? '1' : '0', '1000000'] : [`1${number![2] ?? ''}`, `${Math.min(Number(number![1]) * 1000, 2_000_000_000)}${number![2] ?? ''}`];
  // A copy weaker than the app is what all this is there to avoid.
  return ways.some((w) => weakens(name, w)) ? undefined : ways;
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

export type Turn = Record<string, string>;
// The copies to start, with every setting in doubt turned in each: as many as the setting with the most other values has.
export function roundsOf(ways: Map<string, string[]>): Turn[] {
  const most = Math.max(0, ...[...ways.values()].map((w) => w.length));
  return Array.from({ length: most }, (_, i) => Object.fromEntries([...ways].map(([n, w]) => [n, w[Math.min(i, w.length - 1)]!])));
}

type Asked = { rule: string; where: string[]; names: string[] };
export type Settled = { held: true; said: string } | { held: false; said: string } | undefined;
const shown = (t: Turn, names: string[]) => names.map((n) => `${n}=${t[n]}`).join(', ');

// Each finding asked again, and what came of it: undefined where the copies gave no answer. run starts one copy with these
// settings and gives the probe's rows, or undefined when it did not start as the first did.
export async function askAgain(findings: Asked[], ways: Map<string, string[]>, was: Turn, run: (t: Turn) => Promise<ProbeRow[] | undefined>): Promise<Settled[]> {
  const used = new Map([...ways].filter(([n]) => findings.some((f) => f.names.includes(n))));
  const rounds = roundsOf(used);
  const out: Settled[] = findings.map(() => undefined);
  if (!rounds.length || rounds.length > MAX_AGAIN) return out;
  let left = MAX_AGAIN;
  let open = findings.map((_, i) => i);
  const changed: { i: number; turn: Turn }[] = [];
  for (const turn of rounds) {
    if (!open.length) break;
    left--;
    const rows = await run(turn);
    if (!rows) return out;
    const said = new Map(open.map((i) => [i, sameAgain(rows, findings[i]!.rule, findings[i]!.where)]));
    for (const i of open) if (said.get(i) === 'other') changed.push({ i, turn });
    open = open.filter((i) => said.get(i) === 'same');
  }
  for (const i of open) {
    const { names } = findings[i]!;
    out[i] = { held: true, said: `seen on ${rounds.length + 1} copies, with ${[was, ...rounds].map((t) => shown(t, names)).join('; with ')}` };
  }
  // Which one decided it, asked only when there are few enough to ask each.
  const suspects = [...new Set(changed.flatMap((c) => findings[c.i]!.names))];
  const single = new Map<string, ProbeRow[]>();
  if (suspects.length > 1 && suspects.length <= left) {
    for (const n of suspects) {
      const turn = changed.find((c) => findings[c.i]!.names.includes(n))!.turn;
      const rows = await run({ [n]: turn[n]! });
      if (rows) single.set(n, rows);
    }
  }
  for (const { i, turn } of changed) {
    const { rule, where, names } = findings[i]!;
    const by = names.filter((n) => single.has(n) && sameAgain(single.get(n)!, rule, where) === 'other');
    const which = by.length ? by : names;
    out[i] = { held: false, said: `seen on the copy with ${shown(was, which)}, but not with ${shown(turn, which)}; check it by hand, by what your live app has` };
  }
  return out;
}
