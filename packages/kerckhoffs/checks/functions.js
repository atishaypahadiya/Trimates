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
//     whose body reads or writes a table and does not hold every step of it
//     to who is calling (auth.uid(), auth.role(), auth.jwt(), the request's
//     JWT claims), by a condition or by a refusal before it; an error
//     when anon or anyone who signs up can call it, else a warning. Also an
//     error: a body that raises when auth.uid() is not null, or when the
//     role is authenticated, which shuts signed-in users out and lets
//     anonymous callers in [S33, lints 0028 and 0029];
//     To check by hand: a body that names who is calling, or a helper named
//     is_, has_, can_, check_, require_ or assert_, where what that decides
//     was not followed; one that calls a function in several steps which
//     knows who is calling; one that compares the hash of an argument with a
//     stored one, so its caller holds a secret; one that finds its row by a
//     token the caller brings; one that takes nothing and answers with counts
//     and sums; and a yes-or-no question that a policy asks, which its callers
//     must be able to run;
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
import { byHand } from '../lib/by-hand.js';
import { aside, proved } from '../lib/quiet.js';
import { inCondition, isId, isP, isW, tokensOf } from '../lib/clauses.js';
import { who } from './rls-disabled.js';

export const CHECKS = ['function-definer-exposed', 'function-search-path'];
export const ROLES = ['anon', 'authenticated'];
const READ_LANGUAGES = [null, 'sql', 'plpgsql'];
// What a body runs: its comments ask nothing, and nor does the text of a string.
const runs = (body) => body.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g, (m) => (m[0] !== "'" ? ' ' : /^'request\.jwt/i.test(m) ? m : "''"));
const DIRECT = /\bauth\s*\.\s*(?:uid|role|jwt)\s*\(|current_setting\s*\(\s*'request\.jwt/i;
// A name like is_admin() is taken at its word only where its code is not here.
function asksCaller(body, functions, depth = 0) {
  const text = runs(body);
  if (DIRECT.test(text)) return true;
  return [...text.matchAll(/(?:\b([a-z_]\w*)\s*\.\s*)?\b((?:is|has|can|check|require|assert)_[a-z0-9_]*)\s*\(/gi)].some(([, schema, name]) => {
    const g = functions.get(`${(schema ?? 'public').toLowerCase()}.${name.toLowerCase()}`);
    return !g?.body || depth > 3 || asksCaller(g.body, functions, depth + 1) || !!asksThrough(g.body, functions, depth + 1);
  });
}
const TOUCHES_TABLE = /\b(?:from|into|join)\s+(?:only\s+)?["a-z_]|\bupdate\s+(?:only\s+)?["a-z_][\w."]*\s+set\b/i;
const INVERTED = /\bauth\s*\.\s*uid\s*\(\s*\)\s*\)?\s*is\s+not\s+null\s+then\s+raise\b|\bauth\s*\.\s*role\s*\(\s*\)\s*\)?\s*=\s*'authenticated'\s+then\s+raise\b/i;

const HASH = /(?:^|_)(?:sha\d*|digest|hmac|crypt|md5|blake\w*|hash)(?:_|$)/;
const WRITES = /\b(?:insert|update|delete|merge)\b/i;
const TESTS = ['where', 'and', 'or', 'if', 'elsif', 'on', 'when', 'not', 'in'];
const COMPARES = ['=', '<>', '!=', '<', '>', '<=', '>='];

// Whether a body asks who is calling by a function that does: 'sure' when a
// condition of its own turns on the answer of a query; 'perhaps' when it is
// steps that are not followed, which may only note who called; else null.
function asksThrough(body, functions, depth = 0) {
  const ts = tokensOf(body);
  let found = null;
  for (let k = 0; k < ts.length; k++) {
    if (!isId(ts[k]) || !isP(ts[k + 1], '(')) continue;
    const g = functions.get(`${isP(ts[k - 1], '.') ? ts[k - 2]?.value : 'public'}.${ts[k].value}`);
    if (!g?.body) continue;
    const asks = asksCaller(g.body, functions, depth) ? 'sure' : depth < 3 ? asksThrough(g.body, functions, depth + 1) : null;
    if (!asks) continue;
    let j = isP(ts[k - 1], '.') ? k - 3 : k - 1;
    if (isW(ts[j], 'perform')) { if (/\braise\s+(?:exception|sqlstate)\b/i.test(g.body)) found ??= 'perhaps'; continue; }
    while (isP(ts[j], '(') || isW(ts[j], 'select')) j--;
    if (!(ts[j]?.type === 'op' ? COMPARES.includes(ts[j].value) : ts[j]?.type === 'word' && TESTS.includes(ts[j].value)) || !inCondition(ts, j + 1)) continue;
    if (asks === 'sure' && g.language === 'sql' && !g.overloaded && !g.older && !WRITES.test(g.body)) return 'sure';
    found = 'perhaps';
  }
  return found;
}

// The words of auth.uid(), of the request's claims, of a name that holds one of
// them, or of a query of the project's that asks for them.
function asksAt(ts, k, held, functions) {
  if (isId(ts[k]) && held.has(ts[k].value) && !isP(ts[k + 1], '(') && !isP(ts[k - 1], '.')) return true;
  if (isId(ts[k]) && ts[k].value === 'current_setting' && /^request\.jwt/i.test(ts[k + 2]?.value ?? '')) return true;
  if (!isId(ts[k]) || !isP(ts[k + 1], '(')) return false;
  if (isP(ts[k - 1], '.') && ts[k - 2]?.value === 'auth') return ['uid', 'role', 'jwt'].includes(ts[k].value);
  const g = functions.get(`${isP(ts[k - 1], '.') ? ts[k - 2]?.value : 'public'}.${ts[k].value}`);
  return !!g?.body && g.language === 'sql' && !g.overloaded && !g.older && !WRITES.test(g.body) && DIRECT.test(runs(g.body));
}

// Whether every step of a body that touches a table is held to whoever is
// calling: by its own where, or by a refusal before it. An or, an and in a
// refusal, or a refusal of those who are not signed in alone leaves it unsaid.
// For anon auth.uid() is null, and null <> owner refuses nobody.
function holdsToCaller(f, functions, roles) {
  const ts = tokensOf(f.body);
  const held = new Set();
  for (let k = 0; k + 1 < ts.length; k++) if (isId(ts[k]) && !isP(ts[k - 1], '.')) {
    let j = k + 1;
    while (isId(ts[j]) && j < k + 3) j++;
    if (!(ts[j]?.type === 'op' && ts[j].value === ':=')) continue;
    let end = j + 1;
    while (end < ts.length && !isP(ts[end], ';')) end++;
    if (end - j <= 6 && ts.slice(j + 1, end).some((t, n) => asksAt(ts, j + 1 + n, new Set(), functions))) held.add(ts[k].value);
  }
  const steps = [];
  let from = 0;
  for (let k = 0; k <= ts.length; k++) if (k === ts.length || isP(ts[k], ';')) { if (k > from) steps.push([from, k - 1]); from = k + 1; }
  let any = false;
  for (const [a, b] of steps) {
    const at = ts.findIndex((t, k) => k >= a && k <= b && isW(t, 'if'));
    const then = ts.findIndex((t, k) => k > at && k <= b && isW(t, 'then'));
    const inside = ts.slice(0, Math.max(at, 0)).reduce((d, t, k) => d + (['if', 'loop', 'case'].some((w) => isW(t, w)) ? (isW(ts[k - 1], 'end') ? -1 : 1) : 0), 0);
    if (at >= 0 && then > at && !inside && isW(ts[then + 1], 'raise') && !['notice', 'warning', 'info', 'log', 'debug'].some((w) => isW(ts[then + 2], w)) && !isW(ts[at - 1], 'end')) {
      const cond = ts.slice(at + 1, then);
      let deep = 0;
      const top = cond.filter((t) => { if (isP(t, '(')) deep++; else if (isP(t, ')')) deep--; return deep === 0; });
      const nobody = isW(cond[1], 'is') && isW(cond[2], 'distinct') || !roles.includes('anon') || top.some((t, k) => isW(t, 'null') && isW(top[k - 1], 'is'));
      const refuses = isW(cond[0], 'not') && (isW(cond[1], 'exists') || nobody) || nobody && top.some((t) => t.type === 'op' && ['<>', '!='].includes(t.value)) || top.some((t, k) => isW(t, 'distinct') && isW(top[k - 1], 'is'));
      const or = cond.filter((t) => isW(t, 'or')).length > top.filter((t) => isW(t, 'or')).length;
      // Past if p_user <> auth.uid() then raise, p_user is the caller too. What else a step names is not.
      if (refuses && nobody && !or && !top.some((t) => isW(t, 'and') || isW(t, 'or')) && cond.some((t, k) => asksAt(ts, at + 1 + k, held, functions))) {
        const is = cond.findIndex((t) => t.type === 'op' && ['<>', '!='].includes(t.value));
        const other = is === 1 ? cond[0] : is > 1 && is === cond.length - 2 ? cond.at(-1) : isW(cond[1], 'is') && isW(cond[2], 'distinct') && isW(cond[3], 'from') ? cond[0] : null;
        if (isId(other)) held.add(other.value);
      }
    }
    const step = ts.slice(a, b + 1);
    if (!step.some((t, k) => ['from', 'join', 'update', 'delete', 'insert'].some((w) => isW(t, w)) && !isW(step[k - 1], 'distinct'))) continue;
    any = true;
    if (step.some((t) => isW(t, 'or') || isW(t, 'union') || isW(t, 'insert'))) return false;
    if (!step.some((t, n) => asksAt(ts, a + n, held, functions) && equals(ts, a + n) && step.slice(0, n).some((q) => isW(q, 'where') || isW(q, 'on')))) return false;
  }
  return any;
}
// auth.uid() = owner, owner = (select auth.uid()).
function equals(ts, k) {
  let from = isP(ts[k - 1], '.') ? k - 2 : k;
  let to = isP(ts[k + 1], '(') ? k + 1 : k;
  if (to > k) for (let d = 0; to < ts.length; to++) { if (isP(ts[to], '(')) d++; else if (isP(ts[to], ')') && --d === 0) break; }
  while (isW(ts[from - 1], 'select') || isP(ts[from - 1], '(') && isP(ts[to + 1], ')')) { if (isP(ts[from - 1], '(')) to++; from--; }
  const is = (t) => t?.type === 'op' && t.value === '=';
  return inCondition(ts, from) && (is(ts[from - 1]) || is(ts[to + 1]));
}

// Whether a body goes on only when the hash of an argument is a stored one.
// The hash of an address or a name is no secret.
function wantsSecret(f) {
  const ts = tokensOf(f.body);
  const secret = (f.args ?? []).filter((n) => n && !/mail|phone|name|(?:^|_)id$/i.test(n));
  const compared = ts.some((t, k) => {
    if (t.type !== 'op' || t.value !== '=' || !isId(ts[k - 1])) return false;
    let from = k - 1;
    while (isP(ts[from - 1], '.')) from -= 2;
    if (!inCondition(ts, from)) return false;
    let open = k + 1;
    while (isId(ts[open]) || isP(ts[open], '.')) open++;
    if (!isP(ts[open], '(')) return false;
    let depth = 0;
    let end = open;
    for (; end < ts.length; end++) { if (isP(ts[end], '(')) depth++; else if (isP(ts[end], ')') && --depth === 0) break; }
    const side = ts.slice(k + 1, end).filter(isId).map((x) => x.value);
    return side.some((w) => HASH.test(w)) && side.some((w) => secret.includes(w));
  });
  if (!compared) return false;
  if (f.language === 'sql') return !ts.some((t) => isW(t, 'or')) && !ts.slice(0, -1).some((t) => isP(t, ';'));
  return /\bif\s+not\s+found\s+then\b|\bis\s+null\s+then\b|\binto\s+strict\b/i.test(f.body);
}

// Whether a where of its own finds the row by a token that the caller must bring.
function wantsToken(f) {
  const text = runs(f.body);
  const where = text.match(/\bwhere\b[^;]*/gi) ?? [];
  return where.length > 0 && where.every((w) => !/\bor\b/i.test(w) && (f.args ?? []).some((a) => a && /token|secret/i.test(a) && new RegExp(`\\b(?!\\w*hash)\\w*(?:token|secret)\\w*(?:\\s*::\\s*\\w+)?\\s*=\\s*${a}\\b|\\b${a}(?:\\s*::\\s*\\w+)?\\s*=\\s*(?:\\w+\\s*\\.\\s*)*(?!\\w*hash)\\w*(?:token|secret)`, 'i').test(w)));
}
// Whether it takes nothing, writes nothing and answers one value made of counts
// and sums. Groups must ask how many are in them: one of a single row names it.
function onlyTotals(f) {
  const text = runs(f.body);
  if (!Array.isArray(f.args) || f.args.length || WRITES.test(text) || ['setof', 'table', 'record'].includes(f.returns)) return false;
  const reads = text.split(/\bselect\b/i).slice(1).filter((q) => /\bfrom\s+[\w"]/i.test(q));
  return reads.length > 0 && reads.every((q) => (/\bgroup\s+by\b/i.test(q) ? /\bhaving\s+count\s*\(/i.test(q)
    : /\b(?:count|sum|avg)\s*\(/i.test(q.split(/\bfrom\b/i)[0]) && !/\b(?:jsonb?_agg|jsonb?_object_agg|array_agg|string_agg|min|max)\s*\(/i.test(q)));
}

// The policy that asks a function that only answers yes or no, or null.
function askedByPolicy(f, tables) {
  if (!['boolean', 'bool'].includes(f.returns) || f.language !== 'sql' || WRITES.test(f.body)) return null;
  for (const t of tables) for (const x of t.policies.values()) {
    const ts = [...(x.using ?? []), ...(x.check ?? [])];
    if (ts.some((w, k) => isId(w) && w.value === f.name && isP(ts[k + 1], '(') && (!isP(ts[k - 1], '.') || ts[k - 2]?.value === f.schema))) return `"${x.name}" on ${t.schema}.${t.name}`;
  }
  return null;
}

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
      const r = judge(p, f, roles, { where: { locations }, fixAt: locations, functions: state.functions, tables: [...state.tables.values(), state.storage.objects] });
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
export function judge(p, f, roles, { where, fixAt = null, functions = new Map(), tables = [], detection = ['static'], extra = {} }) {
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
  const about = { check: 'function-definer-exposed', file: f.at?.file, line: f.at?.line };
  const at = f.at?.file ? { file: f.at.file, line: f.at.line } : { file: `the database's ${id}`, line: 1 };
  if (!inverted && holdsToCaller(f, functions, roles) && proved(about, 'every step of its body is held to whoever is calling', at)) return { findings, note: null };
  const touches = TOUCHES_TABLE.test(f.body);
  const calls = tokensOf(f.body).map((t, k, ts) => (isId(t) && isP(ts[k + 1], '(') ? functions.get(`${isP(ts[k - 1], '.') ? ts[k - 2]?.value : 'public'}.${t.value}`) : null)).find((g) => g && g !== f && (!g.body || TOUCHES_TABLE.test(g.body)));
  if (!inverted && !touches && !calls && !/\bexecute\b/i.test(f.body) && proved(about, 'its body reads and writes no table', at)) return { findings, note: null };
  const through = inverted ? null : asksThrough(f.body, functions);
  const sign = inverted ? null : !touches ? 'its body names no table itself, and what the code it calls does with its rights was not followed'
    : asksCaller(f.body, functions) || through === 'sure' ? 'its body asks who is calling, and that everything it reads or writes turns on the answer was not followed' : null;
  const open = roles.includes('anon') || p.config.signup;
  const policy = inverted ? null : askedByPolicy(f, tables);
  const why = inverted ? null : wantsSecret(f) ? 'it compares the hash of an argument with a stored one, so its caller must hold that secret; whether everything it reads or writes waits for that was not followed'
    : f.maybeClosed ? `the do block at ${f.maybeClosed.file}:${f.maybeClosed.line} revokes rights on functions and may take them from this one`
    : through ? 'it calls a function that knows who is calling, and whether that stops anyone was not followed'
    : policy ? `it only answers yes or no, and policy ${policy} asks it, so its callers must be able to run it; what it tells about somebody else's id is for you to weigh`
    : touches && !sign && wantsToken(f) ? 'it finds the row by a token that its caller must bring, and how hard that token is to guess and who is given it was not seen'
    : touches && !sign && onlyTotals(f) ? 'it takes no argument, writes nothing and answers with counts and sums, and whether those are for everyone to see is for you to weigh' : null;
  const does = !touches ? 'runs code that may read or write tables' : WRITES.test(runs(f.body)) ? 'writes to tables' : 'reads tables';
  const rpc = `/rest/v1/rpc/${f.name}${f.schema === 'public' ? '' : ` (with the Content-Profile: ${f.schema} header)`}`;
  const said = finding({
    specialist: 'kerckhoffs',
    check: 'function-definer-exposed',
    severity: inverted || open ? 'error' : 'warning',
    fingerprint: fingerprint('function-definer-exposed', p.dir || '.', id),
    message: inverted
      ? `${id} is security definer, callable by ${roles.join(' and ')} at ${rpc}, and its access check is inverted: it raises an error when the caller is signed in, so signed-in users are refused and anonymous callers get through, with the owner's rights past row-level security. Check for the caller the other way round (raise when auth.uid() is null), and compare it with the rows the function touches.`
      : why || sign
      ? `${id} is security definer, so it runs with its owner's rights past row-level security, and ${roles.join(' and ')} can call it at ${rpc}. Its body ${does}. If it does so for ${who(p, roles)} where it should not, make it security invoker so the caller's policies apply, check the caller in the body (auth.uid() against the rows it touches), or, if only the server calls it, revoke execute on it from public, anon and authenticated.`
      : `${id} is security definer, so it runs with its owner's rights past row-level security, and ${roles.join(' and ')} can call it at ${rpc}: ${who(p, roles)} can make it ${WRITES.test(runs(f.body)) ? 'write to' : 'read'} the tables in its body, and nothing in the body asks who is calling. Make it security invoker so the caller's policies apply; or check the caller in the body (auth.uid() against the rows it touches); or, if only the server calls it, revoke execute on it from public, anon and authenticated.`,
    floor: 'security',
    detection,
    rules: ['AUZ-11'],
    where,
    extension: checked({ strength: 'MUST', cwe: ['CWE-862'], top10: ['A01:2025'], supabase: p.dir || '.', function: id, roles, ...fix(`In a new migration, one of: alter function ${id} security invoker; a check of auth.uid() in the body before any read or write; or revoke execute on function ${id} from public, anon, authenticated (revoking from public alone leaves Supabase's grants to anon and authenticated).`), ...extra }, id),
  });
  if (why) byHand(said, why);
  if (sign && !said.kerckhoffs.byHand) aside(said, sign);
  findings.push(said);
  return { findings, note: null };
}
