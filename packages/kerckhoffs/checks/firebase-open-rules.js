// firebase-open-rules (AUZ-07): Firebase Security Rules that are open
// whatever the intent.
//
// For each Firebase project (lib/firebase.js: the rules its firebase.json
// deploys, or conventionally named rules files with no firebase.json above
// them), every allow statement in the Cloud Firestore and Cloud Storage
// rules, and every .read and .write in the Realtime Database rules, is
// evaluated on its own (lib/firebase-eval.js) for a caller with no sign-in.
// It is reported when:
//   - it lets that caller through for some method: if true, an allow with no
//     condition, a test-mode rule (request.time < timestamp.date(...), or
//     now < ... in the Realtime Database) whose date has not passed, a
//     Realtime Database rule of true;
//   - the brief says anonymous sign-in is on, and it lets anyone signed in
//     anonymously through (request.auth != null);
//   - it covers the whole database ({document=**} at the root, the
//     Realtime Database's root) and lets any signed-in user through.
// unless the brief declares that path public (any method), public-read
// (reads), or signed-in or signed-in-read (for the last two kinds). A brief
// explains a grant with no condition (if true, no condition, true) and
// never erases it: such a write (create, update or delete) is an error
// whatever the brief declares, and such a read on a path the brief
// declares public or public-read is info; both quote the brief's access
// and reason.
// A grant that only reads, under a comment that says everyone may, is left to
// be checked by hand, with the comment quoted.
// A Realtime Database grant also overrides every narrower rule below it,
// and the finding names them. A test-mode rule whose date has passed denies
// every client: it is a note, not a finding. So is an allow written directly
// in match /databases/{database}/documents or /b/{bucket}/o: no request names
// the root itself, so it grants nothing.
//
// A Cloud Firestore or Cloud Storage recursive catch-all (match
// /{document=**} or /{allPaths=**} at the root) is reported whatever the
// brief declares, never dropped: a warning when it grants a write (create,
// update or delete) that lets anyone or any signed-in user through for
// certain, or depends on something undecidable that is not a role check;
// info when it grants only reads, or when its writes are restricted to a
// role (a token claim compared with a fixed value, or another document); with the brief's access
// and reason for the path attached. Rules combine by OR, so it overrides
// every narrower rule beneath it and covers collections (or folders) added
// later, which no brief can declare. Methods already reported above as
// open are not reported again (lib/firebase.js, catchAllGrants).
//
// The fix is guided: rules take judgement about what each caller needs,
// and a rule that denies everything breaks the app. It lists the grant, the
// narrower rules it overrides, and every place in the project that names
// the collections it covers, so the new rules can be written against what
// the app reads and writes.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { readProjects, openGrants, catchAllGrants, relText, anonymousSentence, anonymousState, keySegments, unconditional, READS } from '../lib/firebase.js';
import { briefFor, halfFor, isSplit, accessFor, declaredHalves } from '../lib/brief.js';
import { perFile, decode } from '../lib/isolate.js';
import { byHand } from '../lib/by-hand.js';
import { references, projectOf, uniqueLines } from '../lib/refs.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'firebase-open-rules';

export const SERVICE = { firestore: 'Cloud Firestore', storage: 'Cloud Storage', database: 'the Realtime Database' };
export const NOUN = { firestore: 'documents', storage: 'files', database: 'data' };
const VERB = { get: 'read', list: 'list', create: 'create', update: 'change', delete: 'delete', read: 'read', write: 'write' };
export const WHO = { anyone: 'anyone, with no sign-in,', 'anonymous-sign-in': 'anyone who signs in anonymously', 'signed-in': 'any signed-in user' };

// a, b and c
export const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
export const verbs = (methods) => and([...new Set(methods.map((m) => VERB[m]))]);
export const locOf = (rs, st) => ({ file: rs.file, line: st.line });

// The collections (or top-level paths) a grant covers: the first literal
// segment of its path, or for a grant over everything, of every path the
// rules and the brief name.
export function collections(rs, st, brief) {
  const first = (segs) => (segs?.[0]?.kind === 'lit' ? [segs[0].value] : []);
  if (st.rel?.length && st.rel[0].kind === 'lit') return first(st.rel);
  return [...new Set([...rs.statements.flatMap((x) => first(x.rel)), ...Object.keys(brief?.[rs.service] ?? {}).flatMap((k) => first(keySegments(k)))])].sort();
}

export function run(root, { started = new Date() } = {}) {
  const now = started.getTime();
  const findings = [];
  const notes = [];
  const { projects, notes: found, gaps } = readProjects(root, briefFor);
  notes.push(...found);
  for (const p of projects) {
    for (const rs of p.rulesets) perFile(gaps, rs.file, () => {
      const { open, notes: expired } = openGrants(rs, p.brief, now);
      notes.push(...expired);
      for (const o of open) { const f = openFinding(root, p, rs, o); const why = meant(root, rs, o); findings.push(why ? byHand(f, why) : f); }
      for (const g of catchAllGrants(rs, p.brief, now, open)) findings.push(catchAllFinding(root, p, rs, g));
    });
  }
  const read = projects.map((p) => ({ firebase: p.dir, config: p.config, brief: p.briefFile, rules: p.rulesets.map((rs) => ({ service: rs.service, file: rs.file, statements: rs.statements.length })) }));
  return { findings, run: { read, notes }, incomplete: gaps };
}

// What a comment right above a grant that only reads says of who may read, as
// the end of a sentence, or null. It proves nothing, so it is quoted and left
// to a person.
const EVERYONE = /\b(?:anyone|anybody|everyone|everybody|public(?:ly)?)\b/i;
const UNSURE = /\b(?:todo|fixme|xxx|hack|temporar(?:y|ily)|for now|test(?:ing)?|dev(?:elopment)?|before|until|should(?:n't)?|must|not|never|no longer)\b/i;
function meant(root, rs, { st, methods, who, catchAll, testMode, explained }) {
  if (explained || catchAll || testMode || who !== 'anyone' || !methods.every((m) => READS.includes(m) || m === 'read')) return null;
  const lines = decode(readFileSync(join(root, rs.file))).split('\n');
  const said = [];
  let n = st.line - 1;
  for (; n > 0 && /^\s*\/\//.test(lines[n - 1]); n--) said.unshift(lines[n - 1].replace(/^\s*\/+\s*/, '').trim());
  const text = said.join(' ');
  const quoted = said.findIndex((l) => EVERYONE.test(l) && /\b(?:read|see|view|visible|readable|public)/i.test(l));
  if (quoted < 0 || UNSURE.test(text)) return null;
  return `the comment at ${rs.file}:${n + 1 + quoted} says "${said[quoted].slice(0, 120)}", so it looks meant, and whether every field of these ${NOUN[rs.service]} may be public was not seen`;
}

// The brief's word for a path, its reason quoted, as a sentence; no second
// full stop after a reason that ends in one. Reads and writes declared
// separately are each given, with their reasons in brackets.
export function declaration(entry, briefFile) {
  if (!entry) return `The brief${briefFile ? '' : ', which this project does not have,'} does not declare it.`;
  if (isSplit(entry)) {
    const half = (e) => `${e.access}${e.reason ? ` ("${e.reason}")` : ''}`;
    return `The brief declares its reads ${half(entry.read)} and its writes ${half(entry.write)}${entry.note ? ` (${entry.note})` : ''}.`;
  }
  const said = `${entry.reason ? `: "${entry.reason}"` : ''}${entry.note ? ` (${entry.note})` : ''}`;
  return `The brief declares it ${entry.access}${said}${!entry.note && /[.!?]$/.test(entry.reason ?? '') ? '' : '.'}`;
}

function openFinding(root, p, rs, o) {
  const { st, methods, who, catchAll, testMode, overrides, explained, entry } = o;
  const path = st.rel ? relText(rs, st.rel) : relText(rs, st.pattern);
  const where = catchAll ? `every ${rs.service === 'database' ? 'path' : 'document'} in ${SERVICE[rs.service]}` : `${NOUN[rs.service]} at ${path}`;
  const parts = [`${rs.file}:${st.line}: \`${st.text}\` lets ${WHO[who]} ${verbs(methods)} ${where}.`];
  // A brief explains an unconditional grant and never erases it (AUZ-07):
  // its word for the path is quoted. A write the brief declares public is
  // still open: nothing checks who writes or what.
  const publicWrite = !explained && halfFor(entry, false)?.access === 'public' && unconditional(st);
  if ((entry?.reason || entry?.read?.reason || entry?.write?.reason) && unconditional(st)) parts.push(declaration(entry, p.briefFile));
  if (explained) parts.push(`Reported as information, not a defect: the brief says anyone may read it. Every ${rs.service === 'storage' ? 'file' : rs.service === 'database' ? 'child' : 'document'} added here later is readable by anyone too.`);
  if (publicWrite) parts.push('A brief explains a grant but does not excuse a write with no condition: nothing checks who writes or what they write.');
  if (testMode) parts.push(`It is Firebase's test-mode rule, open until ${testMode}; after that it denies every client and the app stops working.`);
  if (who === 'signed-in') parts.push(`A rule over the whole database that admits any signed-in user admits everyone who can create an account. ${anonymousSentence(p.brief, p.briefFile)}`);
  if (who === 'anonymous-sign-in') parts.push(anonymousSentence(p.brief, p.briefFile));
  if (overrides.length) parts.push(`It overrides ${overrides.length === 1 ? 'the narrower rule' : `${overrides.length} narrower rules`} below it (${overrides.map((x) => `line ${x.line}`).join(', ')}): in the Realtime Database a grant reaches everything below it and cannot be taken back deeper down.`);
  const fixNote = explained
    ? (rs.service === 'database'
      ? 'Nothing to change while all of it is meant to be public. To keep a child private later, move the grant down to the children that are public.'
      : `Nothing to change while all of it is meant to be public. To keep some ${NOUN[rs.service]} private later, check a field in the rule (as ${rs.service === 'storage' ? "resource.metadata.visibility == 'public'" : 'resource.data.published == true'}) or keep them in another ${rs.service === 'storage' ? 'folder' : 'collection'}.`)
    : publicWrite
      ? `Check who writes and what: require a sign-in (${rs.service === 'database' ? 'auth != null' : 'request.auth != null'}), or validate what is written (its fields, their types and sizes), so a public ${rs.service === 'storage' ? 'folder' : 'path'} cannot be overwritten, emptied or filled at the project's expense.`
      : testMode
    ? 'Replace it with rules for each collection that grant each caller only what the app needs, and do not extend the date.'
    : rs.service === 'database' && overrides.length
      ? 'Move the grant down to the paths that need it, scoped to the signed-in owner (auth.uid), and set it to false here.'
      : 'Scope it to the signed-in owner (request.auth.uid), or, if the data is meant to be public, declare the path in the brief.';
  parts.push(fixNote);
  const symbols = collections(rs, st, p.brief);
  const proj = projectOf(root, rs.file) ?? posix.dirname(rs.file);
  const locations = uniqueLines([
    { ...locOf(rs, st), column: st.column },
    ...overrides.map((x) => ({ ...locOf(rs, x), column: x.column })),
    ...references(root, proj === '.' ? '' : proj, symbols),
  ]);
  return finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: explained ? 'info' : 'error',
    fingerprint: fingerprint(CHECK, rs.file, path, methods.join(',')),
    message: parts.join(' '),
    floor: 'security',
    detection: ['static'],
    rules: ['AUZ-07'],
    where: { locations: [locOf(rs, st), ...overrides.map((x) => locOf(rs, x))], resources: [{ kind: 'firebase-rules', name: `${rs.service}:${path}` }] },
    extension: checked({
      strength: 'MUST',
      cwe: ['CWE-862'],
      top10: ['A01:2025'],
      asvs: ['v5.0.0-8.2.2'],
      firebase: p.dir,
      service: rs.service,
      rulesFile: rs.file,
      path,
      access: accessFor(entry, methods.some((m) => !READS.includes(m) && m !== 'read')),
      ...declaredHalves(entry),
      methods,
      callers: [who],
      ...(testMode ? { testMode: { until: testMode } } : {}),
      anonymousAuth: anonymousState(p.brief),
      fix: {
        kind: 'guided',
        locations,
        ...(symbols.length ? { symbols } : {}),
        note: `${fixNote} The locations are the grant${overrides.length ? ', the rules it overrides' : ''} and every place in the project that names ${symbols.length ? and(symbols) : 'what it covers'}, so the new rules can be written against what the app reads and writes.`,
      },
    }, `${rs.file}:${st.line}`),
  });
}

// What a recursive catch-all is over, per service: Firestore's collections
// of documents, Storage's folders of files.
const CATCH_ALL = {
  firestore: { item: 'document', group: 'collection', rules: 'Firestore rules' },
  storage: { item: 'file', group: 'folder', rules: 'Storage rules' },
};
export const catchAllWhy = (service) => `${CATCH_ALL[service].rules} combine by OR, so a recursive catch-all overrides every narrower rule beneath it and also covers ${CATCH_ALL[service].group}s added later.`;

function catchAllFinding(root, p, rs, g) {
  const { st, methods, callers, write, certain, why, role, entry } = g;
  const { item, group } = CATCH_ALL[rs.service];
  const path = relText(rs, st.rel);
  const declaredAs = declaration(entry, p.briefFile);
  const fixNote = write
    ? `Replace it with a rule for each ${group} the app uses, each granting only what that ${group} needs and to whom, so a ${group} added later stays closed until it gets its own rule.`
    : `Grant reads ${group} by ${group} instead, so a ${group} added later is not readable until it is meant to be.`;
  // A warning when a write lets anyone or any signed-in user through for
  // certain, or depends on something undecidable that is not a role check;
  // a write restricted to a role (a token claim compared with a fixed
  // value, or another document) is info, as reads are.
  const warn = write && (certain || !role);
  const restricted = write && !certain
    ? role
      ? `Its writes are restricted by a condition Kerckhoffs cannot decide from the rules alone${why ? ` (${why})` : ''}, a role check, so this is information, not a warning: make sure only the people meant to write every ${group}, including any added later, pass it.`
      : `Its writes depend on a condition Kerckhoffs cannot decide from the rules alone${why ? ` (${why})` : ''} that is not a role check (a sign-in token claim compared with a fixed value, or another document), so it stays a warning: a claim such as an email address can be one the caller chose.`
    : null;
  const message = [`${rs.file}:${st.line}: \`${st.text}\` is a recursive catch-all over every ${item} in ${SERVICE[rs.service]} and grants ${verbs(methods)}.`, catchAllWhy(rs.service), restricted, declaredAs, fixNote].filter(Boolean).join(' ');
  const symbols = collections(rs, st, p.brief);
  const proj = projectOf(root, rs.file) ?? posix.dirname(rs.file);
  const locations = uniqueLines([{ ...locOf(rs, st), column: st.column }, ...references(root, proj === '.' ? '' : proj, symbols)]);
  return finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: warn ? 'warning' : 'info',
    fingerprint: fingerprint(CHECK, rs.file, path, 'catch-all', methods.join(',')),
    message,
    floor: 'security',
    detection: ['static'],
    rules: ['AUZ-07'],
    where: { locations: [locOf(rs, st)], resources: [{ kind: 'firebase-rules', name: `${rs.service}:${path}` }] },
    extension: checked({
      strength: 'MUST',
      cwe: ['CWE-862'],
      top10: ['A01:2025'],
      asvs: ['v5.0.0-8.2.2'],
      firebase: p.dir,
      service: rs.service,
      rulesFile: rs.file,
      path,
      access: accessFor(entry, write),
      ...declaredHalves(entry),
      methods,
      callers,
      anonymousAuth: anonymousState(p.brief),
      fix: {
        kind: 'guided',
        locations,
        ...(symbols.length ? { symbols } : {}),
        note: `${fixNote} The locations are the catch-all and every place in the project that names ${symbols.length ? and(symbols) : 'what it covers'}, so the new rules can be written against what the app reads and writes.`,
      },
    }, `${rs.file}:${st.line}`),
  });
}
