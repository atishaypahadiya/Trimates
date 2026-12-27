// Injection (INJ-01 to INJ-05), static. Five checks over the project's own
// code (tests, fixtures, examples and build output aside):
//   sql-concat         INJ-01  a query call (query, execute, raw,
//                              $queryRawUnsafe, $executeRawUnsafe, unsafe,
//                              any, one, none, many, oneOrNone) whose SQL is
//                              a template with a hole, or a string joined
//                              with +, where a hole is not safe (below)
//   shell-exec         INJ-02  exec / execSync, or spawn / execFile with
//                              shell: true, given a command built with a
//                              hole that is not safe; execaCommand alike
//   html-sink          INJ-03  innerHTML / outerHTML assigned, or
//                              insertAdjacentHTML, document.write,
//                              dangerouslySetInnerHTML, v-html, {@html}
//                              given anything but a literal, unsanitised
//   unsafe-url-scheme  INJ-04  an href on a link or form (JSX, Vue,
//                              Svelte), .href =, window.open or location
//                              built from a value
//                              named for a URL a user supplies (website,
//                              url, link, homepage, redirect, returnTo,
//                              next, callback), with no scheme check; and
//                              res.redirect to a value from the request
//                              with no same-site check
//   dynamic-eval       INJ-05  eval, new Function, Function, setTimeout or
//                              setInterval with a string (not a function
//                              written in place), vm.runIn*Context
//                              and new vm.Script given anything but a
//                              literal
//   postgrest-filter   INJ-01  in a file that uses Supabase: .or() given
//                              a filter string built with a hole that is
//                              not safe, or .filter() and .not() given an
//                              operator or value built so, which supabase-js
//                              passes to PostgREST as written [S119][S120]; and
//                              .match() given the request's whole body,
//                              query or params, so the caller picks the
//                              columns. .textSearch() takes a value, not
//                              filter syntax, and is not judged.
// A hole is safe when it can only be a value the code fixed: a literal, a
// name bound to a literal in the file, an UPPER_CASE constant or a lookup
// in one (an allow-list), .length, a ternary of those, or placeholders
// being built ('$' + (i + 1), '?'). Anything else may carry input; the
// rule is to never build the query, command or code from it.
// A sanitiser is a call named for one (DOMPurify.sanitize, sanitizeHtml,
// sanitize, purify, escapeHtml, xss); a scheme check is a call named for
// one (safeUrl, sanitizeUrl, isSafeUrl, validUrl, allowedUrl) around the
// value, or a test of its protocol in the file (.protocol compared,
// /^https?:/ tested, startsWith('https:') or 'http').

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { tokenize, isName, isPunct, closing, parts } from '../lib/js.js';
import { routesIn } from '../lib/routes.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECKS = ['sql-concat', 'shell-exec', 'html-sink', 'unsafe-url-scheme', 'dynamic-eval', 'postgrest-filter'];
const META = {
  'sql-concat': { rule: 'INJ-01', cwe: ['CWE-89'], asvs: ['v5.0.0-1.2.4'], top10: ['A05:2025'] },
  'shell-exec': { rule: 'INJ-02', cwe: ['CWE-78'], asvs: ['v5.0.0-1.2.5'], top10: ['A05:2025'] },
  'html-sink': { rule: 'INJ-03', cwe: ['CWE-79'], asvs: ['v5.0.0-3.2.2', 'v5.0.0-1.3.1'], top10: ['A05:2025'] },
  'unsafe-url-scheme': { rule: 'INJ-04', cwe: ['CWE-79', 'CWE-601'], asvs: ['v5.0.0-1.2.2'], top10: ['A05:2025', 'A01:2025'] },
  'dynamic-eval': { rule: 'INJ-05', cwe: ['CWE-94', 'CWE-95'], asvs: ['v5.0.0-1.3.2'], top10: ['A05:2025'] },
  'postgrest-filter': { rule: 'INJ-01', cwe: ['CWE-943'], asvs: ['v5.0.0-1.2.4'], top10: ['A05:2025'] },
};
const WHOLE_REQUEST = /^(?:req|request|ctx\.request|ctx|event)\.(?:body|query|params)$/;
const TOKEN_CODE = /\.(?:[cm]?js|ts|jsx|tsx)$/;
const TEXT_CODE = /\.(?:[cm]?js|ts|jsx|tsx|vue|svelte|html?)$/;
const TESTY = /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|\.d\.ts$/i;
const SQL_CALL = /^(?:query|execute|exec|raw|unsafe|\$queryRawUnsafe|\$executeRawUnsafe|any|one|none|many|oneOrNone|manyOrNone|result)$/;
const SQL_TEXT = /^\s*(?:select|insert|update|delete|with|merge|create|alter|drop|truncate|call)\b|\b(?:from|where|values|set|order by|limit)\b/i;
const SANITIZER = /\b(?:DOMPurify\.sanitize|sanitizeHtml|sanitize|purify|escapeHtml|escapeHTML|escape|xss|filterXSS)\s*\(/;
const URL_CHECKER = /\b(?:safeUrl|sanitizeUrl|isSafeUrl|safeHref|validUrl|isValidUrl|allowedUrl|cleanUrl|sanitizeHref)\s*\(/;
// The elements whose href, action or formaction is followed, where a javascript: address runs; and any component
// (Link, ui.Anchor, or a kebab-case one such as router-link or v-btn), which passes it on to one. <image>, <use>
// and <link> only load or draw it.
const FOLLOWED = new Set(['a', 'area', 'base', 'form', 'button', 'input']);

// The name of the tag an attribute at index sits in, or undefined when it is not inside one.
export function elementAt(text, index) {
  let depth = 0;
  for (let i = index - 1; i >= 0 && i >= index - 4000; i--) {
    const ch = text[i];
    if (ch === '}') depth++;
    else if (ch === '{') { if (depth) depth--; else return undefined; }
    else if (depth) continue;
    else if (ch === '"' || ch === "'") { const open = text.lastIndexOf(ch, i - 1); if (open < 0) return undefined; i = open; }
    else if (ch === '>') return undefined;
    else if (ch === '<') return /^<([A-Za-z][\w.:-]*)/.exec(text.slice(i, i + 80))?.[1];
  }
  return undefined;
}
export const followed = (tag) => tag === undefined || FOLLOWED.has(tag.toLowerCase().replace(/^svg:/, '')) || /^[A-Z]/.test(tag) || /[.-]/.test(tag);

const URL_NAME = /(?:website|homepage|url|link|redirect|returnTo|return_to|next|callback|target)$/i;

// The literal bindings of a file: const NAME = 'x' | 1 | `x`.
function literalNames(tokens) {
  const out = new Set();
  for (let i = 0; i + 3 < tokens.length; i++) {
    if (!isName(tokens[i], ['const', 'let', 'var']) || tokens[i + 1]?.type !== 'name' || !isPunct(tokens[i + 2], '=')) continue;
    const v = tokens[i + 3];
    if ((v.type === 'str' || v.type === 'num' || (v.type === 'tpl' && !v.holes.length)) && (isPunct(tokens[i + 4], ';') || isPunct(tokens[i + 4], ',') || tokens[i + 4]?.line !== v.line)) out.add(tokens[i + 1].value);
  }
  return out;
}

// Whether a hole's tokens can only be a value the code fixed.
function safeHole(h, literals) {
  if (!h.length) return true;
  if (h.some((t) => t.type === 'str' && (t.value === '$' || t.value === '?')) || h.some((t) => t.type === 'tpl' && /^\$/.test(t.value))) return true; // placeholders
  for (let k = 0; k < h.length; k++) {
    const t = h[k];
    if (t.type === 'num' || t.type === 'str' || (t.type === 'tpl' && !t.holes.length)) continue;
    if (t.type === 'punct' && ['?', ':', '??', '||', '(', ')', '[', ']', '+', '-', '*', '.', '?.', '===', '!==', '==', '!=', '>', '<', '>=', '<=', '!', '&&'].includes(t.value)) continue;
    if (t.type === 'name') {
      if (literals.has(t.value) || /^[A-Z][A-Z0-9_]*$/.test(t.value) || ['true', 'false', 'null', 'undefined', 'length'].includes(t.value)) continue;
      // A key inside an allow-list lookup: UPPER[...anything...].
      let depth = 0;
      let inside = false;
      for (let q = k - 1; q >= 0; q--) {
        if (isPunct(h[q], ']')) depth++;
        else if (isPunct(h[q], '[')) { if (depth === 0) { inside = h[q - 1]?.type === 'name' && /^[A-Z][A-Z0-9_]*$/.test(h[q - 1].value); break; } depth--; }
      }
      if (inside) continue;
      // The test of a ternary whose branches are literals: asc ? 'asc' : 'desc'.
      if (isPunct(h[k + 1], '?') && h[k + 2] && h[k + 2].type !== 'name') continue;
      return false;
    }
    return false;
  }
  return true;
}

// Whether a call argument [a, b] is a function written in place:
// function () {}, async function () {}, x => ..., (x, y) => ..., async () => ...
function isFunctionArg(tokens, [a, b]) {
  let k = a;
  if (isName(tokens[k], 'async') && k < b) k++;
  if (isName(tokens[k], 'function')) return true;
  if (tokens[k]?.type === 'name' && isPunct(tokens[k + 1], '=>')) return true;
  if (!isPunct(tokens[k], '(')) return false;
  let depth = 0;
  for (let j = k; j <= b; j++) {
    if (tokens[j].type !== 'punct') continue;
    if (['(', '[', '{'].includes(tokens[j].value)) depth++;
    else if ([')', ']', '}'].includes(tokens[j].value) && --depth === 0) return isPunct(tokens[j + 1], '=>');
  }
  return false;
}

// Whether a call argument [a, b] is built with an unsafe hole: a template,
// or a + chain with a non-literal part. Returns the first unsafe token.
function builtFrom(tokens, [a, b], literals) {
  for (let k = a; k <= b; k++) {
    const t = tokens[k];
    if (t.type === 'tpl' && t.holes.length && !(k > a && tokens[k - 1].type === 'name')) {
      if (t.holes.some((h) => !safeHole(h, literals))) return t;
    }
  }
  if (tokens.slice(a, b + 1).some((t) => isPunct(t, '+'))) {
    const pieces = [];
    let start = a;
    let depth = 0;
    for (let k = a; k <= b + 1; k++) {
      const t = tokens[k];
      if (k <= b && t.type === 'punct' && ['(', '[', '{'].includes(t.value)) depth++;
      else if (k <= b && t.type === 'punct' && [')', ']', '}'].includes(t.value)) depth--;
      if (k === b + 1 || (depth === 0 && isPunct(t, '+'))) { pieces.push(tokens.slice(start, k)); start = k + 1; }
    }
    const bad = pieces.find((p) => !safeHole(p, literals));
    if (bad) return bad[0];
  }
  if (a === b && tokens[a].type === 'name' && !literals.has(tokens[a].value) && !/^[A-Z][A-Z0-9_]*$/.test(tokens[a].value)) return { variable: tokens[a] };
  return null;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const counts = {};
  const push = (check, file, loc, message, note, endpoints = null) => {
    const m = META[check];
    const key = `${check}|${file}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const locations = [{ file, line: loc.line, ...(loc.column ? { column: loc.column } : {}) }];
    findings.push(finding({
      specialist: 'kerckhoffs', check, severity: 'error',
      fingerprint: fingerprint(check, file, String(counts[key])),
      message, floor: 'security', detection: ['static'], rules: [m.rule],
      where: { ...(endpoints ? { endpoints } : {}), locations },
      extension: checked({ strength: 'MUST', cwe: m.cwe, asvs: m.asvs, top10: m.top10, fix: { kind: 'guided', locations, note } }, file),
    }));
  };
  const files = walk(root, (n) => TEXT_CODE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)) && !TESTY.test(f));
  for (const file of files) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    const lines = text.split('\n');
    const lineAt = (i) => text.slice(0, i).split('\n').length;
    const comment = (i) => /^\s*(?:\/\/|\*|\/\*|<!--)/.test(lines[lineAt(i) - 1] ?? '');
    // ---- Token checks ----
    if (TOKEN_CODE.test(file) && /query|exec|spawn|eval|Function|setTimeout|setInterval|runIn|Script|raw|redirect|execa|\.(?:or|filter|not|match)\s*\(/.test(text)) {
      let tokens = null;
      try { tokens = tokenize(text, { jsx: /\.[jt]sx$/.test(file) }); } catch (e) { notes.push(`${file}: not read as JavaScript (${e.message}); SQL, shell, eval and redirect sinks not judged`); }
      if (tokens) tokenChecks(file, text, tokens, push);
    }
    // ---- Text checks: HTML sinks ----
    const html = [
      [/\.(?:innerHTML|outerHTML)\s*\+?=(?!=)\s*([^;\n]+)/g, (m) => `${m[0].match(/innerHTML|outerHTML/)[0]} is set`],
      [/\.insertAdjacentHTML\s*\(\s*[^,]+,\s*([^)\n]+)/g, () => 'insertAdjacentHTML is called'],
      [/\bdocument\.write(?:ln)?\s*\(\s*([^)\n]+)/g, () => 'document.write is called'],
      [/dangerouslySetInnerHTML\s*=\s*\{\{\s*__html\s*:\s*([^}\n]+)\}\}/g, () => 'dangerouslySetInnerHTML is given'],
      [/\bv-html\s*=\s*"([^"]+)"/g, () => 'v-html renders'],
      [/\{@html\s+([^}\n]+)\}/g, () => '{@html} renders'],
    ];
    for (const [re, what] of html) for (const m of text.matchAll(re)) {
      if (comment(m.index)) continue;
      const value = m[1].trim();
      if (/^(?:'[^']*'|"[^"]*"|`[^`$]*`|\d+)$/.test(value) || SANITIZER.test(value)) continue;
      const line = lineAt(m.index);
      push('html-sink', file, { line }, `${file}:${line}: ${what(m)} ${value.length > 60 ? 'a value built in code' : value}, unsanitised. If any of it comes from a user (a review, a name, a comment) or a third party, a <script> or an onerror attribute in it runs in every visitor's session. Render it as text (textContent, or the framework's {value}); where HTML must be rendered, pass it through a maintained sanitiser such as DOMPurify.sanitize first.`,
        'Use textContent (or the framework\'s escaped interpolation) for text; where markup is required, wrap the value in DOMPurify.sanitize(...) at the sink.');
    }
    // ---- Text checks: URL schemes ----
    const checkedNames = new Set();
    for (const m of text.matchAll(/([A-Za-z_$][\w$.?]*)\s*\)?\s*\.protocol\b|\/\^https\?:?[^/]*\/[a-z]*\.test\(\s*([A-Za-z_$][\w$.?]*)|([A-Za-z_$][\w$.?]*)\s*\.startsWith\(\s*['"`]https?:/g)) checkedNames.add((m[1] ?? m[2] ?? m[3]).replace(/^new URL\(/, ''));
    for (const m of text.matchAll(/new URL\(\s*([A-Za-z_$][\w$.?]*)[^)]*\)\s*\.protocol/g)) checkedNames.add(m[1]);
    const urlSinks = [
      [/\b(?:href|xlink:href|formAction|action)\s*=\s*\{\s*([^}\n]+?)\s*\}/g, 'href', 'attribute'],
      [/:href\s*=\s*"([^"]+)"/g, 'href', 'attribute'],
      [/\.href\s*=(?!=)\s*([^;\n]+)/g, 'href'],
      [/\bwindow\.open\s*\(\s*([^,)\n]+)/g, 'window.open'],
      [/\blocation\.(?:assign|replace)\s*\(\s*([^)\n]+)\)/g, 'location'],
      [/\b(?:window\.|document\.)?location\s*=(?!=)\s*([^;\n]+)/g, 'location'],
    ];
    for (const [re, what, attribute] of urlSinks) for (const m of text.matchAll(re)) {
      if (comment(m.index)) continue;
      if (attribute && !followed(elementAt(text, m.index))) continue;
      const value = m[1].trim();
      const base = value.replace(/\?\?.*$|\|\|.*$/, '').trim();
      if (!/^[A-Za-z_$][\w$.?]*$/.test(base)) continue; // a literal, a template, a call: fixed or checked
      const last = base.split(/\??\./).pop();
      if (!URL_NAME.test(last) || /href$/i.test(last)) continue;
      if (URL_CHECKER.test(value) || checkedNames.has(base) || [...checkedNames].some((n) => n.endsWith(`.${last}`) || n === last)) continue;
      const line = lineAt(m.index);
      push('unsafe-url-scheme', file, { line }, `${file}:${line}: ${what === 'href' ? 'a link\'s href' : what} is ${base}, a URL a user supplies, with no check of its scheme. A javascript: URL there runs script in the visitor's session when the link is followed (React renders it as written), and a data: URL can show a forged page. Allow https: (and http: or mailto: where needed) and nothing else.`,
        `Parse the value with new URL() and render it only when its protocol is 'https:' or 'http:' (otherwise render no link), in one helper such as safeUrl(${base}) used at every link.`);
    }
  });
  return { findings, run: { notes }, incomplete: gaps };
}

function tokenChecks(file, text, tokens, push) {
  const literals = literalNames(tokens);
  const imported = (re) => re.test(text);
  const childProcess = imported(/['"](?:node:)?child_process['"]/);
  const vmImported = imported(/['"](?:node:)?vm['"]/);
  const supabase = imported(/['"]@supabase\//);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(')) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    const args = parts(tokens, i + 1, close);
    if (!args.length) continue;
    const dotted = isPunct(tokens[i - 1], '.') || isPunct(tokens[i - 1], '?.');
    const owner = dotted ? tokens[i - 2] : null;
    const at = { line: t.line, column: t.column };
    // SQL
    if (dotted && SQL_CALL.test(t.value)) {
      const [a, b] = args[0];
      const first = tokens[a];
      const sqlish = (first.type === 'tpl' && SQL_TEXT.test(first.value)) || (first.type === 'str' && SQL_TEXT.test(first.value));
      if (!sqlish && !(a === b && first.type === 'name')) continue;
      if (a === b && first.type === 'name') continue; // a variable: built elsewhere, not read
      const bad = builtFrom(tokens, args[0], literals);
      if (!bad || bad.variable) continue;
      push('sql-concat', file, at, `${file}:${t.line} builds the SQL for ${owner?.type === 'name' ? `${owner.value}.` : ''}${t.value}() from values in the text itself (${first.type === 'tpl' ? 'a template with ${...}' : 'strings joined with +'}). A value with a quote in it rewrites the query: it can read every table the connection can, or change rows. Pass values as parameters ($1, ?) in the driver's second argument, and take identifiers (a column, a sort order) from a fixed allow-list.`,
        "Replace each interpolated value with a placeholder ($1, $2 for node-postgres; ? for MySQL) and pass the values as the call's second argument; for a LIKE search, put the wildcards in the parameter ('%' || $1 || '%', or `%${q}%` as the value). Identifiers come from an allow-list object.");
      continue;
    }
    // PostgREST filters
    if (supabase && dotted && ['or', 'filter', 'not', 'match'].includes(t.value)) {
      if (t.value === 'match') {
        const [a, b] = args[0];
        const whole = tokens.slice(a, b + 1).map((x) => x.value).join('');
        if (args.length !== 1 || !WHOLE_REQUEST.test(whole)) continue;
        push('postgrest-filter', file, at, `${file}:${t.line} filters a Supabase query with .match(${whole}): every key the caller sends becomes a column filter, so the caller chooses which columns the query matches on (another user's id, a status, a role) as well as their values. Name the columns: .eq('id', ${whole}.id), and take the caller's id from the session, never from the request.`,
          "Replace .match(<request object>) with one .eq(column, value) per column the action allows, each value read from the request by name and checked; take ownership columns (user_id) from the verified session.");
        continue;
      }
      const judged = t.value === 'or' ? [args[0]] : args.slice(1, 3);
      const bad = judged.filter(Boolean).map((x) => builtFrom(tokens, x, literals)).find((x) => x && !x.variable);
      if (!bad) continue;
      push('postgrest-filter', file, at, `${file}:${t.line} builds the filter for .${t.value}() from values in the code, and supabase-js passes ${t.value === 'or' ? 'that string' : 'its operator and value'} to PostgREST as written. PostgREST reads , . : ( ) in it as syntax, so a value with a comma adds conditions of its own (id.gt.0 matches every row) or a closing parenthesis ends the group. Use the specific filter methods (.eq, .ilike, .in), which send a value as a value; where .or() is needed, check each value against what it must be (a number, a pattern of letters and digits) before building the string.`,
        "Replace the built filter with chained filter methods (.eq(column, value), .ilike(column, `%${value}%`)); if the conditions must be ORed, validate each value against a strict pattern first, or wrap it in double quotes after removing any double quote and backslash from it.");
      continue;
    }
    // Shell
    const shellCall = (!dotted && childProcess && ['exec', 'execSync'].includes(t.value)) || (dotted && ['exec', 'execSync'].includes(t.value) && /^(?:child_process|cp|childProcess|proc)$/.test(owner?.value ?? '')) || (!dotted && ['execaCommand', 'execaCommandSync'].includes(t.value));
    const shellTrue = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'execa', 'execaSync'].includes(t.value) && args.some(([a, b]) => isPunct(tokens[a], '{') && tokens.slice(a, b + 1).some((x, k, arr) => isName(x, 'shell') && isPunct(arr[k + 1], ':') && !isName(arr[k + 2], 'false')));
    if (shellCall || shellTrue) {
      const built = shellCall ? builtFrom(tokens, args[0], literals) : args.slice(0, 2).map((x) => builtFrom(tokens, x, literals)).find(Boolean) ?? (args[1] && isPunct(tokens[args[1][0]], '[') && tokens.slice(args[1][0], args[1][1] + 1).some((x) => x.type === 'name' && !literals.has(x.value) && !/^[A-Z][A-Z0-9_]*$/.test(x.value)) ? { variable: true } : null);
      if (!built) continue;
      if (built.variable && shellCall) {
        // exec(command): a variable; judged when it was built in this file from a template or +.
        const name = tokens[args[0][0]].value;
        const decl = tokens.findIndex((x, k) => isName(x, ['const', 'let', 'var']) && isName(tokens[k + 1], name) && isPunct(tokens[k + 2], '='));
        if (decl < 0) continue;
        let end = decl + 3;
        while (end < tokens.length && !isPunct(tokens[end], ';') && tokens[end].line === tokens[decl + 3].line) end++;
        const inner = builtFrom(tokens, [decl + 3, end - 1], literals);
        if (!inner || inner.variable) continue;
      }
      push('shell-exec', file, at, `${file}:${t.line} runs a shell command (${t.value}${shellTrue ? ' with shell: true' : ''}) built from values in the code. A value with ;, $(), a backtick or a space in it runs commands of its own on the server, with the server's rights. Call the program directly with an argument array and no shell: execFile('zip', ['-j', out, input]).`,
        "Use execFile (or spawn) with the program and an argument array, without shell: true; check each value against what it must be (a numeric id, a file name from an allow-list) and pass it as one argument, after '--' where the program supports it.");
      continue;
    }
    // Dynamic code
    const isEval = !dotted && t.value === 'eval';
    const isFunction = t.value === 'Function' && (!dotted || owner?.value === 'window' || owner?.value === 'globalThis');
    const isTimer = !dotted && ['setTimeout', 'setInterval'].includes(t.value);
    const isVm = vmImported && ((dotted && /^(?:runInNewContext|runInThisContext|runInContext|compileFunction)$/.test(t.value)) || (t.value === 'Script' && dotted && isName(owner, 'vm')));
    if (isEval || isFunction || isTimer || isVm) {
      const code = isFunction ? args : [args[0]];
      const literal = (x) => x[0] === x[1] && (tokens[x[0]].type === 'str' || (tokens[x[0]].type === 'tpl' && !tokens[x[0]].holes.length));
      // A timer is judged only when given a built string: a name is usually
      // a function, and a function written in place is code, whatever
      // templates its body builds.
      if (isTimer) { if (!args[0] || isFunctionArg(tokens, args[0])) continue; const built = builtFrom(tokens, args[0], literals); if (!built || built.variable) continue; }
      if (code.every(literal)) continue;
      push('dynamic-eval', file, at, `${file}:${t.line} runs code built at run time (${isFunction ? 'new Function' : t.value}${isTimer ? ' with a string' : ''}). If any part of it comes from a request, a stored record or a third party, that party runs arbitrary JavaScript on the ${/(?:^|\/)(?:src|app|pages|components|public)\//.test(file) && !/server|api\//.test(file) ? 'page' : 'server'}. Replace it with data the code interprets: a fixed table of functions keyed by name, or JSON.parse for data.`,
        'Remove the dynamic evaluation: map each allowed rule or expression to a function in a fixed object and look it up by name; parse data with JSON.parse; pass functions, not strings, to setTimeout and setInterval.');
      continue;
    }
  }
  // Redirects to a value from the request with no same-site check.
  const { routes } = routesIn(file, text, tokens);
  for (const r of routes) {
    if (!r.handler?.req) continue;
    const { from, to, req } = r.handler;
    const body = text.slice(tokens[from].start, tokens[to].end);
    for (let i = from; i <= to; i++) {
      if (!isName(tokens[i], 'redirect') || !isPunct(tokens[i - 1], '.') || !isPunct(tokens[i + 1], '(')) continue;
      const close = closing(tokens, i + 1);
      const args = close > 0 ? parts(tokens, i + 1, close) : [];
      const arg = args.find(([a]) => tokens[a].type !== 'num');
      if (!arg) continue;
      const slice = tokens.slice(arg[0], arg[1] + 1);
      const fromReq = slice.some((x, k) => isName(x, req) && isPunct(slice[k + 1], '.') && ['query', 'body', 'params'].includes(slice[k + 2]?.value));
      const name = arg[0] === arg[1] && tokens[arg[0]].type === 'name' ? tokens[arg[0]].value : null;
      const esc = (x) => x.replace(/\$/g, '\\$');
      const bound = name && new RegExp(`(?:const|let|var)\\s+(?:\\{[^}]*\\b${esc(name)}\\b[^}]*\\}|${esc(name)})\\s*=[^;\\n]*\\b${esc(req)}\\.(?:query|body|params)\\b`).test(body);
      if (!fromReq && !bound) continue;
      const guarded = /startsWith\(\s*['"`]\/['"`]\s*\)|\.origin\s*[!=]==|\.host(?:name)?\s*[!=]==|ALLOWED|allowList|allowlist|isSafeRedirect|safeRedirect|URL_CHECK/.test(body) || URL_CHECKER.test(body);
      if (guarded) continue;
      push('unsafe-url-scheme', file, { line: tokens[i].line, column: tokens[i].column }, `${r.method} ${r.path} redirects to a URL taken from the request (${file}:${tokens[i].line}) with no check of where it goes. A link to your site can send users on to a look-alike sign-in page, or run a javascript: URL. Redirect only to a path on this site, or to an allow-list of hosts.`,
        "Compare where it leads with your own site (origin, such as 'https://example.com'): if (typeof next !== 'string' || !URL.canParse(next, origin) || new URL(next, origin).origin !== origin) next = '/'. Keep URL.canParse (Node 18.17 or later): new URL throws on an address it can't read, and that can stop the server. A test for a first / is not enough: browsers read both // and /\\ as the start of another site.", [{ method: r.method === 'ALL' ? 'GET' : r.method, route: r.path }]);
    }
  }
}
