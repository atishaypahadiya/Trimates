// public-key-open-table (SEC-03 with AUZ-05 or AUZ-06): a publishable key in
// client-served output, and a table that key opens.
//
// A publishable key in the bundle is expected (SEC-03), and is not reported
// on its own. A table without row-level security, or with a policy that lets
// a caller past what the brief declares, is reported by rls-disabled and
// rls-permissive. Together they are a breach that needs no credentials:
// anyone who opens the site has the key, and the key reaches the table. This
// check reports that combination once per table, as its own finding.
//
// Keys: Supabase publishable keys (sb_publishable_) and legacy anon JWTs
// (role anon), found by lib/keys.js in the files lib/bundle.js lists as
// client-served. Each key is joined to the nearest Supabase project: the
// one whose directory is beside the key's app, or in the closest directory
// above it. The roles the key gives: anon, and authenticated when sign-ups
// are on (anyone with the key can create an account) [S59].
//
// A table is open to the key when one of those roles can reach it and:
//   - row-level security is off (as rls-disabled decides); or
//   - a command gets past the brief (as rls-permissive decides, with the
//     same rules for undeclared tables).
// The first location is the key in the bundle; the next ones say why the
// table is open. Values are never written.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findKeys } from '../lib/keys.js';
import { served, lineColumn } from '../lib/bundle.js';
import { projects, nearest } from '../lib/supabase.js';
import { read, reachable, qualified, perhapsOn } from '../lib/migrations.js';
import { COMMANDS } from '../lib/policy.js';
import { briefFor, halfFor, accessLabel, accessFor, declaredHalves } from '../lib/brief.js';
import { perFile, unread } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { verdict } from './rls-permissive.js';
import { enableFix, policyFix } from '../lib/fix.js';
import { byHand } from '../lib/by-hand.js';

export const CHECK = 'public-key-open-table';
const ACTION = { select: 'read', insert: 'insert', update: 'update', delete: 'delete' };

const isPublishable = (k) => k.issuer === 'supabase' && k.public;

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const out = served(root);
  gaps.push(...out.gaps);
  const list = projects(root);

  // The first publishable key per Supabase project, in path order.
  const keys = new Map();
  const forbidden = [];
  const files = [...new Set(out.files.map((f) => f.file))].sort();
  for (const file of files) perFile(gaps, file, () => {
    let text;
    try { text = readFileSync(join(root, file), 'utf8'); } catch (e) { gaps.push(unread(file, e)); return; }
    for (const h of findKeys(text)) {
      if (!isPublishable(h.key)) continue;
      forbidden.push(h.value);
      const p = nearest(list, file);
      if (!p) { notes.push(`${file}: a Supabase ${h.key.kind} with no Supabase project beside its app or above it; nothing to join it to`); continue; }
      if (!keys.has(p.dir)) keys.set(p.dir, { p, file, ...lineColumn(text, h.index), key: h.key });
    }
  });

  const joined = [];
  // Isolated per joined project and per table, as in rls-disabled.
  for (const { p, file, line, column, key } of keys.values()) perFile(gaps, p.dir || '.', () => {
    const state = read(root, p);
    gaps.push(...p.gaps, ...state.gaps);
    const { brief, gaps: briefGaps } = briefFor(root, p.base);
    gaps.push(...briefGaps);
    const dir = p.dir || '.';
    const roles = ['anon', ...(p.config.signup ? ['authenticated'] : [])];
    const ctx = { brief, tables: state.tables, authUsers: state.authUsers };
    let open = 0;
    for (const t of state.tables.values()) perFile(gaps, t.created.file, () => {
      const id = qualified(t);
      const can = roles.filter((r) => reachable(p, state.schemaUsage, t, r));
      if (!can.length) return;
      const entry = brief?.tables?.[id] ?? null;
      const hits = [];
      const vague = [];
      if (!t.rls.on) {
        if (!t.opened) return;
        for (const cmd of COMMANDS) {
          const by = can.filter((r) => reachable(p, state.schemaUsage, t, r, [cmd]));
          if (by.length) hits.push({ cmd, roles: by, policies: [] });
        }
      } else {
        for (const cmd of COMMANDS) {
          // Evaluated hits, and those whose condition cannot be evaluated
          // (can't verify), kept apart.
          const firm = { by: [], policies: [], why: null };
          const unsure = { by: [], policies: [], why: null, cond: null, server: false };
          for (const role of can) {
            if (!reachable(p, state.schemaUsage, t, role, [cmd])) continue;
            const v = verdict(t, halfFor(entry, cmd === 'select'), role, cmd, ctx);
            if (v.gap) gaps.push(v.gap);
            if (!v.hit) continue;
            const into = v.hit.unverified ? unsure : firm;
            into.by.push(role);
            into.why ??= v.hit.why;
            for (const x of v.hit.policies) if (!into.policies.includes(x)) into.policies.push(x);
            if (v.hit.unverified) { unsure.cond ??= v.hit.cond; unsure.server ||= v.hit.unverified === 'server'; }
          }
          if (firm.by.length) hits.push({ cmd, roles: firm.by, policies: firm.policies, why: firm.why });
          if (unsure.by.length) vague.push({ cmd, roles: unsure.by, policies: unsure.policies, why: unsure.why, cond: unsure.cond, server: unsure.server });
        }
      }
      if (!hits.length && !vague.length) return;
      open++;
      // Shown open: an error. Else can't verify, as rls-permissive reports
      // it: a warning where the brief says no client may, info elsewhere;
      // the same fingerprint either way.
      findings.push(hits.length
        ? combined({ p, dir, t, id, entry, brief, key, place: { file, line, column }, hits }, forbidden)
        : unverifiedJoin({ dir, t, id, entry, key, place: { file, line, column }, hits: vague }, forbidden));
    });
    joined.push({ supabase: dir, key: `${key.issuer} ${key.kind}`, in: file, roles, open });
  });
  return { findings, run: { joined, notes }, incomplete: gaps };
}

const keyName = (key) => (key.kind === 'anon JWT' ? 'Supabase anon key (a JWT with role anon)' : `Supabase ${key.kind}`);

// A key joined with a table whose policy admits clients under a condition
// Kerckhoffs cannot evaluate: can't verify, never an error, and a guided
// fix; nothing shows the table open, only that it was not checked.
function unverifiedJoin({ dir, t, id, entry, key, place, hits }, forbidden) {
  const roles = [...new Set(hits.flatMap((h) => h.roles))];
  const commands = hits.map((h) => h.cmd);
  const policies = [...new Set(hits.flatMap((h) => h.policies))];
  const server = hits.some((h) => h.server);
  const who = roles.includes('anon') ? 'anyone who loads the site' : 'anyone who loads the site and signs up';
  const cond = hits.find((h) => h.cond)?.cond ?? '';
  const quoted = cond.length > 120 ? `${cond.slice(0, 117)}...` : cond;
  const by = `policy ${policies.map((x) => `"${x.name}"`).join(', ')}`;
  const message = server
    ? `The ${keyName(key)} is in client-served ${place.file} at line ${place.line}, column ${place.column}, and ${id} is declared ${accessLabel(entry)}, yet ${by} admits clients (${commands.map((c) => ACTION[c]).join(', ')}) when ${quoted}; Kerckhoffs can't evaluate the condition; either the brief or the policy is wrong. If ${who} can pass it, the key is all they need.`
    : `Can't verify: the ${keyName(key)} is in client-served ${place.file} at line ${place.line}, column ${place.column}, and ${by} on ${id} lets clients ${commands.map((c) => ACTION[c]).join(', ')} when ${quoted}, which Kerckhoffs can't evaluate against the brief (${accessLabel(entry)}): ${hits[0].why}. Check it by hand.`;
  return finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: server ? 'warning' : 'info',
    fingerprint: fingerprint(CHECK, dir, id),
    message,
    floor: 'security',
    detection: ['static'],
    rules: ['SEC-03', 'AUZ-06'],
    where: { locations: [place, ...policies.map((x) => ({ file: x.at.file, line: x.at.line }))], resources: [{ kind: 'table', name: id }] },
    extension: checked({
      strength: 'MUST',
      cwe: ['CWE-639', 'CWE-863'],
      top10: ['A01:2025'],
      supabase: dir,
      table: id,
      access: accessFor(entry, commands.some((c) => c !== 'select')),
      ...declaredHalves(entry),
      roles,
      commands,
      policies: policies.map((x) => x.name),
      publicKey: { issuer: key.issuer, kind: key.kind, ...(key.role ? { role: key.role } : {}) },
      unverified: hits[0].why,
      fix: {
        kind: 'guided',
        locations: policies.map((x) => ({ file: x.at.file, line: x.at.line })),
        note: server
          ? 'The brief says no client may do this. If so, drop the policy and do it on the server with the secret key; if clients should, change the brief and declare who. The key can stay public.'
          : 'Check by hand that the condition admits only what the brief declares, or rewrite it in a shape the brief can be compared with. The key can stay public.',
      },
    }, id),
  }, { forbidden });
}

function combined({ p, dir, t, id, entry, brief, key, place, hits }, forbidden) {
  const roles = [...new Set(hits.flatMap((h) => h.roles))];
  const commands = hits.map((h) => h.cmd);
  const policies = [...new Set(hits.flatMap((h) => h.policies))];
  const off = !t.rls.on;
  const reasons = off ? [{ file: t.opened.file, line: t.opened.line }]
    : policies.length ? policies.map((x) => ({ file: x.at.file, line: x.at.line })) : [{ file: t.created.file, line: t.created.line }];
  const anon = roles.includes('anon');
  const who = anon ? 'Anyone who loads the site' : 'Anyone who loads the site and signs up';
  const verbs = commands.map((c) => ACTION[c]).join(', ');
  const why = off ? `row-level security is off (${t.opened.file}:${t.opened.line})`
    : `${policies.length ? `policy ${policies.map((x) => `"${x.name}"`).join(', ')} lets them past ${entry ? `what the brief declares (${accessLabel(entry)})` : 'any intent'}: ${hits.find((h) => h.why)?.why}` : 'no policy is needed for it'}`;
  const fix = off ? 'Enable row-level security on it and add policies' : 'Scope the policy to the caller as the brief declares';
  // The key stays: the fix is the table's.
  const fixOf = off ? enableFix(p, t) : policyFix(p, t, entry, brief, commands.join('_'), policies);
  const said = finding({
    specialist: 'kerckhoffs',
    check: CHECK,
    severity: 'error',
    fingerprint: fingerprint(CHECK, dir, id),
    message: `${who} can ${verbs} ${id} with no other credential: the ${key.kind === 'anon JWT' ? 'Supabase anon key (a JWT with role anon)' : `Supabase ${key.kind}`} is in client-served ${place.file} at line ${place.line}, column ${place.column}, which is expected, but ${why}. ${fix}; the key can stay public once the table is closed.`,
    floor: 'security',
    detection: ['static'],
    rules: ['SEC-03', off ? 'AUZ-05' : 'AUZ-06'],
    where: { locations: [place, ...reasons], resources: [{ kind: 'table', name: id }] },
    extension: checked({
      strength: 'MUST',
      cwe: off ? ['CWE-862'] : ['CWE-639', 'CWE-863'],
      top10: ['A01:2025'],
      supabase: dir,
      table: id,
      access: accessFor(entry, commands.some((c) => c !== 'select')),
      ...declaredHalves(entry),
      roles,
      commands,
      policies: policies.map((x) => x.name),
      publicKey: { issuer: key.issuer, kind: key.kind, ...(key.role ? { role: key.role } : {}) },
      ...(fixOf ? { fix: fixOf } : {}),
    }, id),
  }, { forbidden });
  const perhaps = perhapsOn(t);
  return perhaps ? byHand(said, perhaps) : said;
}
