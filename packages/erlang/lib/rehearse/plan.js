// What the database says of a query: which tables it reads from end to end, and
// what an index would have to hold for it not to. Runs inside the app, and
// gives only names, row counts and expressions the app's own SQL is made of.

const NAME = /^(?:"((?:[^"]|"")+)"|([a-z_][\w$]*))$/;

// Splits at a word or an operator that stands outside brackets and quotes.
function split(text, re) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"') { const end = text.indexOf(c, i + 1); if (end < 0) break; i = end; continue; }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (!depth) { re.lastIndex = i; const m = re.exec(text); if (m) { out.push(text.slice(from, i), m[0]); i += m[0].length - 1; from = i + 1; } }
  }
  out.push(text.slice(from));
  return out;
}
const wrapped = (t) => { if (!t.startsWith('(')) return false; let depth = 0; for (let i = 0; i < t.length; i++) { const c = t[i]; if (c === "'" || c === '"') { i = t.indexOf(c, i + 1); if (i < 0) return false; } else if (c === '(') depth++; else if (c === ')' && !--depth) return i === t.length - 1; } return false; };
const bare = (t) => { let s = t.trim(); while (wrapped(s)) s = s.slice(1, -1).trim(); return s; };

// (label)::text = $1 on a varchar column is served by an index on the column.
const uncast = (t) => { const m = /^\((.+)\)::(?:text|bpchar|character varying)$/.exec(t); return m && NAME.test(bare(m[1])) ? bare(m[1]) : t; };

// One side of a condition as an index would hold it, or null.
function side(text, alias) {
  let s = bare(text);
  if (alias) s = split(s, /[(),\s]/y).join('').replace(new RegExp(`(?<![\\w".])"?${alias.replace(/[$]/g, '\\$&')}"?\\.`, 'g'), '');
  s = uncast(s);
  if (NAME.test(s)) return { column: s };
  // Of another table, a value, a subquery, or what an index cannot hold.
  if (/\$\d|SubPlan|InitPlan|\b(?:now|random|current_\w+)\b/i.test(s) || !/^[a-z_][\w.]*\(/.test(s)) return null;
  return { expression: s };
}

export function wants(filter, alias = null) {
  const conds = split(bare(filter), /\bAND\b/y).filter((c) => c !== 'AND').map(bare);
  if (conds.some((c) => split(c, /\bOR\b/y).length > 1)) return null;
  const same = [];
  const range = [];
  for (const c of conds) {
    const parts = split(c, /(?:<=|>=|<>|!=|~~\*?|!~~\*?|=|<|>|~)(?=\s)/y);
    if (parts.length !== 3 || !/^(?:=|<|>|<=|>=)$/.test(parts[1])) continue;
    const key = side(parts[0], alias);
    const other = parts[2].trim();
    // Of two columns of the same row no index helps.
    if (!key || side(other, alias)?.column) continue;
    (parts[1] === '=' ? same : range).push(key);
  }
  const keys = same.length ? [...same, ...range.slice(0, 1)] : range.slice(0, 1);
  return keys.length ? keys : null;
}

const textOf = (k) => k.column ?? `(${k.expression})`;
export const indexText = (table, keys) => {
  const plain = (s) => s.replace(/"/g, '').replace(/\W+/g, '_');
  const names = keys.map((k) => plain(k.column ?? `${/\b(?!text\b)([a-z_]\w*)\b(?!\s*\()/.exec(k.expression.replace(/'[^']*'(?:::\w+)?/g, ''))?.[1] ?? 'value'}_${/^\w+/.exec(k.expression)[0]}`));
  const name = `${plain(table)}_${names.join('_')}`.slice(0, 58);
  return { name: `${name}_idx`, sql: `create index ${name}_idx on ${table} (${keys.map(textOf).join(', ')});` };
};

// Each table read from end to end, with the condition it was read for: its own
// filter, or the join it is one side of.
export function scans(plan) {
  const out = [];
  const walk = (n, join) => {
    const cond = n['Hash Cond'] ?? n['Join Filter'] ?? n['Merge Cond'] ?? null;
    if (n['Node Type'] === 'Seq Scan' && n['Relation Name']) out.push({ table: n['Relation Name'], alias: n.Alias ?? null, filter: n.Filter ?? null, keeps: n['Plan Rows'], join });
    const here = cond ? { cond, rows: n['Plan Rows'] } : /Join|Loop/.test(n['Node Type']) ? null : join;
    for (const k of n.Plans ?? []) walk(k, here);
  };
  walk(plan, null);
  return out;
}

// The column of this table a join is made by.
export function joined(cond, alias) {
  const parts = split(bare(cond), /=(?=\s)/y);
  if (parts.length !== 3) return null;
  for (const p of [parts[0], parts[2]]) { const m = /^"?([\w$]+)"?\.("?[\w$]+"?)$/.exec(bare(p)); if (m && m[1] === alias) return [{ column: m[2] }]; }
  return null;
}

// Read rightly from end to end: a small table, or a condition many rows pass.
// Both limits are chosen and not measured; the second climb is what tells.
export const FEW = 1000;
export const TENTH = 0.1;

// ask(sql) gives rows. Statements that write are planned and not run.
export async function planOf(text, ask) {
  if (!/^\s*(?:select|insert|update|delete|with)\b/i.test(text) || /;\s*\S/.test(text)) return { why: 'it is not one plain statement' };
  let plan;
  // GENERIC_PLAN plans $1 as it stands, so no value is needed or seen.
  try { plan = (await ask(`EXPLAIN (GENERIC_PLAN, FORMAT JSON) ${text}`))[0]['QUERY PLAN'][0].Plan; } catch (e) { return { why: `the database would not plan it (${String(e.code ?? 'no code')})` }; }
  const read = [];
  for (const s of scans(plan)) {
    const name = /^[a-z_][\w$]*$/.test(s.table) ? s.table : `"${s.table.replace(/"/g, '""')}"`;
    let rows;
    try { rows = Number((await ask(`select count(*) as n from ${name}`))[0].n); } catch { continue; }
    const kept = s.filter ? s.keeps : s.join?.rows ?? null;
    const keys = s.filter ? wants(s.filter, s.alias) : s.join ? joined(s.join.cond, s.alias) : null;
    read.push({ table: name, rows, keeps: kept, index: keys && kept <= Math.max(1, TENTH * rows) ? indexText(name, keys) : null });
  }
  return { read };
}
