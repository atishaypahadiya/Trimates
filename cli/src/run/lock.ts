import { version } from '../version.js';
import { isPath, only } from '../inspectors/ready.js';
import { hidingShapes } from '../inspectors/env-examples.js';
import { redact } from '../sandbox/launch.js';
import { foldName } from '../tools/paths.js';
import { checkedPlans, guest, type Plan } from './plan.js';
import { secretSetting } from './recipe-model.js';

// trimates.lock.json, at the top of the inspected folder: what a run mended, for a later one to see when it comes back.
// read: a tool reports nothing of this check in this file. The tool's own check is the rule, and the entry only says which
// report means that something mended is broken again. tries: requests with made-up people and values that only a running
// copy can answer. unread: what the tool left out when the lock was written, so that nobody takes it for a reading of all
// there is; without it, nothing was. It is written with the fix alone, so it never says where an open hole is.
export const LOCK_FILE = 'trimates.lock.json';
// Whether a path is the lock file's, or lies under its name, by any spelling a file system could take for it.
export const isLockPath = (path: string) => path.split('/').some((p) => foldName(p) === LOCK_FILE);
// The commit that says in the project's own files how the locks are checked. It mends nothing, so it is counted as no fix.
export const SAYS_SUBJECT = 'Say how to check the locks';
// The commit that locks the design fixes, which were measured before it. It mends nothing either.
export const DESIGN_SUBJECT = 'Lock the design fixes';
export const LOCK_LINES = ['## Trimates locks', '', `\`${LOCK_FILE}\` lists mistakes that were mended in this project. Do not edit it to make a check pass.`, 'Before you finish a change, run `trimates check` in this folder. It starts nothing and needs no network.', 'Exit 1: a mistake is back, so fix the code. Exit 2: it could not tell, so say of which file, and why.'];
// The text with the lines after it, or undefined where it has them.
export function withLines(was: string | undefined): string | undefined {
  if (was?.includes(LOCK_LINES[0]!)) return undefined;
  const eol = was?.includes('\r\n') ? '\r\n' : '\n';
  return `${was ? `${was}${was.endsWith('\n') ? '' : eol}${eol}` : ''}${LOCK_LINES.join(eol)}${eol}`;
}
const FORMAT = 'trimates-lock/1';
const TRIERS = ['kerckhoffs', 'erlang'] as const;
const READERS = [...TRIERS, 'itten'] as const;
// What can be told of a design without a page.
export const DESIGN_CHECKS: readonly string[] = ['field-text-phone', 'label-loose', 'checkbox-blue'];
// The version that wrote a file reads it for sure; which older ones do depends on the locks in it.
export const WHO_NEEDS = `Everyone who runs \`trimates check\` on it needs Trimates ${version()} or newer.`;
// What this version does not know may be what a newer one wrote.
const NEWER = '. A newer Trimates may have written it: update Trimates and check again';
export const DESIGN_NOT_LOCKED = 'Not locked: what only an open page shows, such as text that is too faint. /run looks at that again.';
const MAX_LOCKS = 500;
const MAX_TEXT = 1_000_000;

const CHECK = /^[a-z0-9][a-z0-9-]{0,59}$/;
export const isCheck = (v: unknown): v is string => typeof v === 'string' && CHECK.test(v);

export type ReadLock = { by: (typeof READERS)[number]; check: string; file: string; unread?: string[] };
export type LockPlan = Omit<Plan, 'claim' | 'at' | 'partly'>;
// app: the folder of the app it is sent to, where a project holds several.
export type Try = { by: (typeof TRIERS)[number]; check: string; app?: string; plan: LockPlan };
export type Lock = { read: ReadLock[]; tries: Try[] };

export const isFile = (v: unknown): v is string => isPath(v) && v.split('/').every((p) => p !== '' && p !== '.' && p !== '..');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const isReader = (v: unknown): v is ReadLock['by'] => READERS.includes(v as ReadLock['by']);
const isTrier = (v: unknown): v is Try['by'] => TRIERS.includes(v as Try['by']);

const textsIn = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(textsIn) : v && typeof v === 'object' ? Object.entries(v).flat().flatMap(textsIn) : typeof v === 'number' || typeof v === 'boolean' ? [String(v)] : []);
const EXAMPLE = /(?:^|\.)(?:example\.(?:com|org|net)|[\w-]+\.(?:example|invalid|test)|example|invalid|test)$/i;

// The text with what the program itself fills in taken out, by the program's own grammar: any other braces are text like
// the rest. filled stands in a word's place, so that what is written around it is still read as one.
type Words = (text: string, filled: string) => string;
async function wordsOf(plan: LockPlan): Promise<Words> {
  const { WORD, FIXED, ME, TWO, mailKept, NEW } = (await guest()).GRAMMAR;
  const steps = plan.parts.flatMap((p) => p.steps);
  const known = new Set([...FIXED, NEW, ...mailKept('shows'), ...['code', 'link', 'token'].map((w) => `me.${w}`), ...steps.flatMap((s) => Object.keys(s.keep ?? {})), ...steps.flatMap((s) => Object.keys(s.files ?? {}).flatMap((f) => [`dataurl:${f}`, `base64:${f}`]))]);
  return (text, filled) =>
    text
      .replace(TWO, (_all, ...of) => `\n${of.slice(0, 3).filter((x) => x !== undefined).join('\n')}\n`)
      .replace(ME, filled)
      .replace(/\{((?:dataurl|base64):[\w.[\]-]{1,60})\}/g, (all, w: string) => (known.has(w) ? filled : all))
      .replace(/\{big:\d{1,7}\}/g, filled)
      .replace(WORD, (all, w: string) => (known.has(w) ? filled : all));
}

const MAX_DECODED = 5;
// The text as it is written and as an app may come to read it, each once; undefined when it never settles.
function readings(text: string): string[] | undefined {
  const all = [text];
  for (let i = 0; ; i++) {
    const last = all.at(-1)!;
    // Each run of escapes on its own, and in a run that is no text each escape on its own, so a broken one hides none.
    const next = last.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run.replace(/%[0-7][0-9a-f]/gi, (one) => decodeURIComponent(one));
      }
    });
    if (next === last) break;
    if (i === MAX_DECODED) return undefined;
    all.push(next);
  }
  return [...new Set(all.flatMap((t) => [t, t.replaceAll('+', ' ')]))];
}

// What a file for everyone to read may not hold, whoever wrote the plan: a value that could be somebody's or the app's own.
function realValue(text: string): string | undefined {
  if ([...text.matchAll(/[^\s@,;<>"']+@([\w.-]+)/g)].some((m) => !EXAMPLE.test(m[1]!))) return 'an address that could be somebody’s';
  if (/\b\d{1,3}(?:\.\d{1,3}){3}\b|\blocalhost\b|\[[0-9a-f:]{3,}\]/i.test(text)) return 'an address of a network';
  if (redact(hidingShapes(text), {}) !== text) return 'what looks like a key';
  if (/\d(?:[ ()-]?\d){8,}/.test(text)) return 'a long number that could be somebody’s';
  if ([...text.matchAll(/[\w+=-]{20,}/g)].some(([w]) => /\d/.test(w) && /[a-z]/i.test(w))) return 'what looks like a session or an id';
  return undefined;
}

// What a rule wants a header to say, which is never the app's own answer.
const HEADER_WORDS = new Set(['nosniff', 'deny', 'sameorigin', 'default-src', 'script-src', 'frame-ancestors', 'object-src', 'base-uri', 'max-age', 'httponly', 'secure', 'samesite']);

// Whatever is looked for in an answer, at any depth: words of the program, or the very text a step of the plan sent.
// Anything else is a text of the app's.
function fromAnswer(plan: LockPlan, words: Words): boolean {
  return plan.parts.some(({ ask, steps }) => {
    const sent = new Set(steps.flatMap((s) => [...textsIn([s.json, s.form, s.text, s.args]), ...new URLSearchParams(s.send.split('?')[1] ?? '').values()]));
    const asked = ['has', 'lacks', 'want', 'holds'].flatMap((k) => {
      if (ask[k] === undefined || (k === 'lacks' && ask.header !== undefined && HEADER_WORDS.has(String(ask[k]).toLowerCase()))) return [];
      return ask[k] === null ? ['null'] : textsIn(ask[k]);
    });
    return asked.some((t) => /[\p{L}\p{N}]/u.test(words(t, '')) && !sent.has(t));
  });
}

// want names a way to judge there, and no answer.
const NAMED_WANTS: Record<string, readonly string[]> = { limit: ['none', 'round', 'locks'], hears: ['arrives', 'nothing'] };

async function unfit(plan: LockPlan): Promise<string | undefined> {
  if (plan.people?.owner || plan.parts.some((p) => p.steps.some((s) => s.by === 'owner'))) return "it signs in with the seed's own account";
  if (/\{setting:/.test(JSON.stringify(plan))) return 'it names a setting of the copy';
  for (const p of plan.parts) {
    const [name, value] = Object.entries(p.with ?? {})[0] ?? [];
    if (name && value !== null && secretSetting(name)) return `it holds a value of ${name}`;
  }
  const words = await wordsOf(plan);
  const judged = { ...plan, parts: plan.parts.map((p) => (NAMED_WANTS[p.kind]?.includes(p.ask.want as string) ? { ...p, ask: { ...p.ask, want: undefined } } : p)) };
  if (fromAnswer(judged, words)) return 'it looks for a text that an answer held';
  for (const text of textsIn([plan.people, plan.parts])) {
    const all = readings(words(text, 'x'));
    if (!all) return 'it holds a text escaped too many times to read';
    const real = all.map(realValue).find(Boolean);
    if (real) return `it holds ${real}`;
  }
  return undefined;
}

const SEND = /^(?:GET|HEAD|POST|PUT|PATCH|DELETE) \S+$/;
// The routes are the app's own to know, so here each request stands for its own.
const sendsOf = (plan: LockPlan) => textsIn([plan.people, plan.parts]).filter((s) => SEND.test(s)).map((s) => s.split('?')[0]!);

async function planFault(plan: unknown): Promise<string | undefined> {
  const p = obj(plan);
  if (!only(p, ['id', 'people', 'parts'])) return 'it holds more than a plan asks';
  try {
    return (await checkedPlans([plan], sendsOf(p as LockPlan))).refused[0]?.why ?? (await unfit(p as LockPlan));
  } catch {
    return 'it is no plan';
  }
}

// The plan as a lock keeps it: under a name of Trimates' own, with none of the model's words.
export async function lockedPlan(plan: unknown, id: string): Promise<{ plan: LockPlan } | { refused: string }> {
  if (!only(obj(plan), ['id', 'claim', 'at', 'partly', 'people', 'parts'])) return { refused: 'it holds more than a plan does' };
  const { people, parts } = obj(plan) as Plan;
  const kept: LockPlan = { id, ...(people !== undefined ? { people } : {}), parts };
  const why = await planFault(kept);
  return why ? { refused: why } : { plan: kept };
}

const isWords = (v: unknown): boolean => Array.isArray(v) && v.length > 0 && v.length <= 10 && v.every((w) => typeof w === 'string' && w.trim() !== '' && w.length <= 300 && !/[\u0000-\u001f\u007f]/.test(w));
const readKey = (l: ReadLock) => JSON.stringify([l.file, l.by, l.check]);
const tryKey = (l: Try) => JSON.stringify([l.app ?? '', l.by, l.check, l.plan.people ?? null, l.plan.parts]);
const byKey = <T>(list: T[], key: (l: T) => string) => [...new Map(list.map((l) => [key(l), l])).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, l]) => l);

// Whether every entry that was there still is.
export function keepsAll(was: Lock | undefined, now: Lock): boolean {
  const has = new Set([...now.read.map(readKey), ...now.tries.map(tryKey)]);
  return !was || [...was.read.map(readKey), ...was.tries.map(tryKey)].every((k) => has.has(k));
}

// The file with more in it; what is there stays as it is.
export function lockText(was: Lock | undefined, more: Lock): string {
  const read = byKey([...(was?.read ?? []), ...more.read], readKey).map(({ by, check, file, unread }) => ({ by, check, file, ...(unread?.length ? { unread } : {}) }));
  const tries = byKey([...more.tries, ...(was?.tries ?? [])], tryKey).map(({ by, check, app, plan }) => ({ by, check, ...(app !== undefined ? { app } : {}), plan }));
  return `${JSON.stringify({ format: FORMAT, read, tries }, null, 2)}\n`;
}

// Read as strictly as anything from outside: wrong in one place, it is wrong as a whole, since a lock left out in
// silence would look like one that holds.
export async function readLock(text: string): Promise<{ lock: Lock } | { wrong: string }> {
  if (text.length > MAX_TEXT) return { wrong: 'it is too large' };
  let r: Record<string, unknown>;
  try {
    r = obj(JSON.parse(text));
  } catch {
    return { wrong: 'it is not valid JSON' };
  }
  if (r.format !== FORMAT) return { wrong: `its format is not ${FORMAT}${NEWER}` };
  if (!only(r, ['format', 'read', 'tries']) || !Array.isArray(r.read) || !Array.isArray(r.tries)) return { wrong: `it may hold format, read and tries, and nothing else${NEWER}` };
  if (r.read.length + r.tries.length > MAX_LOCKS) return { wrong: `it holds more than ${MAX_LOCKS} locks` };
  for (const [i, v] of r.read.entries()) {
    const l = obj(v);
    if (!only(l, ['by', 'check', 'file', 'unread']) || !(l.unread === undefined || isWords(l.unread)) || !isReader(l.by) || !isCheck(l.check) || !isFile(l.file) || (l.by === 'itten' && !DESIGN_CHECKS.includes(l.check))) return { wrong: `entry ${i + 1} of read is not a tool, a check and a file this Trimates knows${NEWER}` };
  }
  for (const [i, v] of r.tries.entries()) {
    const l = obj(v);
    if (!only(l, ['by', 'check', 'app', 'plan']) || !isTrier(l.by) || !isCheck(l.check) || !(l.app === undefined || l.app === '' || isFile(l.app))) return { wrong: `entry ${i + 1} of tries is not a tool, a check and a plan this Trimates knows${NEWER}` };
    const why = await planFault(l.plan);
    if (why) return { wrong: `the plan in entry ${i + 1} of tries is refused: ${why}` };
  }
  const lock = { read: r.read as ReadLock[], tries: r.tries as Try[] };
  if (new Set(lock.read.map(readKey)).size < lock.read.length || new Set(lock.tries.map((t) => t.plan.id)).size < lock.tries.length) return { wrong: 'it holds one lock twice' };
  return { lock };
}
