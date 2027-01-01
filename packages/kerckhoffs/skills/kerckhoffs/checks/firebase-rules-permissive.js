// firebase-rules-permissive (AUZ-07) and brief-missing (AUZ-10): Firebase
// rules judged against what the owner says each path is for.
//
// The owner declares, in kerckhoffs.brief.json beside firebase.json (or in a
// directory above it), who may reach each path, in a firestore, storage or
// database section keyed by path pattern: owner (by a path wildcard, or by a
// field of the document or child of the node), public-read, signed-in-read,
// signed-in, public or server (schema/brief.schema.json). For each declared
// path and each method, every rule that applies to it is evaluated as
// Firebase combines them (lib/firebase.js) for callers who should not get
// through (lib/firebase-eval.js):
//   owner           a signed-in user who is not the owner, and anyone with no
//                   sign-in, on the owner's document. With an owner field:
//                   reading, changing or deleting a document whose field
//                   names someone else; creating one that names someone
//                   else; and changing one's own so that it names someone
//                   else (handing it over);
//   public-read,
//   signed-in-read  any write;
//   server          anything at all, by anyone, on any stored document;
//   public,
//   signed-in       not judged: the owner has said who may.
// A method that lets such a caller through is reported once per set of
// rules responsible, at those rules. Rules that firebase-open-rules reports
// (open whatever the intent) are left to it. A rule Kerckhoffs cannot
// evaluate (it reads another document, or a token claim) on a declared path
// is a gap, and the report is partial.
//
// A match (or Realtime Database node) that grants anything and that the
// brief does not declare is a brief-missing warning. With no brief at all,
// every one is undeclared; the report stays complete.
//
// Fixes: a rule written for exactly the declared path is rewritten in place
// (auto), scoped to the caller as the brief declares, keeping the methods it
// does not get wrong; a rule that also covers other paths (a recursive
// wildcard, a Realtime Database grant higher up) is guided.

import {
  readProjects, openGrants, reportedOpen, declared, keySegments, samePattern, concrete, applicable,
  selfProbe, relText, anonymousSentence, anonymousState, METHODS, READS,
} from '../lib/firebase.js';
import { decide, OWNER, CALLER, ANY } from '../lib/firebase-eval.js';
import { briefFor, BRIEF, halfFor, isSplit, accessLabel, accessFor, declaredHalves, notFlag } from '../lib/brief.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { NOUN, verbs, and, locOf } from './firebase-open-rules.js';

export const CHECK = 'firebase-rules-permissive';
export const MISSING = 'brief-missing';
export const CHECKS = [CHECK, MISSING];

const DECLARED = {
  owner: 'only its owner may reach it',
  'public-read': 'anyone may read it and no client may write it',
  'signed-in-read': 'any signed-in user may read it and no client may write it',
  server: 'no client may reach it',
};
const isRead = (m) => READS.includes(m) || m === 'read';
// Read and write declared separately: what each half lets through.
const READ_SAID = { owner: 'only its owner may read it', public: 'anyone may read it', 'signed-in': 'any signed-in user may read it', server: 'no client may read it' };
const WRITE_SAID = { owner: 'only its owner may write it', public: 'anyone may write it', 'signed-in': 'any signed-in user may write it', server: 'no client may write it' };
// A publicWhen flag adds the documents anyone may read.
const flagValue = (v) => (typeof v === 'string' ? `'${v}'` : String(v));
const flagSaid = (e) => (e?.publicWhen ? `, except that anyone may read one whose ${e.publicWhen.field} is ${flagValue(e.publicWhen.equals)}` : '');
const declaredText = (entry) => (isSplit(entry)
  ? `${READ_SAID[entry.read.access]}${flagSaid(entry.read)} and ${WRITE_SAID[entry.write.access]}`
  : `${DECLARED[entry.access]}${flagSaid(entry)}`);
// The half a method is judged against (the entry itself unless reads and
// writes are declared separately).
const halfOf = (entry, method) => halfFor(entry, isRead(method));

// Who may own a path: { variable } or { field }, from the brief entry (its
// owner half, when reads and writes are declared separately).
function ownerOf(entry) {
  if (isSplit(entry)) entry = [entry.write, entry.read].find((h) => h.access === 'owner') ?? entry.write;
  if (entry.access !== 'owner') return {};
  const m = entry.owner.match(/^\{(.+)\}$/);
  if (m) return { variable: m[1] };
  if (entry.owner.startsWith('$')) return { variable: entry.owner };
  return { field: entry.owner };
}

// Why a brief entry cannot be judged, or null.
function invalid(rs, key, segs, entry) {
  const { variable, field } = ownerOf(entry);
  if (rs.service === 'firestore' && !segs.some((s) => s.kind === 'rec') && segs.length % 2) return `${key} is a collection, not a document path`;
  if (variable && !segs.some((s) => s.kind === 'var' && s.name === variable)) return `its owner ${entry.owner} is not a wildcard of ${key}`;
  if (field && rs.service === 'storage') return 'a Storage path\'s owner is a path wildcard, such as {userId}';
  if (rs.service === 'database' && segs.some((s) => s.kind === 'rec')) return 'Realtime Database paths have no recursive wildcards';
  const flagged = [entry, entry.read].some((e) => e?.publicWhen);
  if (flagged && rs.service !== 'firestore') return 'publicWhen is judged for Cloud Firestore documents only, not yet for Storage files or Realtime Database nodes';
  return null;
}

// The requests that must not get through, per method:
// [{ caller, existing, fixed, hand? }].
// publicWhen: a read must not reach a stored document that is not public,
// whatever else its field holds: the other value, null, and every other
// value the rules compare the field with; a write must reach no stored
// document, public or not (public is for reads). Each is a scenario of its
// own, so a rule open for any one of them is found.
function scenarios(rs, entry, method) {
  const half = halfOf(entry, method);
  const flag = half.publicWhen ?? half.readFlag;
  const base = baseScenarios(rs, entry, method);
  if (!flag) return base;
  const values = flagValues(rs, flag, !half.publicWhen);
  return base.flatMap((sc) => (sc.existing instanceof Map ? values.map((v) => ({ ...sc, existing: new Map([...sc.existing, [flag.field, v]]) })) : [sc]));
}

// The values a flag field is tried with: for a read, every value but the
// public one; for a write, the public one too.
function flagValues(rs, flag, write) {
  const quoted = [];
  const re = new RegExp(`resource\\.data\\.${flag.field}\\s*(?:==|!=)\\s*(?:'([^']*)'|"([^"]*)"|(-?[0-9.]+|true|false|null))|(?:'([^']*)'|"([^"]*)"|(-?[0-9.]+|true|false|null))\\s*(?:==|!=)\\s*resource\\.data\\.${flag.field}\\b`, 'g');
  for (const st of rs.statements) for (const m of (st.text ?? '').matchAll(re)) {
    const raw = m.slice(1).find((x) => x !== undefined);
    const bare = m[3] ?? m[6];
    quoted.push(bare === undefined ? raw : bare === 'true' ? true : bare === 'false' ? false : bare === 'null' ? null : Number(bare));
  }
  const others = [notFlag(flag.equals), null, ...quoted].filter((v) => v !== flag.equals);
  const unique = others.filter((v, i) => others.findIndex((w) => Object.is(w, v)) === i);
  return write ? [flag.equals, ...unique] : unique;
}

function baseScenarios(rs, entry, method) {
  entry = halfOf(entry, method);
  const { field } = ownerOf(entry);
  // Anyone first: a rule that lets in a caller with no sign-in is reported
  // as open to anyone, not only to signed-in users.
  const callers = ['anonymous', 'signed-in'];
  const fresh = method === 'create';
  const stored = (known) => (fresh ? null : new Map(known));
  if (entry.access === 'owner' && field) {
    const theirs = [[field, OWNER]];
    if (method === 'create') return callers.map((caller) => ({ caller, existing: null, fixed: new Map(theirs) }));
    const out = callers.map((caller) => ({ caller, existing: stored(theirs), fixed: new Map() }));
    if (method === 'update' || method === 'write') out.push({ caller: 'signed-in', existing: new Map([[field, CALLER]]), fixed: new Map(theirs), hand: true });
    return out;
  }
  if (entry.access === 'owner') return callers.map((caller) => ({ caller, existing: stored([]), fixed: new Map() }));
  // No client may reach it (or write it): any stored document that lets
  // some client through is too many, so its fields are the caller's choice.
  if (entry.access === 'server' || ((entry.access === 'public-read' || entry.access === 'signed-in-read') && !isRead(method))) return callers.map((caller) => ({ caller, existing: fresh ? null : ANY, fixed: new Map() }));
  return [];
}

export function run(root, { started = new Date() } = {}) {
  const now = started.getTime();
  const findings = [];
  const notes = [];
  const judged = [];
  const { projects, gaps } = readProjects(root, briefFor);
  for (const p of projects) {
    if (!p.brief && !p.briefBroken && p.rulesets.length) notes.push(`${p.dir}: no ${BRIEF} in ${p.dir} or above, so every Firebase path is undeclared and only rules open whatever the intent are reported (firebase-open-rules)`);
    for (const rs of p.rulesets) perFile(gaps, rs.file, () => {
      const { open } = openGrants(rs, p.brief, now);
      const isOpen = reportedOpen(open);
      let count = 0;
      for (const [key, entry] of Object.entries(p.brief?.[rs.service] ?? {})) {
        const segs = keySegments(key);
        const why = invalid(rs, key, segs, entry);
        if (why) { notes.push(`${p.briefFile}: ${rs.service} path ${key} is not judged: ${why}`); continue; }
        if (!METHODS[rs.service].some((m) => scenarios(rs, entry, m).length)) continue;
        count++;
        findings.push(...judge(p, rs, key, segs, entry, isOpen, now, gaps));
      }
      if (!p.briefBroken) findings.push(...missing(p, rs, isOpen, now));
      judged.push({ firebase: p.dir, brief: p.briefFile, rules: rs.file, service: rs.service, paths: count });
    });
  }
  return { findings, run: { judged, notes }, incomplete: gaps };
}

// The findings for one declared path.
function judge(p, rs, key, segs, entry, isOpen, now, gaps) {
  const { variable } = ownerOf(entry);
  const path = concrete(rs, segs, new Map(variable ? [[variable, OWNER]] : []));
  const hits = [];
  for (const method of METHODS[rs.service]) {
    // The first scenario that gets through is the finding; one that cannot
    // be decided is a gap only when no other scenario gets through, and the
    // gap names a signed-in caller's scenario when one of those is undecided.
    let undecided = null;
    let hit = false;
    for (const sc of scenarios(rs, entry, method)) {
      const results = applicable(rs, path, method).map(({ st, vars }) => ({
        st,
        r: decide(st.cond, { service: rs.service, path, vars, method, caller: sc.caller, now, existing: sc.existing, fixed: sc.fixed }, st.fns),
      }));
      const through = results.filter((x) => x.r.verdict === 'allow').map((x) => x.st);
      if (through.length) {
        const culprits = through.filter((st) => !isOpen(st, method));
        if (culprits.length) { hits.push({ method, sc, culprits }); hit = true; break; }
        continue;
      }
      const unknown = results.find((x) => x.r.verdict === 'unknown');
      if (unknown && (!undecided || sc.caller !== 'anonymous')) undecided = { sc, unknown };
    }
    if (!hit && undecided) {
      const { sc, unknown } = undecided;
      gaps.push(`${rs.file}: ${key} (${accessLabel(entry)}): ${method} by ${sc.caller === 'anonymous' ? 'a caller with no sign-in' : 'a signed-in user who is not the owner'} could not be judged against the brief: ${unknown.st.text} at line ${unknown.st.line}: ${unknown.r.why}`);
    }
  }
  // One finding per set of rules responsible.
  const groups = new Map();
  for (const h of hits) {
    const k = h.culprits.map((st) => st.id).sort((a, b) => a - b).join(',');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(h);
  }
  // Every method each rule lets a wrong caller through, for the rewrite.
  const breaches = new Map();
  for (const h of hits) for (const st of h.culprits) { if (!breaches.has(st)) breaches.set(st, new Set()); breaches.get(st).add(h.method); }
  return [...groups.values()].map((g) => permissive(p, rs, key, segs, entry, g, breaches));
}

function permissive(p, rs, key, segs, entry, group, breaches) {
  const methods = group.map((h) => h.method);
  const culprits = group[0].culprits;
  const noun = NOUN[rs.service];
  const anon = group.every((h) => h.sc.caller === 'anonymous');
  const by = `${culprits.map((st) => `\`${st.text}\` (line ${st.line})`).join('; ')} ${culprits.length === 1 ? 'lets' : 'let'} them through`;
  const theirs = noun === 'data' ? 'other users\' data' : `${noun} that are not theirs`;
  const what = group.every((h) => h.sc.hand)
    ? `the owner can change ${noun === 'data' ? 'their data' : `a ${noun.slice(0, -1)}`} so that it belongs to someone else: ${by}`
    : `${anon ? 'anyone, with no sign-in,' : 'any signed-in user'} can ${verbs(methods)} ${methods.every((m) => halfOf(entry, m).access === 'owner') ? theirs : `${noun} here`}: ${by}`;
  const fix = fixOf(rs, segs, entry, culprits, breaches);
  const how = fix.kind === 'auto'
    ? `replace ${culprits.length === 1 ? 'it' : 'them'} with ${fix.edits.map((e) => `\`${e.replace}\``).join(' and ')}`
    : fixSentence(rs, entry, culprits, segs, methods);
  return finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, rs.file, key, methods.join(',')),
    message: `${rs.file}: ${key} (${accessLabel(entry)}): ${what}. The brief says ${declaredText(entry)}. To fix it, ${how}.`,
    floor: 'security',
    detection: ['static'],
    rules: ['AUZ-07'],
    where: { locations: culprits.map((st) => locOf(rs, st)), resources: [{ kind: 'firebase-rules', name: `${rs.service}:${key}` }] },
    extension: checked({
      strength: 'MUST',
      cwe: ['CWE-639', 'CWE-863'],
      top10: ['A01:2025'],
      asvs: ['v5.0.0-8.2.2'],
      firebase: p.dir,
      service: rs.service,
      rulesFile: rs.file,
      path: key,
      access: accessFor(entry, methods.some((m) => !isRead(m))),
      ...declaredHalves(entry),
      methods,
      callers: [...new Set(group.map((h) => (h.sc.caller === 'anonymous' ? 'anyone' : 'signed-in')))],
      anonymousAuth: anonymousState(p.brief),
      fix,
    }, `${rs.file}:${key}`),
  });
}

// ---- Fixes ----

// The rules' own name for the brief's owner wildcard (wildcard names may
// differ between the two), and whether st's own path binds it. A rule
// higher up than the wildcard (a Realtime Database grant on a parent node,
// or a recursive wildcard that swallows the segment) does not: the name is
// then taken from a rule that does, else the brief's.
function ownerBinding(rs, st, segs, entry) {
  const { variable } = ownerOf(entry);
  const i = segs.findIndex((s) => s.kind === 'var' && s.name === variable);
  if (i < 0) return { name: variable, here: true };
  const binds = (rel) => rel?.length > i && rel[i].kind === 'var' && samePattern(rel.slice(0, i + 1), segs.slice(0, i + 1));
  if (binds(st.rel)) return { name: st.rel[i].name, here: true };
  return { name: rs.statements.find((x) => binds(x.rel))?.rel[i].name ?? variable, here: false };
}
const ruleVariable = (rs, st, segs, entry) => ownerBinding(rs, st, segs, entry).name;

// The condition the brief asks for, for one method, or null when it asks
// for nothing (the method is not judged).
function scopedCond(rs, entry, method, name) {
  entry = halfOf(entry, method);
  // A read with publicWhen lets the public documents through first.
  if (entry.publicWhen && entry.access === 'owner') {
    const rest = scopedCond(rs, { ...entry, publicWhen: undefined }, method, name);
    const { field: f, equals: v } = entry.publicWhen;
    return rest && `resource.data.${f} == ${flagValue(v)} || (${rest})`;
  }
  const { field } = ownerOf(entry);
  const db = rs.service === 'database';
  if (entry.access === 'server' || ((entry.access === 'public-read' || entry.access === 'signed-in-read') && !isRead(method))) return 'false';
  if (entry.access !== 'owner') return null;
  if (!field) return db ? `auth != null && auth.uid === ${name}` : `request.auth != null && request.auth.uid == ${name}`;
  if (method === 'create') return `request.auth != null && request.resource.data.${field} == request.auth.uid`;
  if (method === 'update') return `request.auth != null && resource.data.${field} == request.auth.uid && request.resource.data.${field} == request.auth.uid`;
  return `request.auth != null && resource.data.${field} == request.auth.uid`;
}

function fixSentence(rs, entry, culprits, segs, methods) {
  const { field } = ownerOf(entry);
  // The method the owner's condition is written for: one judged against an
  // owner half, when there is one.
  const owned = methods.find((m) => halfOf(entry, m).access === 'owner');
  if (!owned) return rs.service === 'database' ? 'set it to false; the server writes with the Admin SDK, which rules do not apply to' : 'make it if false; the server writes with the Admin SDK, which rules do not apply to';
  if (field) return rs.service === 'database'
    ? `compare data.child('${field}').val() and newData.child('${field}').val() with auth.uid`
    : `compare resource.data.${field} with request.auth.uid, and for create and update request.resource.data.${field} too`;
  const { name, here } = ownerBinding(rs, culprits[0], segs, entry);
  const cond = scopedCond(rs, entry, owned, name);
  if (here) return `scope it to the owner: ${cond}`;
  const at = relText(rs, segs.slice(0, segs.findIndex((s) => s.kind === 'var' && s.name === ownerOf(entry).variable) + 1)).replace(/^\//, '');
  return rs.service === 'database'
    ? `move it down to ${at}, where the owner's id is in the path, as ${JSON.stringify(cond)}, and set it to false where it is`
    : `write a rule for ${at} scoped to the owner, ${cond}, and narrow or remove this one`;
}

// Methods in the order the rules list them, shortened to read and write
// where all of them share a condition.
function methodNames(methods) {
  const out = [...methods];
  const swap = (group, name) => { if (group.every((m) => out.includes(m))) { const at = out.indexOf(group[0]); for (const m of group) out.splice(out.indexOf(m), 1); out.splice(at, 0, name); } };
  swap(['get', 'list'], 'read');
  swap(['create', 'update', 'delete'], 'write');
  return out;
}

// One rule rewritten: each method it gets wrong takes the brief's condition,
// the others keep theirs.
function rewrite(rs, st, entry, segs, wrong) {
  const name = ruleVariable(rs, st, segs, entry);
  if (rs.service === 'database') {
    const cond = scopedCond(rs, entry, st.methods[0], name);
    return { file: rs.file, line: st.valueLine, column: st.valueColumn, length: st.end - st.start, replace: cond === 'false' ? 'false' : JSON.stringify(cond) };
  }
  const order = METHODS[rs.service].filter((m) => st.methods.includes(m));
  const byCond = new Map();
  for (const m of order) {
    const c = wrong.has(m) ? scopedCond(rs, entry, m, name) : st.condText;
    const k = c ?? '';
    if (!byCond.has(k)) byCond.set(k, []);
    byCond.get(k).push(m);
  }
  const text = [...byCond].map(([c, ms]) => `allow ${methodNames(ms).join(', ')}${c ? `: if ${c}` : ''};`).join(' ');
  return { file: rs.file, line: st.line, column: st.column, length: st.end - st.start, replace: text };
}

function fixOf(rs, segs, entry, culprits, breaches) {
  const { field } = ownerOf(entry);
  const exact = culprits.every((st) => st.rel && samePattern(st.rel, segs));
  const auto = exact && !(rs.service === 'database' && field);
  if (auto) {
    return {
      kind: 'auto',
      edits: culprits.map((st) => rewrite(rs, st, entry, segs, breaches.get(st))),
      note: `Rewrites ${culprits.length === 1 ? 'the rule' : 'the rules'} for ${segs.length ? 'this path' : 'the root'} as the brief declares it, keeping the methods ${culprits.length === 1 ? 'it gets' : 'they get'} right. Check that the app's own requests still pass: a list query must filter by the owner for an owner-scoped list rule to allow it.`,
    };
  }
  return {
    kind: 'guided',
    locations: culprits.map((st) => ({ ...locOf(rs, st), column: st.column })),
    note: rs.service === 'database'
      ? 'A grant higher up reaches every path below it and cannot be taken back there: move it down to the paths that need it, scoped as the brief declares, and set it to false where it is.'
      : 'The rule also covers other paths (a wildcard or a recursive wildcard): write a rule for this path scoped as the brief declares, and narrow or remove the wide one.',
  };
}

// ---- Undeclared paths ----

function missing(p, rs, isOpen, now) {
  const out = [];
  const entryOf = declared(rs, p.brief);
  for (const b of rs.blocks) {
    if (!b.rel?.length || entryOf(b.rel)) continue;
    const live = b.statements.filter((st) => !(st.cond?.t === 'lit' && st.cond.v === false));
    if (!live.length || live.every((st) => st.methods.every((m) => isOpen(st, m)))) continue;
    const methods = METHODS[rs.service].filter((m) => live.some((st) => st.methods.includes(m)));
    const anyone = methods.filter((m) => live.some((st) => st.methods.includes(m) && decide(st.cond, selfProbe(rs, st, m, 'signed-in', now), st.fns).verdict === 'allow'));
    const path = relText(rs, b.rel);
    const key = path.slice(1);
    const where = p.briefFile ?? `a ${BRIEF} (beside ${p.config ?? 'the rules'})`;
    const today = anyone.length ? ` Any signed-in user can ${verbs(anyone)} ${NOUN[rs.service]} here today. ${anonymousSentence(p.brief, p.briefFile ?? BRIEF)}` : '';
    out.push(finding({
      specialist: 'kerckhoffs',
      check: MISSING,
      severity: 'warning',
      fingerprint: fingerprint(MISSING, rs.file, path),
      message: `${rs.file}:${b.line}: ${rs.service === 'database' ? 'the rules at' : 'match'} ${path} ${rs.service === 'database' ? 'grant' : 'grants'} ${and(methods)} to clients, and ${p.briefFile ? `${p.briefFile} does not say who may reach it` : `there is no ${BRIEF} that says who may reach it`}, so whether its rules let in the right people was not judged.${today} Add "${key}" to ${where} under "${rs.service}" as owner, public-read, signed-in-read, signed-in, public or server.`,
      floor: 'security',
      detection: ['static'],
      rules: ['AUZ-10'],
      where: { locations: [{ file: rs.file, line: b.line }], resources: [{ kind: 'firebase-rules', name: `${rs.service}:${key}` }] },
      extension: checked({
        strength: 'MUST',
        cwe: [],
        top10: ['A06:2025'],
        asvs: ['v5.0.0-8.1.1'],
        firebase: p.dir,
        service: rs.service,
        rulesFile: rs.file,
        path: key,
        access: 'undeclared',
        methods,
        ...(anyone.length ? { callers: ['signed-in'] } : {}),
        anonymousAuth: anonymousState(p.brief),
      }, `${rs.file}:${path}`),
    }));
  }
  return out;
}
