// Suggested fixes (fixtures/CATALOGUE.md, ground rule 7). A fix changes the
// source of truth (source, config, migrations), never build output, and
// must not leave the app broken. A finding's kerckhoffs.fix is one of:
//   { kind: 'auto', edits, rebuild?, note? }  complete, safe edits; applied
//       and re-checked by the fix test. rebuild: the check reads build
//       output, so the fix shows after the next build.
//   { kind: 'guided', locations, symbols?, note }  no edits: every place the
//       person must change, for fixes that need judgement. The fix test
//       checks the list is complete and never applies it.
//
// An edit is one of (the shared edit unit, as Itten's contract defines it):
//   { file, line, column, length, replace }  replace length code units at
//                                            line and column
//   { create, content }                       make a file that must not exist
//   { remove }                                delete a file
// line and column are 1-based; column and length count UTF-16 code units
// (JavaScript string indices), in the text after any byte order mark;
// lines end at \n. file, create and remove are relative to the project
// root (the scanned directory), with / separators.
// Edits never hold a secret's value: a positional edit names where a value
// is and how long it is, not what it is.
//
import { halves, isSplit, ownerColumnOf } from './brief.js';
import { flagText } from './policy.js';
import { readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { OUTPUT_DIRS } from './refs.js';

// Whether a path is build output, dependencies or version control.
export const isOutput = (path) => path.split('/').some((part) => OUTPUT_DIRS.has(part));

// ---- SQL: fixes are new migrations, never edits to applied ones ----

const quoteIdent = (s) => (/^[a-z_][a-z0-9_$]*$/.test(s) ? s : `"${s.replaceAll('"', '""')}"`);
export const tableName = (t) => `${quoteIdent(t.schema)}.${quoteIdent(t.name)}`;
const quoteName = (s) => `"${s.replaceAll('"', '""')}"`;
const quoteLiteral = (s) => `'${s.replaceAll("'", "''")}'`;
// A schema-qualified name from the brief (public.Post), each part quoted
// when Postgres needs it.
const quoteQualified = (q) => q.split('.').map(quoteIdent).join('.');

// A migration path that sorts after every existing one: the last
// migration's number plus one, same width. In a directory a brief names,
// where names need not start with a number, the last file's name with the
// slug after it when the number would not sort last.
export function nextMigration(project, slug) {
  const last = project.migrations.map((m) => posix.basename(m).match(/^([0-9]+)_/)?.[1]).filter(Boolean).sort().pop() ?? '0';
  const next = (BigInt(last) + 1n).toString().padStart(last.length, '0');
  const dir = project.migrationsDir ?? posix.join(project.dir, 'migrations');
  const name = `${next}_${slug}.sql`;
  const lastName = project.migrations.map((m) => posix.basename(m)).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).pop();
  if (lastName && Buffer.compare(Buffer.from(name), Buffer.from(lastName)) <= 0) return posix.join(dir, `${lastName.replace(/\.sql$/, '')}_${slug}.sql`);
  return posix.join(dir, name);
}

// The expression that scopes a row to the caller, as the brief declares
// it. The outer column is always qualified with its table: bare, inside a
// subquery it would name the subquery's own column if it had one.
// A read with publicWhen also lets the public rows through, first.
export function scoped(entry, brief, t) {
  if (entry.publicWhen && ['owner', 'tenant'].includes(entry.access)) {
    const rest = scoped({ ...entry, publicWhen: undefined }, brief, t);
    return rest && `${flagText(entry.publicWhen)} or ${rest}`;
  }
  // Storage: the owner is a folder of the file's path, or the uploader
  // column (owner_id is text, owner a uuid).
  if (entry.access === 'owner' && entry.folder) return `(storage.foldername(name))[${entry.folder}] = (select auth.uid())::text`;
  if (entry.access === 'owner' && t?.builtin && t.name === 'objects') return `${quoteIdent(entry.owner)} = (select auth.uid())${entry.owner === 'owner_id' ? '::text' : ''}`;
  if (entry.access === 'owner' && entry.via) {
    const parentOwner = ownerColumnOf(brief?.tables?.[entry.via.parent]) ?? '<owner column>';
    return `exists (select 1 from ${quoteQualified(entry.via.parent)} p where p.${quoteIdent(entry.via.key ?? 'id')} = ${quoteIdent(t.name)}.${quoteIdent(entry.via.column)} and p.${parentOwner === '<owner column>' ? parentOwner : quoteIdent(parentOwner)} = (select auth.uid()))`;
  }
  if (entry.access === 'owner') return `(select auth.uid()) = ${quoteIdent(entry.owner)}`;
  if (entry.access === 'tenant') return `exists (select 1 from ${quoteQualified(entry.members.table)} m where m.${quoteIdent(entry.members.tenant)} = ${quoteIdent(t.name)}.${quoteIdent(entry.tenant)} and m.${quoteIdent(entry.members.user)} = (select auth.uid()))`;
  return null;
}

// A table with row-level security off: a migration that enables it.
export function enableFix(project, t) {
  return {
    kind: 'auto',
    edits: [{ create: nextMigration(project, `fix_${t.schema}_${t.name}_rls`.replace(/[^A-Za-z0-9_]/g, '_')), content: `alter table ${tableName(t)} enable row level security;\n` }],
    note: 'With row-level security on and no policy, no client reaches the table; add the policies it needs.',
  };
}

// Policies that let a caller past the brief: a migration that drops each
// and creates again what the brief allows of it, keeping its name and
// roles. Each command a policy covers takes its half of the brief: owner
// and tenant, scoped to the caller; public, true; server, nothing. So an
// owner or tenant table's policy is recreated scoped; on a public-read
// table a write policy is dropped and a for all policy keeps its read as a
// select policy; on a server table it is dropped. A for all policy whose
// commands the brief treats differently (read public, write owner) is
// recreated as one policy per command. null when there is nothing concrete
// to suggest (an undeclared table, or a brief without the owner column).
const COMMANDS = ['select', 'insert', 'update', 'delete'];
// For a Storage bucket (bucket: its id), each policy recreated keeps its
// bucket test first, bucket_id = '<id>'.
export function policyFix(project, t, entry, brief, cmd, policies, bucket = null) {
  if (!entry || !policies.length) return null;
  const h = halves(entry);
  const inBucket = (e) => (bucket === null || e === null ? e : e === 'true' ? `bucket_id = ${quoteLiteral(bucket)}` : `bucket_id = ${quoteLiteral(bucket)} and ${e}`);
  const exprOf = (half) => inBucket(half.access === 'public' ? 'true' : half.access === 'server' ? null : scoped(half, brief, t));
  const expr = { read: exprOf(h.read), write: exprOf(h.write) };
  const covers = (p) => (p.cmd === 'all' ? COMMANDS : [p.cmd]);
  const sideOf = (c) => (c === 'select' ? 'read' : 'write');
  const needed = new Set(policies.flatMap((p) => covers(p).map(sideOf)));
  for (const side of needed) {
    const half = h[side];
    if ((half.access === 'owner' || half.access === 'tenant') && (!expr[side] || expr[side].includes('<owner column>'))) return null;
  }
  const lines = [];
  let scopedAny = false;
  for (const p of policies) {
    lines.push(`drop policy ${quoteName(p.name)} on ${tableName(t)};`);
    const to = `to ${p.roles.map(quoteIdent).join(', ')}`;
    const head = (name) => `create policy ${quoteName(name)} on ${tableName(t)}${p.permissive ? '' : ' as restrictive'}`;
    const create = (name, c, e) => {
      const using = c === 'insert' ? '' : ` using (${e})`;
      const check = ['insert', 'update', 'all'].includes(c) ? ` with check (${e})` : '';
      lines.push(`${head(name)} for ${c} ${to}${using}${check};`);
      if (e !== inBucket('true')) scopedAny = true;
    };
    if (p.cmd !== 'all' || expr.read === expr.write) {
      if (expr[p.cmd === 'all' ? 'read' : sideOf(p.cmd)] !== null) create(p.name, p.cmd, expr[p.cmd === 'all' ? 'read' : sideOf(p.cmd)]);
      continue;
    }
    // A for all policy split by command. One with no using read nothing,
    // so it keeps no read.
    let named = false;
    for (const c of COMMANDS) {
      const e = expr[sideOf(c)];
      if (e === null || (c === 'select' && !p.using)) continue;
      // A suffixed name may be left by another of these fixes applied
      // first: dropped if it is there, so each applies after the others.
      if (named) lines.push(`drop policy if exists ${quoteName(`${p.name} (${c})`)} on ${tableName(t)};`);
      create(named ? `${p.name} (${c})` : p.name, c, e);
      named = true;
    }
  }
  return {
    kind: 'auto',
    edits: [{ create: nextMigration(project, `fix_${t.schema}_${t.name}${bucket === null ? '' : `_${bucket}`}_${cmd}`.replace(/[^A-Za-z0-9_]/g, '_')), content: lines.join('\n') + '\n' }],
    note: scopedAny
      ? `Recreates ${policies.length === 1 ? 'the policy' : 'the policies'} scoped to the caller, keeping name, command and roles${isSplit(entry) ? '; where the brief treats a for all policy\'s reads and writes differently, as one policy per command' : ''}.`
      : `Drops ${policies.length === 1 ? 'the policy' : 'the policies'}; writes belong on the server, with the secret key.`,
  };
}

// ---- Text ----

// 1-based line and column of an index.
export function place(text, index) {
  const before = text.slice(0, index);
  return { line: before.split('\n').length, column: index - (before.lastIndexOf('\n') + 1) + 1 };
}

// ---- Applying ----

// Applies auto fixes to a tree. A guided fix, or an edit to build output, is
// refused. Identical edits (two findings with one fix) are applied once;
// positional edits in one file go from the end backwards, and edits that
// overlap are an error.
export function apply(root, fixes) {
  const seen = new Set();
  const edits = [];
  for (const f of fixes) {
    if (f.kind !== 'auto') throw new Error('fix: only auto fixes are applied; a guided fix is for a person');
    for (const e of f.edits) {
      const path = e.file ?? e.create ?? e.remove;
      if (typeof path !== 'string' || !path || path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.includes('\\') || path.split('/').some((p) => p === '..' || p === '.' || p === '')) throw new Error(`fix: ${JSON.stringify(path)} is not a path relative to the project root`);
      if (isOutput(path)) throw new Error(`fix: ${path} is build output; a fix changes the source of truth`);
      const k = JSON.stringify(e);
      if (!seen.has(k)) { seen.add(k); edits.push(e); }
    }
  }
  const byFile = new Map();
  for (const e of edits.filter((x) => x.file)) {
    if (!byFile.has(e.file)) byFile.set(e.file, []);
    byFile.get(e.file).push(e);
  }
  for (const [file, list] of byFile) {
    let text = readFileSync(join(root, file), 'utf8');
    // Columns count from after a byte order mark, as the checks read the file.
    const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
    text = text.slice(bom.length);
    const lineStarts = [0];
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
    const spans = list.map((e) => {
      const start = lineStarts[e.line - 1];
      const end = e.line < lineStarts.length ? lineStarts[e.line] - 1 : text.length;
      // The column falls on its line (or just after it); a replacement may run on over later lines.
      if (start === undefined || e.column - 1 > end - start || start + e.column - 1 + e.length > text.length) throw new Error(`fix: ${file}:${e.line}:${e.column} (+${e.length}) is outside the file`);
      return { e, at: start + e.column - 1 };
    }).sort((a, b) => b.at - a.at);
    for (let i = 1; i < spans.length; i++) if (spans[i].at + spans[i].e.length > spans[i - 1].at) throw new Error(`fix: overlapping edits in ${file}`);
    for (const { e, at } of spans) text = text.slice(0, at) + e.replace + text.slice(at + e.length);
    writeFileSync(join(root, file), bom + text);
  }
  for (const e of edits.filter((x) => x.create)) {
    if (existsSync(join(root, e.create))) throw new Error(`fix: ${e.create} already exists; a create edit makes a new file`);
    mkdirSync(dirname(join(root, e.create)), { recursive: true });
    writeFileSync(join(root, e.create), e.content, { flag: 'wx' });
  }
  for (const e of edits.filter((x) => x.remove)) rmSync(join(root, e.remove));
}
