// secret-in-repo (SEC-04): a secret in a file that is committed, or that
// nothing keeps out of the next commit. A secret that reached history stays
// compromised after the file is deleted; rotate it.
//
// Which files: everything under the root outside dependencies and build
// output that git would carry. With root/.git/index readable, a tracked file
// is committed (whatever .gitignore says now: a rule added after the commit
// does not remove it); an untracked file that no .gitignore rule covers is
// one git add away. Without an index, a file no .gitignore rule covers is
// taken as committed (lib/git.js says what is read). A file that only
// .git/info/exclude or core.excludesFile keeps out is info: those rules
// are this machine's, and a fresh clone's git add takes the file in.
//
// What counts as a secret:
//   - in any text file: a key its issuer documents as secret (lib/keys.js:
//     Stripe secret and restricted keys, Supabase secret keys, a
//     service_role JWT), error; a warning for a test-mode key, and for a
//     private key in an example file;
//   - in an .env file, a file a compose file names as an env_file, or a
//     compose service's environment: a variable whose name says secret (as
//     in secret-public-prefix) with a value,
//     warning: the name is the evidence, not the value. ${VAR} is Compose
//     filling the value in, not a value. A Resend variable's re_ value is a
//     key (lib/keys.js, classifyNamed).
//     Nothing is written by an address with no password in it, or by the path
//     of a file. Since the name alone is the evidence, a person decides, and
//     is told what the file shows: words or not, and which port is open.
//   - in a Hono or Fastify app: a text in the code that a token is checked
//     with (hono/jwt, @fastify/jwt, jsonwebtoken, jose), error. A public key
//     is none.
// A compose file outside the YAML subset Kerckhoffs reads is not read for
// its variables, and the run is partial; keys in it are still found by
// value.
// A documented test key (sk_test_, rk_test_) in tests, fixtures, examples
// or docs is what SEC-08 asks for, and is not reported. Placeholders in
// .env.example files are not values.
// The value is never written: a finding names the file, the line, the
// variable and what the key is (issuer, kind, prefix, length).

import { readFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { walk, within, isEnvFile, parse, written, urlOnly } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { findKeys, classifyNamed, keyPhrase, rotation, misuse, issuerOf } from '../lib/keys.js';
import { apps } from '../lib/app/index.js';
import { composeFiles, readCompose } from '../lib/compose.js';
import { resolver } from '../lib/issuers.js';
import { excludedBy, tracked } from '../lib/git.js';
import { perFile, decode } from '../lib/isolate.js';
import { secretToken } from './secret-public-prefix.js';
import { hiding, databaseUrl, doubtOfKey, holdsNoPassword, inTests, isHere, MADE_UP, readable, saysFake } from '../lib/made-up.js';
import { byHand } from '../lib/by-hand.js';
import { keepReason } from '../lib/reasons.js';
import { aside, proved } from '../lib/quiet.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { outsideRoutes } from '../lib/aside.js';

export const CHECK = 'secret-in-repo';
export const TEXT = /\.(?:[cm]?[jt]sx?|json|ya?ml|toml|ini|cfg|conf|properties|sh|bash|zsh|py|rb|go|java|kt|php|cs|rs|swift|vue|svelte|astro|html?|md|txt|tf|tfvars|sql|xml|gradle|npmrc|env)$/i;
export const NAMED = /^(?:Dockerfile|Containerfile|Makefile|Procfile|\.npmrc|\.yarnrc|\.netrc|\.pgpass|yarn\.lock|bun\.lock)$/;
export const TESTY = outsideRoutes(/(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|docs?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$/i);
const EXAMPLE = /\.(?:example|sample|template|dist|defaults?)$/i;
// Placeholders, matched against the text a value holds as written
// (lib/env.js, written): its variables are taken out already, so a $ left in
// it is text.
const EMPTY = /^(?:|null|none|undefined)$/i;
const FILLER = 'the value reads like one left there to be filled in, and that nothing runs with it was not seen';
const PLACEHOLDER = /^(?:|change[-_ ]?me|changeit|replace[-_ ]?me|your[-_ ].*|<.*>|x{3,}|\*{3,}|\.{3}|todo|tbd|example|placeholder|secret|password|null|none|undefined|test|dummy|fake)$/i;
const MAX = 1024 * 1024;


// A file for development by its path, or by what is written at its top.
const FOR_DEV = /(?:^|[/._-])(?:local|dev|development|demo|examples?|samples?|tests?|testing|e2e|ci|devcontainer)(?=[/._-])/i;
const SAYS_DEV = /\b(?:local(?:ly)?|dev(?:elopment)?|demo|tests?|testing)\b/i;
const headOf = (text) => { const lines = text.split('\n'); const end = lines.findIndex((l) => l.trim() && !l.trim().startsWith('#')); return lines.slice(0, end < 0 ? lines.length : end).join('\n'); };
const TEST_ENV = /(?:^|\/)\.env\.(?:tests?|testing|ci|e2e)(?:\.|$)/i;
const TO_FILL = /(?:^|[^a-z])(?:change[-_ ]?(?:me|this|it)|replace[-_ ]?(?:me|this|with)|your[-_ ][a-z])/i;
const passwordOf = (value) => databaseUrl(value)?.password ?? value;

const lower = (text) => text[0].toLowerCase() + text.slice(1);
const UNSEEN = 'whether this file is ever used on a server was not seen';
const WORDS = 'the value is made of plain words';

// Whether enough speaks against the value of a compose variable to leave it to a person: only for one made of words.
function weakInCompose(file, text, v, token) {
  if (!readable(passwordOf(v.value))) return false;
  const url = databaseUrl(v.value);
  return !!url && v.services.some((s) => s.name.toLowerCase() === url.host) || FOR_DEV.test(file) || SAYS_DEV.test(headOf(text))
    || v.svc.environment.some((e) => e.name === 'NODE_ENV' && /^dev/i.test(e.value ?? '')) || /local|(?:^|[^a-z])dev(?:elop\w*|pass\w*|secret|only)?(?:[^a-z]|$)/i.test(v.value)
    || /PASS/.test(token) && !v.svc.published;
}
function weakInEnv(file, value) {
  const url = databaseUrl(value);
  return TEST_ENV.test(file) || inTests(file) || !!url && isHere(url.host) && readable(url.password);
}

// What was seen and not seen of the value of a compose variable.
function doubtInCompose(file, text, v) {
  const url = databaseUrl(v.value);
  const of = url && v.services.find((s) => s.name.toLowerCase() === url.host);
  const svc = of || v.svc;
  const reach = svc.published ? `${of ? `${svc.name}, the service it opens,` : 'its service'} opens a port to other machines at ${file}:${svc.published}` : `${of ? `${svc.name}, the service it opens,` : 'its service'} opens no port to other machines in this file`;
  const words = readable(passwordOf(v.value));
  if (FOR_DEV.test(file) || SAYS_DEV.test(headOf(text))) return `by its path or its first lines the file is for development, tests or a demo, ${reach}, and ${UNSEEN}`;
  return words ? `${WORDS}; ${reach}, and ${UNSEEN}` : `what the value opens was not seen; ${reach}, and ${UNSEEN}`;
}
function doubtInEnv(file, value) {
  if (TEST_ENV.test(file) || inTests(file)) return 'it is in an environment file for tests, and whether anything outside them takes the same value was not seen';
  const url = databaseUrl(value);
  if (url && isHere(url.host) && readable(url.password)) return `it is the password, made of words, of a database on the same machine or container network, and ${UNSEEN}`;
  if (FOR_DEV.test(file)) return `the file is by its name for development, and ${UNSEEN}`;
  return readable(passwordOf(value)) ? `${WORDS}, and ${UNSEEN}` : `what the value opens was not seen, and ${UNSEEN}`;
}

// Why a text in the form of a key is not known to be one in use, by the file it stands in.
function doubtByFile(file) {
  if (/(?:^|\/)(?:\.gitleaks\.toml|\.gitleaksignore|\.secrets\.baseline|\.?trufflehog[^/]*|\.gitguardian\.ya?ml)$/i.test(file)) return 'it stands in the settings of a program that looks for secrets, where the texts that it should pass over are listed';
  if (TEST_ENV.test(file)) return 'it is in an environment file for tests, and whether anything outside them takes the same value was not seen';
  if (/(?:^|\/)supabase\/config\.toml$/.test(file)) return 'this file sets up the Supabase that runs on a developer\'s own machine, and whether its values are sent to a hosted project too was not seen';
  if (/(?:^|[/._-])(?:seeds?|demo)(?=[/._-])/i.test(file)) return 'by its name the file holds data to try the app with, and whether the value was ever issued was not seen';
  return null;
}

const EMPTIED = 'Leave the value empty there, say in the file how to make a key pair, and make a new pair wherever this one was copied to.';

// The lines with a key's own letters left out, which are random and at times spell a word like ssh. Every other line of it
// stays, and so does what stands beside the key.
function pastKey(lines, at) {
  const LETTERS = /^\s*[A-Za-z0-9+/]+={0,2}\s*$/;
  // On one line, with its breaks written out as \n.
  const inLine = (l) => l.replace(/(-----BEGIN [A-Z0-9 ]+-----)(.*?)(?=-----END )/g, (_, head, body) => head + body.split(/(\\r|\\n|\s)/).filter((p) => !LETTERS.test(p)).join(''));
  const own = lines.map((l, i) => (i === at ? inLine(l) : l));
  const deep = (l) => /^\s*/.exec(l)[0].length;
  // Where no end is found before another key or before the text stands less far in, it is not known how far this one goes.
  let end = at;
  if (!/-----END /.test(lines[at])) do end++; while (end < lines.length && !/-----(?:BEGIN|END) /.test(lines[end]) && (!lines[end].trim() || deep(lines[end]) >= deep(lines[at])));
  return /-----END /.test(lines[end] ?? '') ? own.map((l, i) => (i > at && i < end && LETTERS.test(l) ? '' : l)) : own;
}
// Whether the key at this line of a CI workflow is given to a job that runs
// tests and puts nothing in place: { why }, or null.
function inTestJob(file, lines, line) {
  if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) return null;
  const isHead = (l) => /^ {2}[\w-]+:\s*$/.test(l);
  let a = line - 1;
  while (a >= 0 && !isHead(lines[a])) a--;
  let b = line;
  while (b < lines.length && !/^ {0,2}[^\s#]/.test(lines[b])) b++;
  const job = pastKey(lines, line - 1).slice(Math.max(a, 0), b);
  const runs = job.findIndex((l) => /^\s*(?:-\s+)?run:.*\btests?\b/.test(l));
  // Putting a report on GitHub Pages runs nothing with the key.
  const ships = (l) => /deploy|publish|release|ssh|scp|rsync/i.test(l) && !/^\s*(?:- )?(?:name:.*GitHub Pages\s*$|uses:\s*[\w.-]+\/[\w.-]*pages[\w.-]*@)/i.test(l);
  if (a < 0 || runs < 0 || job.some(ships)) return null;
  return { why: `it is given to the job ${lines[a].trim().slice(0, -1)} of a CI workflow, which runs tests (${file}:${a + runs + 1}), and whether anything outside that job trusts it was not seen` };
}

const MADE_UP_PLACE = /(?:^|\/)(?:tests?|__tests__|spec|examples?|samples?|docs?|fixtures?|mocks?|seeds?|e2e|scripts?)\/|\.(?:test|spec)\.[a-z]+$|\.mdx?$/i;
const OFTEN = 'it stands in a test, an example, a script or a document, where such a text is often made up, and whether it was ever issued was not seen';

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const keptOut = excludedBy(root);
  const index = tracked(root);
  const resolve = resolver(root);
  if (index.reason && index.reason !== 'no .git at the scan root') notes.push(`git index: ${index.reason}; .gitignore rules decide what is committed`);
  const files = walk(root, (n) => TEXT.test(n) || NAMED.test(n) || isEnvFile(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)));
  // Compose files: each service's environment, by line, and the files they
  // name as env_file, which are environment files whatever their names.
  const composed = new Map();
  const envNamed = new Set();
  for (const file of composeFiles(root)) perFile(gaps, file, () => {
    const c = readCompose(root, file);
    if (c.error) { gaps.push(c.error); return; }
    notes.push(...c.notes);
    const vars = [];
    const seen = new Set();
    for (const svc of c.services) {
      for (const v of svc.environment) if (!seen.has(v.node)) { seen.add(v.node); vars.push({ ...v, svc, services: c.services }); }
      for (const e of svc.envFiles) if (within(root, join(root, e.path))) envNamed.add(e.path);
    }
    composed.set(file, vars);
  });
  for (const f of envNamed) if (!files.includes(f)) files.push(f);
  // Every place each secret value appears, ignored files included: rotating
  // a key means changing every copy, so a fix lists them all.
  const texts = new Map();
  const places = new Map();
  for (const file of files) perFile(gaps, file, () => {
    if (statSync(join(root, file)).size > MAX) { notes.push(`${file}: over 1 MB, not read`); return; }
    const text = decode(readFileSync(join(root, file)));
    texts.set(file, text);
    for (const k of findKeys(text)) {
      if (resolve(k.key, { file, text }).public) continue;
      const before = text.slice(0, k.index);
      const at = { file, line: before.split('\n').length, column: k.index - before.lastIndexOf('\n') };
      places.set(k.value, [...(places.get(k.value) ?? []), at]);
    }
  });
  let read = 0;
  for (const [file, text] of texts) perFile(gaps, file, () => {
    const isTracked = index.paths?.has(file) ?? false;
    const by = isTracked ? null : keptOut(file);
    if (by === '.gitignore') return;
    read++;
    // Kept out by this machine's exclude files only (by names which): a
    // fresh clone has no such rule.
    const local = by !== null;
    const stands = isTracked ? 'committed' : local ? 'this-machine' : index.paths ? 'uncommitted' : 'uncovered';
    const state = isTracked ? 'committed' : local ? `kept out of commits only by ${by} on this machine, not by .gitignore, so a fresh clone could commit it` : index.paths ? 'not committed yet, but no .gitignore rule keeps it out of the next git add' : 'not covered by any .gitignore rule, so it is committed with the rest';
    const localFix = `Add the file to .gitignore, so every clone keeps it out as ${by} does here.`;
    const lines = text.split('\n');
    const lineAt = (i) => { let n = 0; let at = 0; while (n < lines.length && at + lines[n].length + 1 <= i) { at += lines[n].length + 1; n++; } return { line: n + 1, column: i - at + 1 }; };
    const compose = composed.has(file);
    const env = isEnvFile(basename(file)) || envNamed.has(file);
    const vars = env ? parse(text) : compose ? composed.get(file).map((v) => ({ ...v, filled: /\$\{\w+:?-/.test(v.value ?? ''), value: written(v.value, { dialect: 'compose' }) })).filter((v) => v.value !== null) : [];
    // A compose file stays committed: its fix is Compose's own way in.
    const keepOut = (name) => (compose
      ? `write ${name ? `${name}: \${${name}}` : 'the value as ${NAME}'} in the compose file, which Compose fills in from the shell or from an .env file that .gitignore covers, or make it a secret (a top-level secrets: entry, named under the service's secrets:)`
      : !env ? 'read it from the environment the program runs in' : `read it from the environment, and add the file to .gitignore${index.paths?.has(file) ? ' and untrack it (git rm --cached)' : ''}`);
    const counts = {};
    const keyLines = new Set();
    const named = vars.flatMap((v) => {
      const key = findKeys(v.value).length ? null : classifyNamed(v.value, v.name);
      if (!key) return [];
      const at = lines[v.line - 1].indexOf(v.value);
      return [{ index: lines.slice(0, v.line - 1).reduce((n, l) => n + l.length + 1, 0) + Math.max(at, 0), length: v.value.length, value: v.value, key }];
    });
    for (const found of [...findKeys(text), ...named]) {
      const at = lineAt(found.index);
      const variable = vars.find((v) => v.line === at.line)?.name;
      const k = { ...found, key: resolve(found.key, { file, variable, text }) };
      if (k.key.public) continue;
      if (k.key.test && TESTY.test(file)) continue;
      keyLines.add(at.line);
      if (k.key.kind === 'connection string with a password' && /^<[^<>]+>$/.test(databaseUrl(k.value)?.password ?? '') && proved({ check: CHECK, file, line: at.line }, 'where the password goes, the address has a name in angle brackets to be filled in', { file, line: at.line })) continue;
      const byFile = local ? null : doubtByFile(file);
      const doubt = doubtOfKey(k.key, k.value, file) ?? (byFile ? { why: byFile } : k.key.issuer === 'private-key' ? inTestJob(file, lines, at.line) : null);
      // A file to copy from stays in the repository; what is wrong is that it
      // gives everyone who copies it the same key.
      const example = EXAMPLE.test(file);
      const sample = example && k.key.issuer === 'private-key';
      const often = !doubt && !sample && MADE_UP_PLACE.test(file);
      const tag = variable ?? `${k.key.issuer}-${k.key.kind}`;
      counts[tag] = (counts[tag] ?? 0) + 1;
      const locations = [{ file, line: at.line, column: at.column }];
      const copies = (places.get(k.value) ?? []).filter((p) => !(p.file === file && p.line === at.line));
      const what = `${keyPhrase(k.key)}${k.key.test ? ' (a test key)' : ''}`;
      const said = finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: local ? 'info' : !isTracked && index.paths || k.key.test || sample ? 'warning' : 'error',
        fingerprint: fingerprint(CHECK, file, tag, String(counts[tag])),
        message: local
          ? `${file}:${at.line} holds ${what}${variable ? ` in ${variable}` : ''}, and the file is ${state}. ${localFix}`
          : sample && !doubt
          ? `${file}:${at.line} holds ${what}${variable ? ` in ${variable}` : ''}, and the file is ${state}. By its name it is an example to copy, and whether anything runs with the key as it is was not seen. Where it does, anyone who can read the repository can sign with that key. ${EMPTIED}`
          : doubt || often
          ? `${file}:${at.line} holds a text in the form of ${what}${variable ? ` in ${variable}` : ''}, and the file is ${state}. If it was ever a real one, anyone who can read the repository ${misuse(k.key)}, and it stays in history after the file changes. Then ${lower(rotation(k.key))}, and keep the new one out of the repository: ${keepOut(variable)}.`
          : `${file}:${at.line} holds ${what}${variable ? ` in ${variable}` : ''}, and the file is ${state}. Anyone who can read the repository ${misuse(k.key)}${k.key.test ? ', in the test account alone: no real payment or customer is in its reach' : ''}, and it stays in history after the file changes. ${rotation(k.key)}, then keep the new one out of the repository: ${example ? 'leave the value empty in the example file' : keepOut(variable)}.`,
        floor: 'security',
        detection: [env ? 'config' : 'static'],
        rules: ['SEC-04'],
        where: { locations },
        extension: checked({
          strength: 'MUST',
          stands,
          cwe: ['CWE-798', 'CWE-540'],
          asvs: ['v5.0.0-13.3.1'],
          top10: ['A07:2025', 'A01:2025'],
          ...(variable ? { variable } : {}),
          basis: 'value',
          secret: { issuer: issuerOf(k.key), kind: k.key.kind, ...(k.key.test !== undefined ? { test: k.key.test } : {}), ...(k.key.prefix ? { prefix: k.key.prefix } : {}), ...(k.key.role ? { role: k.key.role } : {}), length: k.length },
          fix: { kind: 'guided', locations: [...locations, ...copies], note: local ? localFix : example ? (sample ? EMPTIED : `${rotation(k.key)}, and leave the value empty in the example file.`) : `Rotate the key first: it is in the repository${isTracked ? "'s history" : ''} already or will be. Then ${compose ? `${keepOut(variable)}.` : `move it to the environment the app runs in (a secret store, the host's settings, or an .env file that .gitignore covers)${env ? `, ${isTracked ? 'untrack the file with git rm --cached, ' : ''}and add the file to .gitignore. Commit only an example file with empty values` : ', and read it from there'}.`}${copies.length ? ` The same key is also in ${[...new Set(copies.map((c) => c.file))].join(', ')}.` : ''}` },
        }, file),
      }, { forbidden: hiding(k.value, file, variable) });
      findings.push(doubt?.safe ? aside(said, doubt.safe) : doubt?.why && !local ? byHand(said, doubt.why) : keepReason(said, often ? OFTEN : null));
    }
    if (!(env || compose) || EXAMPLE.test(file)) return;
    const names = {};
    for (const v of vars) {
      // What a variable's value holds as written decides it: nothing, a
      // placeholder, or a URL whose user, password and the rest are filled
      // in is not a secret written here. A file Compose names in env_file is
      // often read by a framework's dotenv too, and the two differ on $$ and
      // \$, so it is skipped only when both readings agree.
      const notWritten = (text) => text === null || EMPTY.test(text) || urlOnly(text);
      const dialects = compose ? [] : envNamed.has(file) ? ['compose', 'dotenv'] : ['dotenv'];
      if (keyLines.has(v.line)) continue;
      if (compose ? notWritten(v.value) : dialects.every((dialect) => notWritten(written(v.value, { dialect, quote: v.quote })))) {
        if (secretToken(v.name, 'x')) proved({ check: CHECK, file, line: v.line }, 'nothing is written there, or only what another variable fills in', { file, line: v.line });
        continue;
      }
      if (/(?:DIR|PATH|FILE|FOLDER)$/.test(v.name) && /^(?:\.{0,2}\/)[\w./-]*$/.test(v.value ?? '') && readable(v.value) && secretToken(v.name, 'x') && proved({ check: CHECK, file, line: v.line }, 'the value is the path of a file or a folder, and not what is in it', { file, line: v.line })) continue;
      const token = secretToken(v.name, v.value);
      if (!token && secretToken(v.name, 'x')) proved({ check: CHECK, file, line: v.line }, 'the value is a yes or a no, or one its issuer documents as no secret', { file, line: v.line });
      if (!token || holdsNoPassword(v.value) && proved({ check: CHECK, file, line: v.line }, 'the address has no password in it', { file, line: v.line })) continue;
      const why = local ? null : compose ? doubtInCompose(file, text, v) : doubtInEnv(file, v.value);
      const weak = compose ? weakInCompose(file, text, v, token) : weakInEnv(file, v.value);
      names[v.name] = (names[v.name] ?? 0) + 1;
      const locations = [{ file, line: v.line }];
      const said = finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: local ? 'info' : 'warning',
        fingerprint: fingerprint(CHECK, file, v.name, ...(names[v.name] > 1 ? [String(names[v.name])] : [])),
        message: `${file}:${v.line} sets ${v.name}, a name that says ${/^[A-Z_]+$/.test(token) ? token.replace(/_/g, ' ').toLowerCase() : token}, to ${v.filled ? 'a value that is used where nothing else is given' : 'a value'}, and the file is ${state}. ${databaseUrl(v.value)?.password ? 'The value is the address of a database, with a password in it.' : 'The value is in no form of a key that Kerckhoffs knows, so only the name says it is secret.'} ${local ? localFix : `If it opens anything that matters, rotate it and move it out of the repository: ${compose ? keepOut(v.name) : `read it from the environment, add the file to .gitignore${isTracked ? ' and untrack it (git rm --cached)' : ''}, and commit only an example file with empty values`}.`}`,
        floor: 'security',
        detection: ['config'],
        rules: ['SEC-04'],
        where: { locations },
        extension: checked({
          strength: 'MUST',
          stands,
          cwe: ['CWE-798', 'CWE-540'],
          asvs: ['v5.0.0-13.3.1'],
          top10: ['A07:2025', 'A01:2025'],
          variable: v.name,
          basis: 'name',
          fix: { kind: 'guided', locations, note: local ? localFix : compose ? `If the value is a real secret, rotate it; then ${keepOut(v.name)}.` : 'If the value is a real secret, rotate it; then keep it in the environment the app runs in, add the file to .gitignore, and commit only an example file with empty values.' },
        }, file),
      }, { forbidden: hiding(v.value, file, v.name) });
      findings.push(readable(v.value) && TO_FILL.test(v.value) || PLACEHOLDER.test(v.value) && !/^(?:password|secret|test|example)$/i.test(v.value) ? aside(said, FILLER) : saysFake(v.value) ? aside(said, MADE_UP) : why && weak ? byHand(said, why) : keepReason(said, why));
    }
  });
  // A token of a Hono or Fastify app held against a text in the code: whoever
  // reads the code signs in as anyone, and every check behind it is worth nothing.
  const signs = new Map();
  for (const at of apps(root).ev?.signs?.values() ?? []) {
    if (TESTY.test(at.file)) continue;
    signs.set(at.file, (signs.get(at.file) ?? 0) + 1);
    const locations = [{ file: at.file, line: at.line, column: at.column }];
    findings.push(finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'error',
      fingerprint: fingerprint(CHECK, at.file, 'signs', String(signs.get(at.file))),
      message: `${at.file}:${at.line} checks a token with a secret that is written in the code. The same secret signs one, so anyone who can read the repository can sign in as any user.`,
      floor: 'security',
      detection: ['static'],
      rules: ['SEC-04'],
      where: { locations },
      extension: checked({
        strength: 'MUST',
        cwe: ['CWE-798', 'CWE-321'],
        asvs: ['v5.0.0-13.3.1'],
        top10: ['A07:2025', 'A01:2025'],
        basis: 'value',
        fix: { kind: 'guided', locations, note: 'Make a new secret, read it from the environment, and stop at start-up when it is not set. Tokens signed with the old one stop working, which is what you want.' },
      }, at.file),
    }));
  }
  return { findings, run: { read, index: index.paths ? index.paths.size : null, notes }, incomplete: gaps };
}
