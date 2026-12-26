// Whether anything in the project adds to what a limit counts: a row to the
// table, a change to the column. Asked of the text of every file, since a
// queue's consumer or a job may do it where no route goes. Only a clear no is
// used, so what looks at all like a write is taken for one.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../env.js';
import { decode } from '../isolate.js';

const FILES = /\.(?:[cm]?[jt]sx?|sql|py|rb|go|php|vue|svelte)$/;
const TESTS = /(?:^|\/)(?:tests?|__tests__|spec)\/|\.(?:test|spec)\.\w+$/;
const bare = (s) => s.toLowerCase().replace(/[_"'`[\]]/g, '');
// What a column is declared as, or put back to.
const TYPES = '(?:null|undefined|0|false|integer|int|bigint|smallint|serial|numeric|decimal|real|double|text|varchar|char|timestamp|timestamptz|date|datetime|boolean|bool|jsonb?|uuid|type)\\b(?!\\.)|(?:number|string)\\b(?!\\()|[zvts]\\.\\w+\\(|\\{\\s*type\\b|column|generated';

export function adder(root) {
  let texts = null;
  const read = () => texts ??= walk(root, (n) => FILES.test(n)).filter((f) => !TESTS.test(f) && !/\.d\.[cm]?ts$/.test(f)).map((f) => { try { return bare(decode(readFileSync(join(root, f)))); } catch { return null; } });
  const known = new Map();
  // Whether what a class of the project does in a method of this name counts at
  // all: false only where the class is here and nothing in it adds.
  const counts = (method) => {
    const key = `.${method}`;
    const m = safe(bare(method));
    const own = () => read().flatMap((t) => (t === null ? [null] : [...t.matchAll(/\bclass\s+\w[^{]*\{[\s\S]*?\n\}/g)].map((q) => q[0]).filter((q) => new RegExp(`\\n\\s*(?:async\\s+|public\\s+)*${m}\\s*(?:<[^>]*>)?\\(`).test(q))));
    if (!known.has(key)) { const all = own(); known.set(key, !all.length || all.some((q) => q === null || /\+\+|--|[-+]=|[-+]\s*1\b|\b(?:push|unshift|concat|add|insert|incr\w*|decr\w*|consume|limit)\b|\.\.\.|\bextends\s+(?!durableobject)/.test(q))); }
    return known.get(key);
  };
  return Object.assign((table, column = null) => {
    const key = `${table} ${column}`;
    if (!known.has(key)) known.set(key, !table ? raises(read(), bare(column)) : column ? changes(read(), bare(column)) : grows(read(), bare(table)));
    return known.get(key);
  }, { counts });
}

const safe = (s) => s.replace(/[^\w]/g, '\\W');
// A file that could not be read may hold the write.
const some = (texts, f) => texts.some((t) => t === null || f(t));

function grows(texts, table) {
  const names = new Set([table, table.replace(/s$/, ''), table.replace(/ies$/, 'y')].map(safe));
  // const requests = pgTable('ai_requests', ...)
  for (const t of texts) for (const m of (t ?? '').matchAll(new RegExp(`(\\w+)\\s*=\\s*[\\w.]*(?:table|collection|model|define)\\w*(?:<[^>]*>)?\\(\\s*${safe(table)}\\b`, 'g'))) names.add(m[1]);
  // const failures = data.getRepository(FailedLogin), repo: Repository<FailedLogin>
  for (const t of texts) for (const m of (t ?? '').matchAll(new RegExp(`(\\w+)\\s*(?:=[^;\\n]*\\(|:\\s*[\\w.]*<)\\s*(?:\\w+\\.)*(?:${[...names].join('|')})\\s*[,)>]`, 'g'))) names.add(m[1]);
  const any = `(?:${[...names].join('|')})s?`;
  const re = new RegExp(`\\b(?:insert|insert\\s+(?:or\\s+\\w+\\s+)?into|insertinto|into|update|updatetable|upsert|save|replace|persist|add|copy)\\s*(?:<[^>]*>)?\\(?\\s*(?:\\w+\\.)*${any}\\b|\\b${any}\\s*\\.\\s*(?:create|insert|upsert|update|add|push|save|increment|set|put|append|bulk|findoneandupdate|findorcreate)\\w*\\s*(?:<[^>]*>)?\\(|\\b(?:from|collection|table|model|getrepository|repository|doc|ref)\\s*(?:<[^>]*>)?\\(\\s*(?:\\w+\\.)*${any}\\s*[,)]\\)?\\s*(?:\\.\\s*doc\\([^)]*\\)\\s*)?\\.\\s*(?:insert|upsert|update|add|create|set|put|save)|\\bnew\\s+${any}\\s*\\(|\\b(?:log|record|track|save|add|store)${any}\\b`);
  return some(texts, (t) => re.test(t));
}

// A number kept in memory, by a name of its own: row.n++, { n: row.n + 1 }, or
// n itself raised and put back. Decreased, it counts as well.
function raises(texts, name) {
  const c = safe(name);
  const re = new RegExp(`\\b${c}\\s*(?:[+-]=|\\+\\+|--)|(?:\\+\\+|--)[\\w.!?]*\\b${c}\\b|\\b${c}\\s*(?::|=(?![=>]))[^;,}\\n]*[+-]|\\b${c}\\s*(?::|=(?![=>]))\\s*(?:[a-z_$][\\w$.]*|math\\.\\w+)\\s*\\(|[{,]\\s*${c}\\s*[,}]`);
  return some(texts, (t) => re.test(t));
}

function changes(texts, column) {
  const c = safe(column);
  // attempts: codes.attempts only reads it.
  const re = new RegExp(`\\b${c}\\s*\\??:(?!\\s*(?:${TYPES}))(?!\\s*(?:\\w+\\??!?\\.)+${c}\\b\\s*(?:[,})\\n;]|$))|\\b${c}\\s*(?:=(?![=>])(?!\\s*(?:\\w+\\.)?${c}\\b(?!\\s*[-+*/(]))|[+*/-]=|\\+\\+|--)|(?:\\+\\+|--)[\\w.]*${c}\\b|\\b(?:increment|decrement|inc|incr|hincrby|incrementcolumn)\\b[^;]{0,120}\\b${c}\\b|[{,]\\s*${c}\\s*[,}](?!\\s*(?:=|from))|\\.set\\(\\s*${c}\\b|\\bvirtual\\(\\s*${c}\\b|\\bget\\s+${c}\\b|\\brpc\\(\\s*\\w*(?:inc|use|count|log|track|record|consume|spend)`);
  return some(texts, (t) => re.test(t));
}
