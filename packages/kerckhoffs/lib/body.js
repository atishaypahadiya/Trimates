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
// A value passed through a schema first (schema.parse(req.body),
// validate(req.body)) is not the body: validators return the fields they
// allow. Aliases of aliases, and the body passed to a helper, are not
// followed.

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
export function bodyIn(tokens, from, to, req) {
  const wholes = new Map();
  const fields = new Map();
  const direct = [];
  for (let i = from; i <= to; i++) {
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
  return { wholes, fields, direct };
}

// Keys whose value is a row, and not one column of it: { data: body }.
const ROW = /^(?:data|values?|set|\$set|\$setOnInsert|create|createMany|update|updateMany|attributes|fields|docs?|documents?|records?|rows?|payload|input|changes|body|objects?|defaults|item|Item|insert)$/;

// Whether tokens a..b (an argument) are the whole body: a whole name or
// the source itself, bare, spread into an object, or the row a key like data
// names. { where: { id: body } } and { note: body } hold it as one value.
export function wholeBodyAt(tokens, a, b, body, req) {
  for (let i = a; i <= b; i++) {
    const t = tokens[i];
    const spread = isPunct(tokens[i - 1], '...');
    const bare = i === a && (i === b || sourceEnd(tokens, i, req) === b + 1);
    const row = isPunct(tokens[i - 1], ':') && ROW.test(tokens[i - 2]?.value ?? '');
    if (t.type === 'name' && body.wholes.has(t.value) && !isPunct(tokens[i - 1], '.') && !isPunct(tokens[i + 1], '.') && !isPunct(tokens[i + 1], '(') && (spread || bare || row)) return { at: i, name: t.value, rest: body.wholes.get(t.value).rest };
    const end = sourceEnd(tokens, i, req);
    if (end > 0 && !isPunct(tokens[end], '.') && (spread || bare || row)) return { at: i, name: null, rest: false };
  }
  return null;
}
