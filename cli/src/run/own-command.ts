import type { CommitFiles } from './commit-files.js';

// The project's own command that makes somebody with an account: one of its package.json scripts, or one its documents or
// shell scripts write out. It is run in the copy only, once, with an address and a password made up for it, so what is
// taken here is a plain node command and words of it whose meaning is known. Anything else is left alone.
export const OWN_EMAIL = 'TRIMATES_ADMIN_EMAIL';
export const OWN_PASSWORD = 'TRIMATES_ADMIN_PASSWORD';
export type OwnCommand = { dir: string; run: string; said: string };

type Files = Pick<CommitFiles, 'files' | 'read' | 'load'>;
type Found = OwnCommand & { admin: boolean; built: boolean };
const MAKER = '(?:create|add|make|new|bootstrap)[:_-]?(?:first[:_-]?|initial[:_-]?)?(?:super[:_-]?)?(?:admin(?:istrator)?|user|owner|account)|(?:admin|user|superuser|account):(?:create|add|new)';
const NAMED = new RegExp(`^(?:[a-z]+:)?(?:${MAKER})(?::prod(?:uction)?)?$`, 'i');
const SCRIPT = /^(node|tsx|ts-node|bun|bun run|npx tsx)((?: --?[\w=./-]+)*) ((?:\.\/)?[\w@.-][\w@./-]{0,200}\.[cm]?[jt]s)$/;
const WRITTEN = new RegExp(`\\bnode\\s+((?:\\./)?[\\w@.-][\\w@./-]{0,200}\\.[cm]?js)\\s+(${MAKER})(?=\\s)([^\\n;|&'\`#)>]*)`, 'gi');
// The settings written right before it, as NAME=value.
const BEFORE = /((?:\b[A-Z][A-Z0-9_]*=(?:"[^"\n]*"|\$\([^)\n]*\)|[^\s"'`]+)\s+)*)(?:exec\s+)?$/;
const SKIP = /(?:^|\/)(?:node_modules|tests?|__tests__|e2e|examples?|fixtures)\//;
const MAIL = /mail/i;
const PASS = /passw|passphrase|_pass$|_pwd$/i;
const SET = /\bprocess\.env(?:\.([A-Z][A-Z0-9_]*)|\[['"]([A-Z][A-Z0-9_]*)['"]\])/g;

const inside = (file: string) => !file.split('/').includes('..');
const best = (found: Found[]): OwnCommand | undefined => {
  // An administrator can make others. What is built needs none of the tools that only a developer's install has.
  const [first] = found.sort((a, b) => Number(b.admin) - Number(a.admin) || Number(b.built) - Number(a.built));
  return first && { dir: first.dir, run: first.run, said: first.said };
};

function scriptsOf(text: string | undefined): [string, string][] {
  try {
    const { scripts } = JSON.parse(text ?? '') as { scripts?: unknown };
    return Object.entries(scripts && typeof scripts === 'object' ? scripts : {}).filter((e): e is [string, string] => typeof e[1] === 'string');
  } catch {
    return [];
  }
}

function byScript(files: Files): OwnCommand | undefined {
  const packages = files.files.filter((f) => /(?:^|\/)package\.json$/.test(f) && !SKIP.test(f)).slice(0, 200);
  files.load(packages);
  const found: Found[] = [];
  for (const f of packages) {
    const dir = f.slice(0, -'package.json'.length).replace(/\/$/, '');
    for (const [name, written] of scriptsOf(files.read(f))) {
      const m = NAMED.test(name) ? SCRIPT.exec(written.trim()) : null;
      if (!m || !inside(m[3]!)) continue;
      // dist/scripts/create-admin.js says nothing before it is built, so its source is read, by its name.
      const base = m[3]!.split('/').at(-1)!.replace(/\.[cm]?[jt]s$/, '');
      const sources = files.files.filter((s) => !SKIP.test(s) && s.startsWith(dir ? `${dir}/` : '') && /\.[cm]?[jt]s$/.test(s) && s.split('/').at(-1)!.replace(/\.[cm]?[jt]s$/, '') === base);
      if (sources.length !== 1) continue;
      const names = [...new Set([...(files.read(sources[0]!) ?? '').matchAll(SET)].map((x) => x[1] ?? x[2]!))];
      const mail = names.filter((n) => MAIL.test(n) && !PASS.test(n));
      const pass = names.filter((n) => PASS.test(n));
      if (mail.length !== 1 || pass.length !== 1) continue;
      found.push({ dir, run: `${mail[0]}="$${OWN_EMAIL}" ${pass[0]}="$${OWN_PASSWORD}" ${m[0]}`, said: m[0], built: m[1] === 'node' && !/ts$/.test(m[3]!), admin: /admin|owner|super/i.test(name) });
    }
  }
  return best(found);
}

// Its words with Trimates' own values in place of the person's, or undefined where one of them is not understood.
function wordsOf(text: string, known: { mail: boolean; pass: boolean }): string[] | undefined {
  const words: string[] = [];
  for (const [, double, plain] of text.matchAll(/"([^"]*)"|(\S+)/g)) {
    const w = double ?? plain!;
    const open = /^[$<{[]/.test(w);
    if (!known.mail && (/^[\w.+-]+@[\w.-]+$/.test(w) || (open && (MAIL.test(w) || w === '$1')))) {
      known.mail = true;
      words.push(`"$${OWN_EMAIL}"`);
    } else if (!known.pass && open && PASS.test(w)) {
      known.pass = true;
      words.push(`"$${OWN_PASSWORD}"`);
    } else if (/^--?[\w-]+$/.test(w)) words.push(w);
    else if (/^\p{L}[\p{L}\p{N} _-]{0,40}$/u.test(w) || (open && /name/i.test(w))) words.push('"Pat Tester"');
    else return undefined;
  }
  return words;
}

function byDocument(files: Files): OwnCommand | undefined {
  const texts = files.files.filter((f) => !SKIP.test(f) && /(?:\.sh|\.md|(?:^|\/)Dockerfile[\w.-]*)$/i.test(f)).slice(0, 300);
  files.load(texts);
  const found: Found[] = [];
  for (const line of texts.flatMap((f) => (files.read(f) ?? '').slice(0, 500_000).split('\n')).filter((l) => l.length < 1000)) {
    for (const m of line.matchAll(WRITTEN)) {
      if (!inside(m[1]!)) continue;
      const set = [...BEFORE.exec(line.slice(0, m.index))![1]!.matchAll(/([A-Z][A-Z0-9_]*)=/g)].map((x) => x[1]!);
      if (set.some((n) => !PASS.test(n) && !MAIL.test(n))) continue;
      const known = { mail: set.some((n) => MAIL.test(n) && !PASS.test(n)), pass: set.some((n) => PASS.test(n)) };
      const words = wordsOf(m[3]!, known);
      if (!words || !known.mail || !known.pass) continue;
      const run = [...set.map((n) => `${n}="$${PASS.test(n) ? OWN_PASSWORD : OWN_EMAIL}"`), 'node', m[1]!, m[2]!, ...words].join(' ');
      found.push({ dir: '', run, said: `node ${m[1]!} ${m[2]!}`, built: true, admin: /admin|owner|super/i.test(`${m[2]!} ${words.join(' ')}`) });
    }
  }
  return best(found);
}

export const ownCommandIn = (files: Files): OwnCommand | undefined => byScript(files) ?? byDocument(files);
