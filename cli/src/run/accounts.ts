import { randomBytes } from 'node:crypto';
import { madeUpValue } from './apps.js';
import { MADE_UP } from './full-strength.js';
import type { CommitFiles } from './commit-files.js';
import { OWN_EMAIL, OWN_PASSWORD, type OwnCommand, ownCommandIn } from './own-command.js';

// The two people Trimates makes in the copy (vmrun/guest/accounts.mjs): which of the app's routes to try, and what came
// of it.
// authSignUps: sign-ups the project adds to better-auth, under where it answers. admin: the settings the app makes its first
// administrator from, by name. makes: where such a one may make people. codes: where the app is asked to mail somebody a
// code or a link, and where it takes what it mailed.
export type AccountsInput = { signUp: string[]; signIn: string[]; asks: string[]; seeds: string[]; betterAuth?: string[]; authSignUps?: string[]; admin?: FirstAdmin; makes?: string[]; codes?: Codes; looked?: Looked[] };
// A field of a sign-up that the code looks up in a table of its own, as the words of the code have it.
export type Looked = { field: string; table: string; column: string };
// also: where else what was mailed may be given, as with the sign-up itself. own: the routes of one thing by its id, for
// somebody who is let into nothing but what they made.
type Codes = { ask: string[]; take: string[]; also?: string[]; own?: string[] };
// by: the project's own command that makes them, where the app does not at its start.
export type FirstAdmin = { email: string; password: string; by?: OwnCommand };
// way: how they came to be. shut: how many of the routes asked wanted a sign-in. probe: whether a brief could say to
// Kerckhoffs how to sign in. given: the tables that hold rows of the second one's, copied from others'. rights: which of
// them is known to have rights of its own, so that what it may do says nothing of what a person may. took: the fields of
// the sign-up that were given a value from a row the copy held.
export type AccountsMade = { people: number; shut: number; way?: Way; why?: string; probe: boolean; given: string[]; rights?: ('a' | 'b')[]; roles?: { a?: string; b?: string }; took?: string[]; own?: { exit: number; in: boolean } };
const WAYS = ['sign-up', 'seed', 'admin', 'mail'] as const;
type Way = (typeof WAYS)[number];

const UP = /(?:^|[/_-])(?:sign-?up|register|registration|create-?account)(?:$|\/email$)/i;
const USERS = /\/(?:users?|accounts?)$/i;
const IN = /(?:^|[/_-])(?:log-?in|sign-?in|authenticate|sessions?|auth)(?:$|\/(?:email|password|credentials|local)$)/i;
const NOT = /admin|staff|checkout|payment|billing|stripe|subscri|webhook|callback|refresh|reset|forgot|google|github|facebook|apple|magic|otp|invite|[:*]/i;
const MAKES = /\/(?:users?|accounts?|members?)(?:\/(?:create|new|add))?$/i;
// A code or a link for a password forgotten, for a phone or for a second step is none of these.
const OTHER_CODE = /passw|reset|forgot|recover|phone|sms|mobile|2fa|mfa|two-?factor|totp|invit|coupon|promo|discount|webhook|oauth|callback|admin|[:*]/i;
const ASKS_CODE = /(?:^|[/_-])(?:(?:request|send|resend|get|create|start)[/_-]?)(?:\w+[/_-])*(?:code|otp|link|email|magic)$|(?:^|\/)(?:magic(?:-?link)?|(?:login|sign-?in|auth)\/(?:code|otp|magic(?:-?link)?|email))(?:\/(?:send|request|start))?$|(?:code|otp|link)\/(?:send|request|start)$/i;
const TAKES_CODE = /(?:^|[/_-])(?:verify|confirm|activate|validate|consume|check)(?:[/_-]?(?:\w+[/_-])*(?:code|otp|link|e?mail|token|magic|account|registration|sign-?up|login|sign-?in))?$|(?:code|otp|link|magic|e?mail)\/(?:verify|confirm|consume|check|callback)$/i;
// A code that is asked for to make something is given with the thing.
const TO_MAKE = /(?:^|[/_-])(?:creat(?:e|ion)|new)[/_-]?(?:\w+[/_-])*(?:code|otp|link|email)$/i;
const THINGS = /\/[a-z][\w-]*s$/i;
const SEED = /(?:^|\/)(?:seeds?\/[^/]+|[^/]*seed[^/]*)\.(?:[cm]?[jt]s|sql|json)$/i;
const PATH = /^\/[\x21-\x7e]{0,200}$/;

// routes: as Kerckhoffs lists them. files: the commit's, from the top of the repository, those under the app's folder.
// more: what the project's files say (accountsIn).
export function accountsFor(routes: string[], files: string[], more: Pick<AccountsInput, 'betterAuth' | 'authSignUps' | 'admin' | 'looked'> & { authMails?: boolean } = {}): AccountsInput | undefined {
  const of = (method: string) => routes.flatMap((r) => (r.startsWith(`${method} `) && PATH.test(r.slice(method.length + 1)) ? [r.slice(method.length + 1)] : []));
  const posts = of('POST').filter((p) => !NOT.test(p));
  const signIn = posts.filter((p) => IN.test(p)).slice(0, 3);
  // A POST to /users makes a person only in an app that has no route named for it.
  const named = posts.filter((p) => UP.test(p));
  const signUp = (named.length ? named : posts.filter((p) => USERS.test(p))).slice(0, 3);
  const asks = of('GET').filter((p) => !/[*(){}?#[\]]/.test(p)).sort((a, b) => Number(a.includes(':')) - Number(b.includes(':'))).map((p) => p.replace(/:[^/]+/g, '0')).slice(0, 40);
  const seeds = files.filter((f) => SEED.test(f) && /^[A-Za-z0-9._@/-]{1,300}$/.test(f)).slice(0, 10);
  const { betterAuth, authSignUps, admin } = more;
  const mail = of('POST').filter((p) => !OTHER_CODE.test(p));
  const ask = mail.filter((p) => ASKS_CODE.test(p)).slice(0, 3);
  const things = ask.some((p) => TO_MAKE.test(p)) ? posts.filter((p) => THINGS.test(p) && !OTHER_CODE.test(p)).sort((a, b) => a.split('/').length - b.split('/').length).slice(0, 3) : [];
  const also = ask.length ? [...new Set([...named.slice(0, 3), ...signIn, ...things])] : [];
  const own = things.length ? of('GET').filter((p) => p.split(':').length === 2 && !/[*(){}?#[\]]/.test(p)).slice(0, 10) : [];
  const codes: Codes = { ...(also.length ? { also } : {}), ...(own.length ? { own } : {}), ask, take: mail.filter((p) => TAKES_CODE.test(p) && !ASKS_CODE.test(p)).slice(0, 4) };
  // A stranger may be given an account, and its session, by one request to where people are made.
  const atOnce = !named.length && signUp.length;
  if (!asks.length || !(betterAuth?.length || atOnce || codes.ask.length || (signIn.length && (signUp.length || seeds.length || admin)))) return undefined;
  const makes = admin ? of('POST').filter((p) => MAKES.test(p) && !p.includes(':')).slice(0, 3) : [];
  return { signUp, signIn, asks, seeds, ...(signUp.length && more.looked?.length ? { looked: more.looked } : {}), ...(betterAuth?.length ? { betterAuth } : {}), ...(betterAuth?.length && authSignUps?.length ? { authSignUps } : {}), ...(admin ? { admin, makes } : {}), ...(codes.ask.length || codes.take.length || (betterAuth?.length && more.authMails) ? { codes } : {}) };
}

type Files = Pick<CommitFiles, 'files' | 'read' | 'load'>;
const CODE = /\.[cm]?[jt]sx?$/;
const NOT_APP = /(?:^|\/)(?:node_modules|tests?|__tests__|e2e)\/|\.(?:test|spec|d)\.[cm]?[jt]sx?$/;
const MOUNT = /['"`]((?:\/[\w.-]{1,40}){0,4}\/[\w-]{0,20}auth)(?:\/[^'"`]{0,20})?['"`]/gi;
const BASE = /\bbasePath\s*:\s*['"`]((?:\/[\w.-]{1,40}){1,5})\/?['"`]/g;
// Where better-auth may be in an app that uses it. Words of the code, not a reading of it: the running app is asked at
// each which one it is.
export function betterAuthAt(files: Files): string[] {
  const packages = files.files.filter((f) => /(?:^|\/)package\.json$/.test(f) && !NOT_APP.test(f)).slice(0, 200);
  files.load(packages);
  if (!packages.some((f) => /"better-auth"\s*:/.test(files.read(f) ?? ''))) return [];
  const code = files.files.filter((f) => CODE.test(f) && !NOT_APP.test(f)).slice(0, 3000);
  files.load(code);
  const texts = code.map((f) => files.read(f) ?? '').filter((t) => /better-?auth|auth\.handler/i.test(t));
  const named = [BASE, MOUNT].flatMap((re) => texts.flatMap((t) => [...t.matchAll(re)].map((m) => m[1]!)));
  return [...new Set(['/api/auth', ...named, ...named.filter((p) => !p.startsWith('/api/')).map((p) => `/api${p}`)])].slice(0, 12);
}

const codeOf = (files: Files): string[] => {
  const code = files.files.filter((f) => CODE.test(f) && !NOT_APP.test(f)).slice(0, 3000);
  files.load(code);
  return code.map((f) => files.read(f) ?? '');
};

const ENDPOINT = /\bcreateAuthEndpoint\s*\(\s*['"`]((?:\/[\w-]{1,40}){1,5})['"`]/g;
export function authSignUpsIn(files: Files): string[] {
  return [...new Set(codeOf(files).flatMap((t) => [...t.matchAll(ENDPOINT)].map((m) => m[1]!)))].filter((p) => UP.test(p) && !NOT.test(p)).slice(0, 3);
}

// The names of the two settings an app makes its first administrator from: alike but for their ends. A database's own
// user is none.
const ADMIN = /(?<![A-Za-z0-9_$])((?:[A-Z][A-Z0-9]*_)*(?:ADMIN|SUPER_?USER|SUPERADMIN|ROOT|OWNER)_(?:USER_)?)(E?MAIL|USER(?:NAME)?|LOGIN)(?![A-Za-z0-9_$])/g;
const NOT_PERSON = /(?:^|_)(?:SMTP|MAILER|DB|DATABASE|PG|POSTGRES(?:QL)?|MYSQL|MARIADB|MONGO(?:DB)?|REDIS|RABBIT\w*|MINIO|S3)_/;
export function firstAdminIn(files: Files): FirstAdmin | undefined {
  const all = codeOf(files).join('\n');
  const found = [...all.matchAll(ADMIN)].filter((m) => !NOT_PERSON.test(m[1]!)).sort((a, b) => Number(/MAIL/.test(b[2]!)) - Number(/MAIL/.test(a[2]!)));
  for (const m of found) {
    const password = ['PASSWORD', 'PASS', 'PWD'].map((w) => m[1] + w).find((n) => new RegExp(`(?<![A-Za-z0-9_$])${n}(?![A-Za-z0-9_$])`).test(all));
    if (password) return { email: m[0], password };
  }
  return undefined;
}

// Somebody else's invitation, or what opens a door, is nobody's to hand out.
const NOT_TAKEN = /code|invit|token|key|secret|pass|hash|coupon|promo|refer/i;
const SIGNS_UP = /sign-?up|regist|create-?account/i;
const FROM_BODY = /\{([^{}]{1,2000})\}\s*(?::\s*[\w.<>[\]]{1,80}\s*)?=\s*(?:await\s+)?(?:\w+\.){0,3}(?:body|json\(\))/g;
const OF_BODY = /^(?:(?:req|request|ctx\.request)\.)?(?:body|input|dto|payload)\.(\w{1,40})$/;
const LOOKS = [
  /\.(\w{1,60})\.find(?:First|Unique|One)(?:OrThrow|OrFail)?\s*\(\s*\{\s*where\s*:\s*\{\s*(\w{1,60})\s*(?::\s*([\w.]{1,80}))?\s*[,}]/g,
  /\beq\s*\(\s*(\w{1,60})\.(\w{1,60})\s*,\s*([\w.]{1,80})\s*\)/g,
];
// Words of the code again: the copy's own database has to know the table and the column, and the app to take the value.
export function lookedUpIn(files: Files): Looked[] {
  const code = files.files.filter((f) => CODE.test(f) && !NOT_APP.test(f)).slice(0, 3000);
  files.load(code);
  const out = new Map<string, Looked>();
  for (const f of code) {
    const text = files.read(f) ?? '';
    if (!SIGNS_UP.test(f) && !SIGNS_UP.test(text)) continue;
    const names = new Map<string, string>();
    for (const m of text.matchAll(FROM_BODY)) for (const part of m[1]!.split(',')) {
      const one = /^\s*(\w{1,40})\s*(?::\s*(\w{1,40}))?\s*(?:=[^=].*)?$/s.exec(part);
      if (one) names.set(one[2] ?? one[1]!, one[1]!);
    }
    for (const re of LOOKS) for (const [, table, column, value = column] of text.matchAll(re)) {
      const field = names.get(value!) ?? OF_BODY.exec(value!)?.[1];
      if (field && ![field, column!, table!].some((w) => NOT_TAKEN.test(w))) out.set(`${field} ${table} ${column}`, { field, table: table!, column: column! });
    }
  }
  return [...out.values()].slice(0, 10);
}
const adminIn = (files: Files): FirstAdmin | undefined => {
  const by = ownCommandIn(files);
  const first = firstAdminIn(files);
  return by ? { ...(first ?? { email: OWN_EMAIL, password: OWN_PASSWORD }), by } : first;
};

// Whether better-auth is set to mail a code or a link: only then is the copy given what catches mail for its sake.
const authMailsIn = (files: Files) => codeOf(files).some((t) => /\b(?:emailOTP|magicLink)\s*\(|\brequireEmailVerification\b/.test(t) && /better-auth/.test(t));

export const accountsIn = (files: Files): Pick<AccountsInput, 'betterAuth' | 'authSignUps' | 'admin' | 'looked'> & { authMails?: boolean } => ({ looked: lookedUpIn(files), betterAuth: betterAuthAt(files), authSignUps: authSignUpsIn(files), admin: adminIn(files), authMails: authMailsIn(files) });

// Values of Trimates' own for that administrator, in the settings of a copy. The project's own values are never used: a password in its files may open something real.
export function withFirstAdmin<R extends { env: Record<string, string>; shapes?: Record<string, unknown> }>(recipe: R, admin: FirstAdmin | undefined): R {
  if (!admin) return recipe;
  // It starts as every secret made up for a copy does, by which it is known for one of those and not shown.
  const word = `${MADE_UP}Aa1!${randomBytes(8).toString('hex')}`;
  const { shapes, ...rest } = recipe;
  // Else the VM would put a value of its own in place of the one that signs in.
  const kept = Object.entries(shapes ?? {}).filter(([n]) => n !== admin.email && n !== admin.password);
  const email = madeUpValue(admin.email, []);
  return { ...rest, env: { ...recipe.env, [admin.email]: email, [admin.password]: word, ...(admin.by ? { [OWN_EMAIL]: email, [OWN_PASSWORD]: word } : {}) }, ...(kept.length ? { shapes: Object.fromEntries(kept) } : {}) } as R;
}

export function readAccounts(text: string, say: (s: string) => string): AccountsMade | undefined {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!o || typeof o !== 'object' || o.format !== 'trimates-accounts/1') return undefined;
  const own = o.own as Record<string, unknown> | undefined;
  const count = (v: unknown, max: number) => (Number.isInteger(v) && (v as number) >= 0 ? Math.min(v as number, max) : 0);
  const people = count(o.people, 2);
  const took = (Array.isArray(o.took) ? o.took : []).filter((x): x is string => typeof x === 'string' && /^\w{1,40}$/.test(x)).slice(0, 5);
  const role = (n: 'a' | 'b') => { const v = (o!.roles as Record<string, unknown> | undefined)?.[n]; return typeof v === 'string' && /^[A-Za-z][\w, -]{0,99}$/.test(v) ? say(v) : undefined; };
  const rights = (Array.isArray(o.rights) ? o.rights : []).filter((x): x is 'a' | 'b' => x === 'a' || x === 'b').slice(0, 2);
  return {
    people,
    shut: count(o.shut, 40),
    ...(people && WAYS.includes(o.way as Way) ? { way: o.way as Way } : {}),
    ...(people && rights.length ? { rights } : {}),
    ...(people && (role('a') || role('b')) ? { roles: { ...(role('a') ? { a: role('a') } : {}), ...(role('b') ? { b: role('b') } : {}) } } : {}),
    ...(people && took.length ? { took } : {}),
    ...(own && Number.isInteger(own.exit) ? { own: { exit: own.exit as number, in: own.in === true } } : {}),
    ...(typeof o.why === 'string' ? { why: say(o.why.slice(0, 300)) } : {}),
    probe: people === 2 && o.probe === true,
    given: Array.isArray(o.given) ? o.given.slice(0, 20).flatMap((t) => (typeof t === 'string' && /^\w{1,63}$/.test(t) ? [t] : [])) : [],
  };
}

// What needs someone signed in, of what Kerckhoffs' probe can see.
export const SIGNED_IN: ReadonlySet<string> = new Set(['object-ownership', 'mass-assignment', 'client-derived-value', 'input-bounds', 'csrf']);

const ownSaid = ({ exit, in: entered }: { exit: number; in: boolean }) =>
  `The project's own command that makes an administrator was run once in the copy, with an address and a password Trimates made up: ${exit ? `it ended with exit ${exit}, and was not tried another way` : entered ? 'that administrator was asked only for counting rows, and nothing they may do is told as open to others' : 'nobody could sign in with them'}`;

export const accountsSaid = (a: AccountsMade | undefined, rows: { rule: string; route: string; outcome: string }[]): string => `${whoSaid(a, rows)}${a?.people ? `. ${rolesSaid(a)}` : ''}${a?.own ? `. ${ownSaid(a.own)}` : ''}`;

const rolesSaid = ({ people, roles }: AccountsMade) => (!roles ? `No role of ${people === 2 ? 'theirs' : 'that account'} was found in the copy's tables` : `In the copy's tables the role of the first is ${roles.a ?? 'not said'}${people === 2 ? `, and of the second ${roles.b ?? 'not said'}` : ''}`);

function whoSaid(a: AccountsMade | undefined, rows: { rule: string; route: string; outcome: string }[]): string {
  if (!a) return 'nobody signed in, as Trimates found no route that signs in, so what is behind a sign-in was not tried';
  if (!a.people) return a.shut ? `nobody could sign in: ${a.why ?? 'no reason was given'}. ${a.shut} of the routes asked want a sign-in, and what is behind them was not tried` : 'no route it was asked wanted a sign-in';
  const how = `${a.people === 2 ? 'two accounts' : 'one account'} ${a.way === 'seed' ? "from the project's seed" : a.way === 'mail' ? 'made in the copy, by the codes or links the app mailed them, which Trimates caught in the VM' : a.way !== 'admin' ? "made in the copy by the app's own sign-up" : a.rights?.includes('a') ? 'the app makes for its first administrator, with a password Trimates made up' : 'made in the copy by its first administrator, whose password Trimates made up'}${a.took?.length ? `, with a value for ${a.took.join(' and ')} from a row the app had made in the copy` : ''}`;
  if (!a.probe) return `signed in with ${how}, for counting rows only: ${a.people !== 2 ? 'the probe needs two' : a.rights?.length ? 'one of them has rights of its own, so what it may do is no hole' : 'the brief for the probe cannot say how this app signs in'}`;
  const tried = rows.filter((r) => SIGNED_IN.has(r.rule) && (r.outcome === 'seen' || r.outcome === 'not-seen'));
  const each = [...new Set(tried.map((r) => r.rule))].map((rule) => {
    const of = (o: string) => tried.filter((r) => r.rule === rule && r.outcome === o).map((r) => r.route);
    const [seen, not] = [of('seen'), of('not-seen')];
    return `${rule} ${[seen.length ? `seen on ${seen.slice(0, 5).join(', ')}` : '', not.length ? `not seen on ${not.slice(0, 5).join(', ')}${not.length > 5 ? ` and ${not.length - 5} more` : ''}` : ''].filter(Boolean).join(', ')}`;
  });
  return `signed in with ${how}. Tried with them: ${each.join('; ') || 'nothing Trimates could judge'}`;
}
