import type { CommitFiles } from './commit-files.js';

// The two people Trimates makes in the copy (vmrun/guest/accounts.mjs): which of the app's routes to try, and what came
// of it.
export type AccountsInput = { signUp: string[]; signIn: string[]; asks: string[]; seeds: string[]; betterAuth?: string[] };
// way: how they came to be. shut: how many of the routes asked wanted a sign-in. probe: whether a brief could say to
// Kerckhoffs how to sign in. given: the tables that hold rows of the second one's, copied from others'.
export type AccountsMade = { people: number; shut: number; way?: 'sign-up' | 'seed'; why?: string; probe: boolean; given: string[] };

const UP = /(?:^|[/_-])(?:sign-?up|register|registration|create-?account)(?:$|\/email$)/i;
const USERS = /\/(?:users?|accounts?)$/i;
const IN = /(?:^|[/_-])(?:log-?in|sign-?in|authenticate|sessions?|auth)(?:$|\/(?:email|password|credentials|local)$)/i;
const NOT = /admin|staff|webhook|callback|refresh|reset|forgot|google|github|facebook|apple|magic|otp|invite|[:*]/i;
const SEED = /(?:^|\/)(?:seeds?\/[^/]+|[^/]*seed[^/]*)\.(?:[cm]?[jt]s|sql|json)$/i;
const PATH = /^\/[\x21-\x7e]{0,200}$/;

// routes: as Kerckhoffs lists them. files: the commit's, from the top of the repository, those under the app's folder.
// betterAuth: from betterAuthAt.
export function accountsFor(routes: string[], files: string[], betterAuth: string[] = []): AccountsInput | undefined {
  const of = (method: string) => routes.flatMap((r) => (r.startsWith(`${method} `) && PATH.test(r.slice(method.length + 1)) ? [r.slice(method.length + 1)] : []));
  const posts = of('POST').filter((p) => !NOT.test(p));
  const signIn = posts.filter((p) => IN.test(p)).slice(0, 3);
  // A POST to /users makes a person only in an app that has no route named for it.
  const named = posts.filter((p) => UP.test(p));
  const signUp = (named.length ? named : posts.filter((p) => USERS.test(p))).slice(0, 3);
  const asks = of('GET').filter((p) => !/[*(){}?#[\]]/.test(p)).sort((a, b) => Number(a.includes(':')) - Number(b.includes(':'))).map((p) => p.replace(/:[^/]+/g, '0')).slice(0, 40);
  const seeds = files.filter((f) => SEED.test(f) && /^[A-Za-z0-9._@/-]{1,300}$/.test(f)).slice(0, 10);
  if (!asks.length || !(betterAuth.length || (signIn.length && (signUp.length || seeds.length)))) return undefined;
  return { signUp, signIn, asks, seeds, ...(betterAuth.length ? { betterAuth } : {}) };
}

const CODE = /\.[cm]?[jt]sx?$/;
const NOT_APP = /(?:^|\/)(?:node_modules|tests?|__tests__|e2e)\/|\.(?:test|spec|d)\.[cm]?[jt]sx?$/;
const MOUNT = /['"`]((?:\/[\w.-]{1,40}){0,4}\/[\w-]{0,20}auth)(?:\/[^'"`]{0,20})?['"`]/gi;
const BASE = /\bbasePath\s*:\s*['"`]((?:\/[\w.-]{1,40}){1,5})\/?['"`]/g;
// Where better-auth may be in an app that uses it. Words of the code, not a reading of it: the running app is asked at
// each which one it is.
export function betterAuthAt(files: Pick<CommitFiles, 'files' | 'read' | 'load'>): string[] {
  const packages = files.files.filter((f) => /(?:^|\/)package\.json$/.test(f) && !NOT_APP.test(f)).slice(0, 200);
  files.load(packages);
  if (!packages.some((f) => /"better-auth"\s*:/.test(files.read(f) ?? ''))) return [];
  const code = files.files.filter((f) => CODE.test(f) && !NOT_APP.test(f)).slice(0, 3000);
  files.load(code);
  const texts = code.map((f) => files.read(f) ?? '').filter((t) => /better-?auth|auth\.handler/i.test(t));
  const named = [BASE, MOUNT].flatMap((re) => texts.flatMap((t) => [...t.matchAll(re)].map((m) => m[1]!)));
  return [...new Set(['/api/auth', ...named, ...named.filter((p) => !p.startsWith('/api/')).map((p) => `/api${p}`)])].slice(0, 12);
}

export function readAccounts(text: string, say: (s: string) => string): AccountsMade | undefined {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!o || typeof o !== 'object' || o.format !== 'trimates-accounts/1') return undefined;
  const count = (v: unknown, max: number) => (Number.isInteger(v) && (v as number) >= 0 ? Math.min(v as number, max) : 0);
  const people = count(o.people, 2);
  return {
    people,
    shut: count(o.shut, 40),
    ...(people && (o.way === 'sign-up' || o.way === 'seed') ? { way: o.way } : {}),
    ...(typeof o.why === 'string' ? { why: say(o.why.slice(0, 300)) } : {}),
    probe: people === 2 && o.probe === true,
    given: Array.isArray(o.given) ? o.given.slice(0, 20).flatMap((t) => (typeof t === 'string' && /^\w{1,63}$/.test(t) ? [t] : [])) : [],
  };
}

// What needs someone signed in, of what Kerckhoffs' probe can see.
export const SIGNED_IN: ReadonlySet<string> = new Set(['object-ownership', 'mass-assignment', 'client-derived-value', 'input-bounds', 'csrf']);

export function accountsSaid(a: AccountsMade | undefined, rows: { rule: string; route: string; outcome: string }[]): string {
  if (!a) return 'nobody signed in, as Trimates found no route that signs in, so what is behind a sign-in was not tried';
  if (!a.people) return a.shut ? `nobody could sign in: ${a.why ?? 'no reason was given'}. ${a.shut} of the routes asked want a sign-in, and what is behind them was not tried` : 'no route it was asked wanted a sign-in';
  const how = `${a.people === 2 ? 'two accounts' : 'one account'} ${a.way === 'seed' ? "from the project's seed" : "made in the copy by the app's own sign-up"}`;
  if (!a.probe) return `signed in with ${how}, for counting rows only: ${a.people === 2 ? 'the brief for the probe cannot say how this app signs in' : 'the probe needs two'}`;
  const tried = rows.filter((r) => SIGNED_IN.has(r.rule) && (r.outcome === 'seen' || r.outcome === 'not-seen'));
  const each = [...new Set(tried.map((r) => r.rule))].map((rule) => {
    const of = (o: string) => tried.filter((r) => r.rule === rule && r.outcome === o).map((r) => r.route);
    const [seen, not] = [of('seen'), of('not-seen')];
    return `${rule} ${[seen.length ? `seen on ${seen.slice(0, 5).join(', ')}` : '', not.length ? `not seen on ${not.slice(0, 5).join(', ')}${not.length > 5 ? ` and ${not.length - 5} more` : ''}` : ''].filter(Boolean).join(', ')}`;
  });
  return `signed in with ${how}. Tried with them: ${each.join('; ') || 'nothing Trimates could judge'}`;
}
