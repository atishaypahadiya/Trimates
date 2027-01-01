import { madeUpValue } from './apps.js';
import { mentionsOf, sourcesOf } from './full-strength.js';
import { type Node, programOf, walk } from './js-tree.js';
import type { Plan } from './plan.js';
import type { AppRecipe } from './recipe.js';
import { type Files, word } from './shipped-settings.js';

// An app that mails a code or a link to whoever signs up is given the catcher in the VM (vmrun/guest/mail.mjs) as its
// mail server, through its own settings. Only a copy whose plans need it: with mail an app may ask for a confirmation
// where it asked for none.

type Part = 'host' | 'port' | 'user' | 'pass' | 'url' | 'from' | 'name' | 'on';
const HOST = '127.0.0.1';
const PORT = '587';
const ADDRESS = 'trimates@example.invalid';
const VALUE: Record<Exclude<Part, 'pass'>, string> = { host: HOST, port: PORT, user: ADDRESS, url: `smtp://trimates:trimates@${HOST}:${PORT}`, from: ADDRESS, name: 'Trimates', on: 'true' };

const SENDS = /\bcreateTransport\s*(?:<[^(]{0,200}>)?\(|@nestjs-modules\/mailer|(?:next-auth|@auth\/\w+)\/providers\/(?:nodemailer|email)|@payloadcms\/email-nodemailer/;
const MAILS = /(?:^|_)(?:SMTP|E?MAIL(?:ER)?|NODEMAILER)_/;
const BY_NAME: [RegExp, Part][] = [
  [/^(?:\w+_)?(?:SMTP|MAIL(?:ER)?)_(?:UR[LI]|DSN|CONNECTION(?:_(?:STRING|UR[LI]))?)$/, 'url'],
  [/_(?:HOST(?:NAME)?|SERVER)$/, 'host'],
  [/_PORT$/, 'port'],
  [/_(?:USER(?:NAME|_?ID)?|LOGIN)$/, 'user'],
  [/_(?:PASS(?:WORD|WD)?|PWD)$/, 'pass'],
  [/_FROM_NAME$/, 'name'],
  [/_(?:FROM(?:_(?:ADDRESS|E?MAIL))?|SENDER(?:_E?MAIL)?)$/, 'from'],
  [/^(?:\w+_)?(?:SMTP|E?MAIL)_ENABLED$|^(?:\w+_)?ENABLE_(?:SMTP|E?MAIL)$/, 'on'],
];
const SWITCH = /(?:^|_)(?:SMTP|E?MAIL)(?:_\w+)?_(?:PROVIDER|DRIVER|TRANSPORT(?:ER)?|MAILER|SERVICE|BACKEND)$|^MAILER$/;
const NAME = /(?<![A-Za-z0-9_$])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![A-Za-z0-9_$])/g;
const IN_CALL: Record<string, Part> = { host: 'host', port: 'port', user: 'user', pass: 'pass', url: 'url' };
const keyOf = (n: Node | undefined): string | undefined => (n?.type === 'Identifier' ? (n.name as string) : n?.type === 'StringLiteral' ? (n.value as string) : undefined);

// The settings a call hands straight to nodemailer, whatever they are called.
function inCalls(file: string, text: string): [string, Part][] {
  const out: [string, Part][] = [];
  const program = programOf(file, text);
  const settings = (n: Node, part: Part) => void walk(n, (x) => { if (x.type === 'Identifier' && /^[A-Z][A-Z0-9_]{2,}$/.test(x.name) && !/^(?:PORT|HOST|NODE_ENV)$/.test(x.name)) out.push([x.name as string, part]); });
  if (program) walk(program, (n) => {
    if (n.type !== 'CallExpression' || !/^createTransport$/.test(keyOf(n.callee.property) ?? keyOf(n.callee) ?? '')) return;
    const [given] = n.arguments as Node[];
    if (given && /MemberExpression$/.test(given.type)) return settings(given, 'url');
    if (given) walk(given, (p) => { const part = p.type === 'ObjectProperty' ? IN_CALL[keyOf(p.key) ?? ''] : undefined; if (part) settings(p.value as Node, part); });
  });
  return out;
}

const WEB: [RegExp, string][] = [[/['"]resend['"]|api\.resend\.com/, 'Resend'], [/@sendgrid\/|api\.sendgrid\.com/, 'SendGrid'], [/['"]postmark['"]|api\.postmarkapp\.com/, 'Postmark'], [/client-ses(?:v2)?['"]|\bSESClient\b/, 'Amazon SES'], [/['"]mailgun(?:\.js|-js)['"]|api\.(?:eu\.)?mailgun\.net/, 'Mailgun'], [/api\.brevo\.com|@getbrevo\//, 'Brevo']];

export type MailSettings = { env: Record<string, string> } | { why: string };
export function mailSettings(files: Files): MailSettings {
  const sources = sourcesOf(files);
  files.load?.(sources);
  const texts = sources.map((f) => [f, files.read(f) ?? ''] as const);
  const sends = texts.filter(([, t]) => SENDS.test(t));
  if (!sends.length) {
    const web = WEB.find(([re]) => texts.some(([, t]) => re.test(t)))?.[1];
    return { why: web ? `it sends its mail through ${web}, on the internet, which the VM does not reach` : 'Trimates found no code that sends mail over SMTP' };
  }
  const parts = new Map<string, Part>();
  for (const [f, t] of sends) for (const [n, p] of inCalls(f, t)) if (!parts.has(n)) parts.set(n, p);
  const names = new Set(texts.flatMap(([, t]) => t.match(NAME) ?? []));
  for (const n of names) {
    const part = parts.has(n) || !MAILS.test(n) || /(?:^|_)(?:IMAP|POP3?|OR)(?:_|$)/.test(n) ? undefined : BY_NAME.find(([re]) => re.test(n))?.[1];
    if (part) parts.set(n, part);
  }
  // next-auth's own name for the whole address, where no host is given apart.
  if (parts.get('EMAIL_SERVER') === 'host' && !parts.has('EMAIL_SERVER_HOST') && sends.some(([, t]) => /auth/.test(t) && !/\bcreateTransport\b/.test(t))) parts.set('EMAIL_SERVER', 'url');
  if (![...parts.values()].some((p) => p === 'host' || p === 'url')) return { why: 'no setting says where its mail server is, so it cannot be pointed at the one in the VM' };
  const env = Object.fromEntries([...parts].map(([n, p]) => [n, p === 'pass' ? madeUpValue(n, []) : VALUE[p]]));
  for (const n of names) {
    if (!SWITCH.test(n) || parts.has(n)) continue;
    // The word the code asks for, there or where it sends; the package's own name in an import is none.
    const to = [...texts.filter(([, t]) => word(n).test(t)), ...sends].map(([, t]) => /['"`](smtp)['"`]/i.exec(t)?.[1] ?? /(?:[=!]==?|case)\s*['"`](nodemailer)['"`]/.exec(t)?.[1]).find(Boolean);
    if (to) env[n] = to;
  }
  // What only a comment or a message names is no setting of the app's.
  return { env: Object.fromEntries(Object.entries(env).filter(([n]) => { const { all, unread } = mentionsOf(files, n); return unread || all.length; })) };
}

const NEEDS = /\{(?:me|A|B)\.(?:code|link|token)\}/;
export const needsMail = (plans: Plan[]) => NEEDS.test(JSON.stringify(plans.map((p) => [p.people, p.parts])));

// The recipe for a copy these plans are tried on: with the catcher when one of them needs it, else as it was. why: they
// need it and the app cannot be given it.
// people: the two people of the copy may come in by a mail. They may also come in another way, so the copy goes on without.
export function recipeForPlans(recipe: AppRecipe, files: Files, plans: Plan[], people = false): { recipe: AppRecipe; why?: string } {
  const needed = needsMail(plans);
  if (!needed && !people) return { recipe };
  const got = mailSettings(files);
  if ('why' in got) return { recipe, ...(needed ? { why: got.why } : {}) };
  const names = Object.keys(got.env).sort();
  const { shapes, ...rest } = recipe;
  const kept = Object.fromEntries(Object.entries(shapes ?? {}).filter(([n]) => !names.includes(n)));
  return { recipe: { ...rest, env: { ...recipe.env, ...got.env }, ...(Object.keys(kept).length ? { shapes: kept } : {}), mail: { names } } };
}
