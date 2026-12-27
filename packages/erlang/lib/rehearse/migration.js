// Where a statement goes in the app's own schema: the next number beside its
// migrations. missing-index and rls-cost each have this for themselves and
// take it from here once their branch is joined.

export function migrationFor(sqlFiles, { name, sql }) {
  const dirOf = (f) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '');
  const numbered = sqlFiles.map((f) => ({ dir: dirOf(f), n: /^(\d+)[_-]/.exec(f.slice(f.lastIndexOf('/') + 1))?.[1] })).filter((f) => f.n);
  if (!numbered.length) return null;
  const last = numbered.reduce((a, b) => (Number(b.n) >= Number(a.n) ? b : a));
  return { create: `${last.dir ? `${last.dir}/` : ''}${String(Number(last.n) + 1).padStart(last.n.length, '0')}_${name}.sql`, content: `${sql}\n` };
}
