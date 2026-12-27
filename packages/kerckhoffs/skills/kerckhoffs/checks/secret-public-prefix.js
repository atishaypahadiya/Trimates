// secret-public-prefix (SEC-02, with SEC-03): a secret in an environment
// variable whose name carries a prefix the project's framework inlines into
// client code, so the value ships to every visitor.
//
// Not novel: @snytch/nextjs, react-doctor and squirrelscan each cover part of
// this (research/prior-art.md). The check is here to prove the engine end to
// end, and to be measured on paired fixtures.
//
// How it decides, for each variable in each .env file of a project:
//   1. The file must sit in a project's root, beside a package.json, where
//      the frameworks load it; the manifest's frameworks give the public
//      prefixes (lib/frameworks.js). No framework, no prefix. An env file
//      elsewhere is loaded by none of them and is skipped, with a note.
//   2. A variable without one of those prefixes is never reported.
//   3. The value is a key whose issuer documents it as public (a publishable
//      key): not reported, whatever the name says.
//   4. The value is a key whose issuer documents it as secret: an error.
//   5. Otherwise the name: a secret token in it (SECRET, PASSWORD, PRIVATE,
//      SERVICE_ROLE, DATABASE_URL) and no client-safe sign is a warning.
// And for each project with a framework, the variables its source code reads
// (process.env.X, import.meta.env.X, SvelteKit's $env imports) that no env
// file of the project defines: their values are set where the app is
// deployed, so only the name can be judged, by rules 2 and 5. A read in a
// line comment is not a read, and neither is one in the text of a string.
// Values are never written to a finding; lib/keys.js describes a key by
// issuer, kind, prefix and length only, and core/finding.js refuses a finding
// that contains any value the check read.

import { join, dirname, basename } from 'node:path';
import { references, projectOf, uniqueLines, projectFiles, envReads } from '../lib/refs.js';
import { perFile, decode } from '../lib/isolate.js';
import { readFileSync } from 'node:fs';
import { walk, isEnvFile, read } from '../lib/env.js';
import { tokenize } from '../lib/js.js';
import { classifyNamed, keyPhrase, issuerOf, notASecret } from '../lib/keys.js';
import { resolver } from '../lib/issuers.js';
import { isProject, frameworksOf } from '../lib/frameworks.js';
import { hiding, madeUpKey, MADE_UP } from '../lib/made-up.js';
import { aside } from '../lib/quiet.js';
import { finding, fingerprint } from '../core/finding.js';
import { validate } from '../core/schema.js';

export const CHECK = 'secret-public-prefix';
const extensionSchema = JSON.parse(readFileSync(new URL('../schema/finding-kerckhoffs.schema.json', import.meta.url), 'utf8'));

// Tokens that name a credential. TOKEN and KEY are left out on purpose: many
// public values carry them (map tokens, analytics tokens, site keys), and a
// real secret behind such a name is caught by its value where the issuer is
// known. That is a known false negative, traded for precision.
const SECRET_TOKENS = [['SECRET'], ['SECRETS'], ['PASSWORD'], ['PASSWD'], ['PRIVATE'], ['SERVICE', 'ROLE'], ['DATABASE', 'URL']];
// Secrets whose issuers document no prefix for the value, known by the names
// their documentation gives them [S92][S93][S94][S95][S96][S97][S91]. Exact
// names (after a public prefix), since TOKEN and KEY alone are too common.
const ISSUER_SECRET_NAMES = {
  RESEND_API_KEY: "Resend's API key",
  TWILIO_AUTH_TOKEN: "Twilio's auth token",
  TWILIO_API_SECRET: "Twilio's API key secret",
  UPSTASH_REDIS_REST_TOKEN: "Upstash's Redis REST token",
  UPSTASH_VECTOR_REST_TOKEN: "Upstash's Vector REST token",
  UPSTASH_SEARCH_REST_TOKEN: "Upstash's Search REST token",
  QSTASH_TOKEN: "Upstash's QStash token",
  QSTASH_CURRENT_SIGNING_KEY: "Upstash's QStash signing key",
  QSTASH_NEXT_SIGNING_KEY: "Upstash's QStash signing key",
  PINECONE_API_KEY: "Pinecone's API key",
  MAILGUN_API_KEY: "Mailgun's API key",
  POSTMARK_SERVER_TOKEN: "Postmark's server API token",
  POSTMARK_ACCOUNT_TOKEN: "Postmark's account API token",
  VERCEL_TOKEN: "Vercel's access token",
  AI_GATEWAY_API_KEY: "Vercel's AI Gateway API key",
  BLOB_READ_WRITE_TOKEN: "Vercel Blob's read-write token",
};
// Signs that a name is meant for the browser, after the client-safe lists of
// react-doctor and squirrelscan: publishable and anon keys, DSNs, public keys.
const SAFE_TOKENS = ['PUBLISHABLE', 'ANON', 'DSN', 'PUBLIC'];
// Feature flags: a leading switch word, or a boolean value.
const FLAG_HEADS = ['ENABLE', 'DISABLE', 'ALLOW', 'REQUIRE', 'FEATURE', 'FLAG'];
// A name that ends in one of these is about a secret, not one: the address of
// a reset page, the name of a header (DATABASE_URL excepted, above).
const NOT_A_VALUE_TAILS = ['URL', 'URI', 'ENDPOINT', 'PATH', 'HEADER', 'NAME', 'KIND', 'TYPE'];

// Files whose reads of environment variables count: code a bundler builds.
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/;
// A whole-line comment: // ..., or a line of a block comment.
const COMMENT = /^\s*(?:\/\/|\/\*|\*)/;

const has = (tokens, seq) => tokens.some((_, i) => seq.every((s, j) => tokens[i + j] === s));

// The secret token in a name (after its public prefix), or null.
const FIREBASE = 'its name says that it is the address of a Firebase database, which every web config carries: the rules guard the data and not the address';
const isFirebase = (name, token) => /DATABASE.URL/i.test(token) && /FIREBASE/i.test(name);
export function secretToken(rest, value) {
  if (notASecret(value)) return null;
  const tokens = rest.toUpperCase().split(/_+/).filter(Boolean);
  const issued = ISSUER_SECRET_NAMES[tokens.join('_')];
  if (issued) return issued;
  const hit = SECRET_TOKENS.find((seq) => has(tokens, seq));
  if (!hit) return null;
  if (SAFE_TOKENS.some((t) => tokens.includes(t))) return null;
  if (FLAG_HEADS.includes(tokens[0]) || /^(?:true|false|yes|no|on|off)$/i.test(value)) return null;
  if (hit.join('_') !== 'DATABASE_URL' && NOT_A_VALUE_TAILS.includes(tokens.at(-1))) return null;
  return hit.join('_');
}

// The names a file's code has on each line, as LINE:NAME, and none that only
// the text of a string has; null for a file that is not read as JavaScript.
function namesIn(file, text) {
  if (!/\.[cm]?[jt]sx?$/.test(file)) return null;
  const out = new Set();
  const visit = (tokens) => tokens.forEach((t, i) => {
    if (t.type === 'name' || (t.type === 'str' && tokens[i - 1]?.value === '[')) out.add(`${t.line}:${t.value}`);
    if (t.type === 'tpl') t.holes.forEach(visit);
  });
  try { visit(tokenize(text, { jsx: /x$/.test(file) })); } catch { return null; }
  return out;
}

const BASE = { strength: 'MUST', cwe: ['CWE-798', 'CWE-540'], top10: ['A07:2025', 'A01:2025'] };

export function run(root) {
  const resolve = resolver(root);
  const findings = [];
  const notes = [];
  const gaps = [];
  const projects = new Map();
  const files = walk(root, isEnvFile);
  for (const file of files) perFile(gaps, file, () => {
    const dir = dirname(join(root, file));
    if (!isProject(dir)) { notes.push(`${file}: no package.json beside it, so no framework loads it; not checked`); return; }
    if (!projects.has(dir)) {
      const p = frameworksOf(dir, rel(root, dir));
      notes.push(...p.notes);
      gaps.push(...p.gaps);
      projects.set(dir, p);
    }
    const { frameworks } = projects.get(dir);
    const vars = read(root, file);
    const forbidden = vars.flatMap((v) => hiding(v.value, file, ...vars.map((x) => x.name)));
    for (const v of vars) {
      const exposedBy = frameworks.filter((f) => f.prefixes.some((p) => v.name.startsWith(p)));
      if (!exposedBy.length) continue;
      const prefix = exposedBy[0].prefixes.find((p) => v.name.startsWith(p));
      const found = classifyNamed(v.value, v.name);
      const words = found && madeUpKey(found, v.value);
      const key = found ? resolve(found, { file, variable: v.name }) : null;
      if (key?.public) continue;
      const token = key ? null : secretToken(v.name.slice(prefix.length), v.value);
      if (!key && !token) continue;
      const who = exposedBy.map((f) => f.name).join(' and ');
      const message = key
        ? `${v.name} holds ${keyPhrase(key)} (${key.role ? 'by its role claim' : `${key.prefix}…`}, ${key.length} characters). ${who} exposes ${prefix} variables to client code, so the key ships to every visitor. Keep it in an unprefixed variable that only server code reads, and rotate it.`
        : `${v.name} is named as a secret (${token}) but carries the public prefix ${prefix}, which ${who} exposes to client code. If it holds a secret, drop the prefix and read it on the server only; if it is public, rename it so it does not look secret.`;
      const extension = {
        ...BASE,
        variable: v.name,
        publicPrefix: prefix,
        frameworks: exposedBy.map((f) => f.id),
        basis: key ? 'value' : 'name',
        // A JWT key has a role claim, not a documented prefix.
        ...(key ? { secret: { issuer: issuerOf(key), kind: key.kind, ...(key.test !== undefined ? { test: key.test } : {}), ...(key.prefix ? { prefix: key.prefix } : {}), ...(key.role ? { role: key.role } : {}), length: key.length } } : { token }),
        fix: prefixFix(root, file, v, prefix, key),
      };
      const errors = validate(extensionSchema, extension);
      if (errors.length) throw new Error(`kerckhoffs extension for ${v.name}: ${errors.join('; ')}`);
      const said = finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: key ? 'error' : 'warning',
        fingerprint: fingerprint(CHECK, `${file}#${v.name}`),
        message,
        floor: 'security',
        detection: ['config'],
        rules: key ? ['SEC-02', 'SEC-03'] : ['SEC-02'],
        where: { locations: [{ file, line: v.line, symbol: v.name }] },
        extension,
      }, { forbidden });
      findings.push(words ? aside(said, MADE_UP) : !key && isFirebase(v.name, token) && !v.value.includes('@') ? aside(said, FIREBASE) : said);
    }
  });
  // Reads in code of variables no env file of the project defines.
  const defined = new Map();
  for (const file of files) {
    const proj = projectOf(root, file);
    if (proj === null || posixDir(file) !== proj) continue;
    try { for (const v of read(root, file)) (defined.get(proj) ?? defined.set(proj, new Set()).get(proj)).add(v.name); } catch { /* a gap already, above */ }
  }
  const manifests = walk(root, (name) => name === 'package.json');
  let codeReads = 0;
  for (const m of manifests) perFile(gaps, m, () => {
    const proj = posixDir(m);
    const dir = proj === '.' ? root : join(root, proj);
    if (!projects.has(dir)) {
      const p = frameworksOf(dir, proj);
      notes.push(...p.notes);
      gaps.push(...p.gaps);
      projects.set(dir, p);
    }
    const { frameworks } = projects.get(dir);
    if (!frameworks.length) return;
    const reads = new Map();
    for (const file of projectFiles(root, proj)) {
      if (!CODE.test(file)) continue;
      let text;
      try { text = decode(readFileSync(join(root, file))); } catch { continue; }
      if (text.length > 1 << 20) continue;
      let names;
      text.split('\n').forEach((line, i) => {
        if (COMMENT.test(line)) return;
        for (const name of envReads(line)) {
          if (defined.get(proj)?.has(name)) continue;
          if (names === undefined) names = namesIn(file, text);
          if (names && !names.has(`${i + 1}:${name}`)) continue;
          (reads.get(name) ?? reads.set(name, []).get(name)).push({ file, line: i + 1, symbol: name });
        }
      });
    }
    for (const [name, locs] of reads) {
      const exposedBy = frameworks.filter((f) => f.prefixes.some((p) => name.startsWith(p)));
      if (!exposedBy.length) continue;
      const prefix = exposedBy[0].prefixes.find((p) => name.startsWith(p));
      const token = secretToken(name.slice(prefix.length), '');
      if (!token) continue;
      codeReads++;
      const who = exposedBy.map((f) => f.name).join(' and ');
      const where = uniqueLines(locs);
      const plain = name.slice(prefix.length);
      const extension = {
        ...BASE,
        variable: name,
        publicPrefix: prefix,
        frameworks: exposedBy.map((f) => f.id),
        basis: 'name',
        token,
        fix: {
          kind: 'guided',
          locations: where,
          symbols: [name],
          note: `No env file in the repository defines ${name}, so its value is set where the app is deployed. Rename it there to ${plain}, change ${where.length === 1 ? 'the read' : `the ${where.length} reads`} listed to ${plain}, keep ${where.length === 1 ? 'it' : 'them'} in server code, and rebuild. If it held a secret, rotate it.`,
        },
      };
      const errors = validate(extensionSchema, extension);
      if (errors.length) throw new Error(`kerckhoffs extension for ${name}: ${errors.join('; ')}`);
      const said = finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'warning',
        fingerprint: fingerprint(CHECK, `${proj}#code#${name}`),
        message: `${name} is read in code (${where[0].file}:${where[0].line}${where.length > 1 ? ` and ${where.length - 1} more` : ''}) and named as a secret (${token}), but carries the public prefix ${prefix}, which ${who} exposes to client code. No env file in the repository defines it, so it is set where the app is deployed. If it holds a secret, drop the prefix and read it on the server only; if it is public, rename it so it does not look secret.`,
        floor: 'security',
        detection: ['config'],
        rules: ['SEC-02'],
        where: { locations: where },
        extension,
      }, { forbidden: [] });
      findings.push(isFirebase(name, token) ? aside(said, FIREBASE) : said);
    }
  });
  return {
    findings,
    run: {
      envFiles: files.length,
      codeReads,
      projects: [...projects].map(([dir, p]) => ({ dir: rel(root, dir), frameworks: p.frameworks.map((f) => ({ id: f.id, prefixes: f.prefixes })) })),
      notes,
    },
    incomplete: gaps,
  };
}

// The fix: drop the prefix, so no framework sends the value to the client.
// Auto only when nothing but env files names the variable: a rename alone
// would break any code that reads it (client code would get undefined, and
// so would server code reading the old name). Otherwise guided, with every
// place that names it: each env file that defines it and each read.
function prefixFix(root, file, v, prefix, key) {
  const plain = v.name.slice(prefix.length);
  const refs = references(root, projectOf(root, file) ?? '.', [v.name]);
  const code = refs.filter((r) => !isEnvFile(basename(r.file)));
  const rotate = key ? ' Rotate the key: it has shipped.' : '';
  if (!code.length) {
    return {
      kind: 'auto',
      edits: [{ file, line: v.line, column: nameColumn(root, file, v), length: prefix.length, replace: '' }],
      note: `Renames ${v.name} to ${plain}; no code reads it, so nothing else changes.${rotate}${key ? '' : ' If the value is public, rename it so it does not look secret instead.'}`,
    };
  }
  return {
    kind: 'guided',
    locations: uniqueLines(refs),
    symbols: [v.name],
    note: `${code.length} place${code.length === 1 ? '' : 's'} in code read${code.length === 1 ? 's' : ''} ${v.name}, so a rename alone would break ${code.length === 1 ? 'it' : 'them'}. Move what needs the value to server code that reads ${plain}, rename the variable in every env file listed, and rebuild.${rotate}`,
  };
}

// The 1-based column where a variable's name starts on its line.
function nameColumn(root, file, v) {
  const line = decode(readFileSync(join(root, file))).split(/\r?\n/)[v.line - 1] ?? '';
  const m = new RegExp(`^(\\s*(?:export\\s+)?)${v.name.replace(/[.$]/g, '\\$&')}\\s*=`).exec(line);
  if (!m) throw new Error(`${file}:${v.line}: ${v.name} not found where the parser put it`);
  return m[1].length + 1;
}

const posixDir = (file) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.');
const rel = (root, dir) => (dir === root ? '.' : dir.slice(root.length + 1).split('\\').join('/'));
