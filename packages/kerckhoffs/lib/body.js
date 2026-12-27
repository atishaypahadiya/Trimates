// What in a handler holds the request body, as names and expressions
// (lib/js.js tokens). Shared by the input checks (INP-01 to INP-03).
//
// Sources: req.body (req being the handler's first parameter), await
// req.json() and await req.formData() (fetch-style handlers), and
// Object.fromEntries(new FormData(...)) (a whole form, in client code).
// Bindings, in the same body: const x = <source> (x is the whole body);
// const x = <source>.field, or Number(<source>.field) (x is that field);
// const { a, b: c, ...rest } = <source> (a and c are fields a and b, rest
// is the body minus a block-list, which is still the client's choice of
// fields); and <source>.field read directly.
// A value passed through a call first (schema.parse(req.body), clean(req.body))
// is kept in through, with the call: whether it drops the fields it does not
// know is for the reader to find out. Aliases of aliases are not followed.

import { closing, isName, isPunct } from './js.js';

// Conversions that keep a value the client's: Number(req.body.quantity).
const CONVERT = ['String', 'Number', 'parseInt', 'parseFloat', 'BigInt', 'Boolean'];

// The index after a body source starting at i, or -1.
function sourceEnd(tokens, i, req) {
  // req.body (not req.body.x: that is a field, handled by the caller)
  if (req && isName(tokens[i], req) && isPunct(tokens[i + 1], '.') && isName(tokens[i + 2], 'body') && !isPunct(tokens[i - 1], '.')) return i + 3;
  // await req.json() / await request.formData()
  if (isName(tokens[i], 'await') && tokens[i + 1]?.type === 'name' && (tokens[i + 1].value === req || /^(?:req|request)$/.test(tokens[i + 1].value)) && isPunct(tokens[i + 2], '.') && isName(tokens[i + 3], ['json', 'formData']) && isPunct(tokens[i + 4], '(') && isPunct(tokens[i + 5], ')')) return i + 6;
  // Object.fromEntries(new FormData(...))
  if (isName(tokens[i], 'Object') && isName(tokens[i + 2], 'fromEntries') && isPunct(tokens[i + 3], '(') && isName(tokens[i + 4], 'new') && isName(tokens[i + 5], 'FormData')) {
    const close = closing(tokens, i + 3);
    return close > 0 ? close + 1 : -1;
  }
  return -1;
}

// The body in tokens from..to: { wholes, fields, direct }.
//   wholes: Map name -> { line, column, rest } (rest: a ...rest binding)
//   fields: Map local name -> { field, line, column }
//   direct: [{ field, at }] for <source>.field reads
//   through: Map name -> { line, column, at }, at being the call's name
export function bodyIn(tokens, from, to, req) {
  const wholes = new Map();
  const fields = new Map();
  const direct = [];
  const through = new Map();
  for (let i = from; i <= to; i++) {
    const call = isPunct(tokens[i], '(') && tokens[i - 1]?.type === 'name' ? i - 1 : -1;
    if (call >= 0 && (sourceEnd(tokens, i + 1, req) === closing(tokens, i) || tokens[i + 1]?.type === 'name' && wholes.has(tokens[i + 1].value) && closing(tokens, i) === i + 2)) {
      let k = call;
      for (; k > from && tokens[k].line >= tokens[call].line - 12; k--) if (isPunct(tokens[k], '=') || isPunct(tokens[k], ';')) break;
      const after = tokens[closing(tokens, i) + 1];
      if (isPunct(tokens[k], '=') && !isPunct(after, '.') && !isPunct(after, '?.')) {
        const name = tokens[k - 1]?.type === 'name' && isName(tokens[k - 2], ['const', 'let', 'var']) ? k - 1 : isPunct(tokens[k - 1], '}') && isName(tokens[k - 2], 'data') ? k - 2 : -1;
        if (name >= 0) through.set(tokens[name].value, { line: tokens[name].line, column: tokens[name].column, at: call, start: k + 1, data: isName(tokens[call], ['safeParse', 'safeParseAsync']) && !isPunct(tokens[k - 1], '}') });
      }
    }
    const end = sourceEnd(tokens, i, req);
    if (end < 0) continue;
    // A direct field read: req.body.total, (await req.json()).total
    if (isPunct(tokens[end], '.') && tokens[end + 1]?.type === 'name') {
      direct.push({ field: tokens[end + 1].value, at: i });
      // const x = req.body.total; const x = Number(req.body.total): x is
      // that field (a conversion keeps it the client's value).
      const conv = isPunct(tokens[i - 1], '(') && isName(tokens[i - 2], CONVERT) && isPunct(tokens[end + 2], ')') ? 1 : 0;
      const eq = i - 1 - conv * 2;
      const after = end + 2 + conv;
      if (isPunct(tokens[eq], '=') && tokens[eq - 1]?.type === 'name' && isName(tokens[eq - 2], ['const', 'let', 'var']) && (isPunct(tokens[after], ';') || tokens[after]?.line !== tokens[end + 1].line)) {
        fields.set(tokens[eq - 1].value, { field: tokens[end + 1].value, line: tokens[end + 1].line, column: tokens[end + 1].column });
      }
      continue;
    }
    if (!isPunct(tokens[i - 1], '=')) continue;
    // const x = <source>
    if (tokens[i - 2]?.type === 'name' && isName(tokens[i - 3], ['const', 'let', 'var'])) {
      wholes.set(tokens[i - 2].value, { line: tokens[i - 3].line, column: tokens[i - 3].column, rest: false });
      continue;
    }
    // const { a, b: c, ...rest } = <source>
    if (isPunct(tokens[i - 2], '}')) {
      let k = i - 2;
      let depth = 0;
      for (; k >= from; k--) { if (isPunct(tokens[k], '}')) depth++; else if (isPunct(tokens[k], '{') && --depth === 0) break; }
      for (let q = k + 1; q < i - 2; q++) {
        const t = tokens[q];
        if (isPunct(t, '...') && tokens[q + 1]?.type === 'name') { wholes.set(tokens[q + 1].value, { line: t.line, column: t.column, rest: true }); q++; continue; }
        if (t.type !== 'name' || isPunct(tokens[q - 1], ':') || isPunct(tokens[q - 1], '=')) continue;
        const local = isPunct(tokens[q + 1], ':') && tokens[q + 2]?.type === 'name' ? tokens[q + 2].value : t.value;
        fields.set(local, { field: t.value, line: t.line, column: t.column });
      }
    }
  }
  return { wholes, fields, direct, through };
}

// Keys whose value is a row, and not one column of it: { data: body }.
const ROW = /^(?:data|values?|set|\$set|\$setOnInsert|create|createMany|update|updateMany|attributes|fields|docs?|documents?|records?|rows?|payload|input|changes|body|objects?|defaults|item|Item|insert)$/;

// Whether tokens a..b (an argument) are the whole body: a whole name or
// the source itself, bare, spread into an object, or the row a key like data
// names. { profile: body } may be one column or a whole row (one: its key), and
// { where: { id: body } } only picks what is written (picks).
const PICKS = /^(?:where|filter|select|include|orderBy|omit)$/;
function picks(tokens, a, i) {
  for (let k = i, deep = 0; k > a; k--) {
    if (isPunct(tokens[k], '}') || isPunct(tokens[k], ')') || isPunct(tokens[k], ']')) deep++;
    else if (isPunct(tokens[k], '{') || isPunct(tokens[k], '(') || isPunct(tokens[k], '[')) { if (deep) deep--; else if (isPunct(tokens[k - 1], ':') && PICKS.test(tokens[k - 2]?.value ?? '')) return true; }
  }
  return PICKS.test(tokens[a]?.value ?? '') && isPunct(tokens[a + 1], ':');
}

export function wholeBodyAt(tokens, a, b, body, req) {
  let less = null;
  let passed = null;
  for (let i = a; i <= b; i++) {
    const t = tokens[i];
    const spread = isPunct(tokens[i - 1], '...');
    const bare = i === a && (i === b || sourceEnd(tokens, i, req) === b + 1);
    const keyed = isPunct(tokens[i - 1], ':') && ['name', 'str'].includes(tokens[i - 2]?.type);
    const row = keyed && ROW.test(tokens[i - 2].value) && !picks(tokens, a, i);
    const by = t.type === 'name' && !isPunct(tokens[i - 1], '.') ? body.through?.get(t.value) : null;
    if (by && (spread || i === a && (i === b || i + 2 === b) || row)) {
      const data = isPunct(tokens[i + 1], '.') && isName(tokens[i + 2], 'data');
      if (by.data ? data : !isPunct(tokens[i + 1], '.') && !isPunct(tokens[i + 1], '(')) passed ??= { at: i, name: t.value, rest: false, by };
    }
    const lower = (hit) => { less = less && !less.picks ? less : { ...hit, ...(picks(tokens, a, i) ? { picks: true } : { one: tokens[i - 2].value }) }; };
    if (t.type === 'name' && body.wholes.has(t.value) && !isPunct(tokens[i - 1], '.') && !isPunct(tokens[i + 1], '.') && !isPunct(tokens[i + 1], '(') && (spread || bare || keyed)) { const hit = { at: i, name: t.value, rest: body.wholes.get(t.value).rest }; if (spread || bare || row) return hit; lower(hit); }
    const end = sourceEnd(tokens, i, req);
    if (end > 0 && !isPunct(tokens[end], '.') && (spread || bare || keyed)) { const hit = { at: i, name: null, rest: false }; if (spread || bare || row) return hit; lower(hit); }
  }
  return passed ?? less;
}
