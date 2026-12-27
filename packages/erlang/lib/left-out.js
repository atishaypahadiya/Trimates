// The whole pieces of a project a scan did not read or could not judge. They
// are no findings: a folder nobody read holds no known problem. But a report
// that says nothing of them reads as an all-clear, so each kind is said once,
// with how many places there are and the first three (report.erlang.notJudged,
// and a line before the last the command prints).

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ts, relOf, position } from './program.js';
import { unwrap } from './resolve.js';

const SHOWN = 3;
const WHAT = {
  folder: () => 'folders with the name of build output that hold source files and that .gitignore does not name were not read',
  'file-type': () => 'files of a kind no check reads (.vue, .svelte, .astro)',
  'no-handler': () => 'places no request was seen to run: a job, a script, or a handler Erlang did not find (name it under handlers in erlang.config.json)',
  client: () => 'queries of a database client that could not be followed to where it is made',
  package: (names) => `imports of packages Erlang does not read (${names.join(', ')}), so what they ask or serve was not judged`,
};

let seen = new Map();
export const start = () => { seen = new Map(); };

export function leftOut(kind, at, name = null) {
  const place = typeof at === 'string' ? at : `${relOf(at.getSourceFile().fileName)}:${position(at).line}`;
  if (!seen.has(kind)) seen.set(kind, new Map());
  seen.get(kind).set(place, name);
}

const inOrder = (a, b) => { const [x, y] = [a, b].map((p) => /^(.*?)(?::(\d+))?$/.exec(p)); return x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : Number(x[2] ?? 0) - Number(y[2] ?? 0); };
export const taken = () => Object.keys(WHAT).filter((k) => seen.has(k)).map((kind) => {
  const places = [...seen.get(kind).keys()].sort(inOrder);
  return { kind, what: WHAT[kind]([...new Set(seen.get(kind).values())].sort()), count: places.length, places: places.slice(0, SHOWN) };
});
export const sentence = (list) => `Not judged: ${list.map((x) => `${x.count} ${x.what}: ${x.places.join(', ')}${x.count > x.places.length ? ` and ${x.count - x.places.length} more` : ''}`).join('; ')}.`;

// The names people also give folders of their own. The others in OUTPUT_DIRS
// (node_modules, .next) belong to a tool.
const ALSO_A_WORD = new Set(['dist', 'build', 'out', 'coverage']);
const HOLDS_SOURCE = 2000;

// Whether .gitignore, here or in a folder above, names this folder.
function ignored(root, rel) {
  const parts = rel.split('/');
  for (let i = 0; i < parts.length; i++) {
    const at = join(root, ...parts.slice(0, i), '.gitignore');
    if (!existsSync(at)) continue;
    const below = parts.slice(i).join('/');
    let text;
    try { text = readFileSync(at, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      const p = line.trim().replace(/\/\*{0,2}$/, '').replace(/^\*\*\//, '');
      if (!p || /^[#!]/.test(p)) continue;
      if (p.includes('/') ? p.replace(/^\//, '') === below : p === parts.at(-1)) return true;
    }
  }
  return false;
}

export function unreadFolder(root, rel, isSource) {
  if (!ALSO_A_WORD.has(rel.split('/').at(-1)) || ignored(root, rel)) return;
  let left = HOLDS_SOURCE;
  const holds = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return false; }
    return entries.some((e) => left-- > 0 && (e.isFile() ? isSource(e.name) : e.isDirectory() && e.name !== 'node_modules' && holds(join(dir, e.name))));
  };
  if (holds(join(root, rel))) leftOut('folder', rel);
}

export const UNREAD_KIND = /\.(?:vue|svelte|astro)$/;

const STORES = /^(?:mongoose|mongodb|mysql2?(?:\/promise)?|postgres|knex|kysely|typeorm|sequelize|sequelize-typescript|objection|@mikro-orm\/.+|better-sqlite3|sqlite3?|@libsql\/client.*|@neondatabase\/serverless|@planetscale\/database|bun:sqlite|node:sqlite|firebase-admin(?:\/firestore)?|@aws-sdk\/(?:client|lib)-dynamodb)$/;
const SERVERS = /^(?:koa|@koa\/router|koa-router|@nestjs\/common|@hapi\/hapi|restify|elysia|h3|@trpc\/server|polka|@feathersjs\/feathers|graphql-yoga|@apollo\/server)$/;
// Drizzle and Prisma's adapters send the queries Erlang reads through these.
const THROUGH = /^(?:drizzle-orm|@prisma\/adapter)/;

export function unreadPackages(sf) {
  const named = [];
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && !st.importClause?.isTypeOnly && ts.isStringLiteralLike(st.moduleSpecifier)) named.push([st, st.moduleSpecifier.text]);
    else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) {
      const c = unwrap(d.initializer);
      if (c && ts.isCallExpression(c) && ts.isIdentifier(c.expression) && c.expression.text === 'require' && c.arguments[0] && ts.isStringLiteralLike(c.arguments[0])) named.push([st, c.arguments[0].text]);
    }
  }
  const driver = named.some(([, m]) => THROUGH.test(m));
  for (const [st, m] of named) if (SERVERS.test(m) || STORES.test(m) && !driver) leftOut('package', st, m);
}
