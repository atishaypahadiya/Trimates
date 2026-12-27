// rls-disabled (AUZ-05): a table the Data API serves to anon or
// authenticated, with row-level security off.
//
// Reads each Supabase project's migrations (lib/migrations.js) into the
// final state of every table, and reports a table when, at the end:
//   - its schema is exposed (config.toml api.schemas, plus public and
//     storage) and the role may use the schema;
//   - anon or authenticated holds a privilege on it (Supabase grants new
//     tables in public to both by default; revokes are followed);
//   - row-level security is off.
// The first location is the statement that left it open: its creation, a
// grant, a move into an exposed schema, or a disable in a later migration.
// The second, when different, is where the table was created.
//
// Static reading has the limits of lib/migrations.js; what it cannot follow
// is a gap, and the report is then partial.

import { projects } from '../lib/supabase.js';
import { read, reachable, qualified, perhapsOn } from '../lib/migrations.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { enableFix } from '../lib/fix.js';
import { byHand } from '../lib/by-hand.js';

export const CHECK = 'rls-disabled';
const ROLES = ['anon', 'authenticated'];

const endpoint = (t) => (t.schema === 'public' ? `/rest/v1/${t.name}` : `/rest/v1/${t.name} (with the Accept-Profile: ${t.schema} header)`);

// Who an API role stands for: anon is anyone with the publishable key;
// authenticated is anyone who can sign up, when sign-ups are on [S59].
export const who = (p, roles) => (roles.includes('anon') ? 'anyone holding the publishable key'
  : p.config.signup ? 'anyone who signs up' : 'any signed-in user');
const verbs = (p, state, t, roles) => {
  const can = (privs) => roles.some((r) => reachable(p, state.schemaUsage, t, r, privs));
  const read = can(['select']);
  const write = can(['insert', 'update', 'delete']);
  return read && write ? 'read and change' : read ? 'read' : 'change';
};

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const read_ = [];
  // Isolated per Supabase project and per table: an error judging one table
  // is a gap at the migration that creates it, and the rest are still read.
  for (const p of projects(root)) perFile(gaps, p.dir || '.', () => {
    notes.push(...p.notes);
    gaps.push(...p.gaps);
    const state = read(root, p);
    notes.push(...state.notes);
    gaps.push(...state.gaps);
    read_.push({ supabase: p.dir || '.', migrations: p.migrations.length, tables: state.tables.size });
    for (const t of state.tables.values()) perFile(gaps, t.created.file, () => {
      if (t.rls.on) return;
      const roles = ROLES.filter((r) => reachable(p, state.schemaUsage, t, r));
      if (!roles.length || !t.opened) return;
      const id = qualified(t);
      const locations = [{ file: t.opened.file, line: t.opened.line }];
      if (t.opened.file !== t.created.file || t.opened.line !== t.created.line) locations.push({ file: t.created.file, line: t.created.line });
      const how = t.opened === t.created ? 'it is created with row-level security off'
        : t.opened === t.disabled ? 'a later migration disables row-level security'
          : t.opened === t.moved ? `it is moved into ${t.schema}, which the Data API exposes`
            : 'a grant opens it to the API roles';
      const dormant = t.policies.size ? ` Its ${t.policies.size} polic${t.policies.size === 1 ? 'y does' : 'ies do'} nothing while row-level security is off.` : '';
      const said = finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'error',
        fingerprint: fingerprint(CHECK, p.dir || '.', id),
        message: `${id} has row-level security off at the end of the migrations, and ${roles.join(' and ')} can reach it over the Data API (${endpoint(t)}): ${who(p, roles)} can ${verbs(p, state, t, roles)} every row. ${how[0].toUpperCase()}${how.slice(1)} at ${t.opened.file}:${t.opened.line}.${dormant} Enable row-level security on it and add policies.`,
        floor: 'security',
        detection: ['static'],
        rules: ['AUZ-05'],
        where: { locations, resources: [{ kind: 'table', name: id }] },
        extension: checked({ strength: 'MUST', cwe: ['CWE-862'], top10: ['A01:2025'], supabase: p.dir || '.', table: id, roles, policies: [...t.policies.keys()], fix: enableFix(p, t) }, id),
      });
      const why = perhapsOn(t);
      if (why) byHand(said, why);
      findings.push(said);
    });
  });
  return { findings, run: { read: read_, notes }, incomplete: gaps };
}
