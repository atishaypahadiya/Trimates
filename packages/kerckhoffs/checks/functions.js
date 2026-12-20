// function-definer-exposed and function-search-path (AUZ-11): database
// functions the Data API serves as RPC endpoints.
//
// Reads each Supabase project's migrations (lib/migrations.js). A security
// definer function runs with its owner's rights [S111], which for a
// migration's function is postgres, past row-level security, and it "can
// return rows the caller isn't allowed to read" [S116]. Any role may execute
// a new function unless execute is revoked from PUBLIC, and in Supabase
// from anon and authenticated too [S117]. Reported:
//   function-definer-exposed: a security definer function (not a trigger
//     function) in an exposed schema that anon or authenticated may execute,
//     whose body reads or writes a table and never asks who is calling
//     (auth.uid(), auth.role(), auth.jwt(), the request's JWT claims, or a
//     helper named is_, has_, can_, check_, require_ or assert_); an error
//     when anon or anyone who signs up can call it, else a warning. Also an
//     error: a body that raises when auth.uid() is not null, or when the
//     role is authenticated, which shuts signed-in users out and lets
//     anonymous callers in [S33, lints 0028 and 0029];
//   function-search-path (warning): a security definer function, in any
//     schema, with no set search_path: a caller who can create objects in a
//     schema on the path can make it run their code with the owner's rights
//     [S111][S116][S33, lint 0011].
// Bodies in languages other than SQL and PL/pgSQL are not read; a note says
// so. Overloaded names are a gap in lib/migrations.js and are not judged.

import { projects } from '../lib/supabase.js';
import { read, callable } from '../lib/migrations.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { who } from './rls-disabled.js';

export const CHECKS = ['function-definer-exposed', 'function-search-path'];
export const ROLES = ['anon', 'authenticated'];
const READ_LANGUAGES = [null, 'sql', 'plpgsql'];
const ASKS_CALLER = /\bauth\s*\.\s*(?:uid|role|jwt)\s*\(|current_setting\s*\(\s*'request\.jwt|\b(?:is|has|can|check|require|assert)_[a-z0-9_]*\s*\(/i;
const TOUCHES_TABLE = /\b(?:from|into|join)\s+(?:only\s+)?["a-z_]|\bupdate\s+(?:only\s+)?["a-z_][\w."]*\s+set\b/i;
const INVERTED = /\bauth\s*\.\s*uid\s*\(\s*\)\s*\)?\s*is\s+not\s+null\s+then\s+raise\b|\bauth\s*\.\s*role\s*\(\s*\)\s*\)?\s*=\s*'authenticated'\s+then\s+raise\b/i;

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const seen = [];
  for (const p of projects(root)) perFile(gaps, p.dir || '.', () => {
    gaps.push(...p.gaps);
    const state = read(root, p);
    gaps.push(...state.gaps);
    notes.push(...state.notes);
    seen.push({ supabase: p.dir || '.', functions: state.functions.size });
    for (const f of state.functions.values()) perFile(gaps, f.created.file, () => {
      if (!f.definer || f.overloaded) return;
      const locations = [{ file: f.at.file, line: f.at.line }];
      if (f.at !== f.created) locations.push({ file: f.created.file, line: f.created.line });
      const roles = ROLES.filter((role) => callable(p, state.schemaUsage, f, role));
      const r = judge(p, f, roles, { where: { locations }, fixAt: locations });
      findings.push(...r.findings);
      if (r.note) notes.push(r.note);
    });
  });
  return { findings, run: { read: seen, notes }, incomplete: gaps };
}

// The findings a function earns, given the API roles that can call it. The
// static run passes what the migrations say; checks/live-db.js passes what
// the database's catalogue says, so both judge by the same rules and give
// the same fingerprints. f: { schema, name, definer, searchPath, trigger,
// language, body }. fixAt: the migration lines a guided fix names, if any.
export function judge(p, f, roles, { where, fixAt = null, detection = ['static'], extra = {} }) {
  const findings = [];
  if (!f.definer) return { findings, note: null };
  const id = `${f.schema}.${f.name}`;
  const fix = (note) => (fixAt ? { fix: { kind: 'guided', locations: fixAt, note } } : {});
  if (!f.searchPath) {
    findings.push(finding({
      specialist: 'kerckhoffs',
      check: 'function-search-path',
      severity: 'warning',
      fingerprint: fingerprint('function-search-path', p.dir || '.', id),
      message: `${id} is security definer and does not set search_path, so the names in its body are looked up on the caller's path: whoever can create a function, operator or table in a schema on that path can make it run their code with the owner's rights. Add set search_path = '' to the function and schema-qualify every name in its body (public.orders, auth.uid()).`,
      floor: 'security',
      detection,
      rules: ['AUZ-11'],
      where,
      extension: checked({ strength: 'MUST', cwe: ['CWE-427'], top10: [], supabase: p.dir || '.', function: id, ...fix(`In a new migration: alter function ${id} set search_path = ''; then qualify every table and function its body names with its schema.`), ...extra }, id),
    }));
  }
  if (f.trigger || !roles.length) return { findings, note: null };
  if (!READ_LANGUAGES.includes(f.language) || f.body === null) return { findings, note: `${id}: security definer and callable by ${roles.join(' and ')}, in ${f.language ?? 'a form'} whose body is not read; check that it asks who is calling` };
  const inverted = INVERTED.test(f.body);
  if (!inverted && (ASKS_CALLER.test(f.body) || !TOUCHES_TABLE.test(f.body))) return { findings, note: null };
  const open = roles.includes('anon') || p.config.signup;
  const rpc = `/rest/v1/rpc/${f.name}${f.schema === 'public' ? '' : ` (with the Content-Profile: ${f.schema} header)`}`;
  findings.push(finding({
    specialist: 'kerckhoffs',
    check: 'function-definer-exposed',
    severity: inverted || open ? 'error' : 'warning',
    fingerprint: fingerprint('function-definer-exposed', p.dir || '.', id),
    message: inverted
      ? `${id} is security definer, callable by ${roles.join(' and ')} at ${rpc}, and its access check is inverted: it raises an error when the caller is signed in, so signed-in users are refused and anonymous callers get through, with the owner's rights past row-level security. Check for the caller the other way round (raise when auth.uid() is null), and compare it with the rows the function touches.`
      : `${id} is security definer, so it runs with its owner's rights past row-level security, and ${roles.join(' and ')} can call it at ${rpc}: ${who(p, roles)} can make it read or write the tables in its body, and nothing in the body asks who is calling. Make it security invoker so the caller's policies apply; or check the caller in the body (auth.uid() against the rows it touches); or, if only the server calls it, revoke execute on it from public, anon and authenticated.`,
    floor: 'security',
    detection,
    rules: ['AUZ-11'],
    where,
    extension: checked({ strength: 'MUST', cwe: ['CWE-862'], top10: ['A01:2025'], supabase: p.dir || '.', function: id, roles, ...fix(`In a new migration, one of: alter function ${id} security invoker; a check of auth.uid() in the body before any read or write; or revoke execute on function ${id} from public, anon, authenticated (revoking from public alone leaves Supabase's grants to anon and authenticated).`), ...extra }, id),
  }));
  return { findings, note: null };
}
