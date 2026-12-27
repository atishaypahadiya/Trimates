// What a schema of a project is used to read, followed by its name through
// the schemas made of it, the files that import it and the classes a
// createZodDto() makes of it. Used where no route reader follows the app.
//
// usedFor(root, file, tokens, at) says of the schema around token `at`:
//   caller   a request, a form or an action's input is read with it, or a value
//            whose origin was not found: it is taken to be input
//   answer   only what the app itself sends, or gets back from its own calls
//   given    what a call in the same function gave back
//   built    an object the app puts together where it is read
//   model    what a language model answers
//   unused   nothing that was read uses it

import { closing, isName, isPunct, parts } from './js.js';
import { jsFiles, readJs } from './routes.js';
import { isAside } from './aside.js';

const PARSES = /^(?:safeP|p)arse(?:Async)?$|^(?:validate|validateSync|validateAsync|decode|assert)$/;
const TAKES = /^(?:validat\w*|\w*[vV]alidator|\w*[vV]alidate(?:d|Body|Query|Request|Params)?|input|body|query|params|parse(?:Body|Json\w*|Request|Form\w*|Query|WithZod|Input)|read\w*Body|createSafeAction|zodResolver|with(?:Body|Validation|Schema))$/;
const TAKEN = /^(?:body|query|querystring|params|headers|json|form|request|requestBody|input|inputSchema|parameters|args)$/;
const ANSWERS = /^(?:responses?|output|outputSchema|returns)$/;
const ASKS_MODEL = /^(?:generateObject|streamObject|structured|withStructuredOutput|zodResponseFormat|zodTextFormat|zodOutputFormat)$/;
// What writes documentation of a schema, and reads nothing with it.
const DESCRIBES = /^(?:createDocument|zodToJsonSchema|toJSONSchema|resolver|registerComponent|generateSchema|generateOpenApi\w*)$/;
const REQUEST = /^(?:req|request|body|rawBody|payload|formData|query|searchParams|params|input|event|raw)$/;
const OWN = /^(?:env|config(?:uration)?)$/;
const opens = (t) => isPunct(t, '(') || isPunct(t, '{') || isPunct(t, '[');
const closes = (t) => isPunct(t, ')') || isPunct(t, '}') || isPunct(t, ']');

const indexes = new Map();
function indexOf(root) {
  if (indexes.has(root)) return indexes.get(root);
  const files = [];
  let whole = true;
  for (const file of jsFiles(root)) {
    if (isAside(file)) continue;
    let read = null;
    try { read = readJs(root, file, []); } catch {}
    if (!read) { whole = false; continue; }
    files.push({ file, text: read.text, tokens: read.tokens });
  }
  // One root is scanned at a time; what was read of the one before is let go.
  indexes.clear();
  indexes.set(root, { files, whole });
  return indexes.get(root);
}

// The bracket around token i that opens last, or -1.
function outer(tokens, i) {
  for (let k = i - 1, deep = 0; k >= 0; k--) {
    if (closes(tokens[k])) deep++;
    else if (opens(tokens[k]) && deep-- === 0) return k;
  }
  return -1;
}

// The declaration whose value token i stands in, past any brackets.
function declared(tokens, i) {
  for (let k = i, deep = 0; k >= 0; k--) {
    const t = tokens[k];
    if (closes(t)) deep++;
    else if (opens(t)) deep--;
    if (deep > 0) continue;
    if (isPunct(t, ';') || isPunct(t, '=>')) return null;
    if (isName(t, ['const', 'let', 'var']) && !isPunct(tokens[k - 1], '.')) return tokens[k + 1]?.type === 'name' ? { name: tokens[k + 1].value, at: k + 1 } : null;
    if (isName(t, 'class') && isName(tokens[k + 2], 'extends')) return { name: tokens[k + 1].value, at: k + 1, dto: true };
    if (isName(t, ['return', 'function'])) return null;
  }
  return null;
}

// What a function of the project does with the argument it is handed n-th:
// apiGet(path, schema) reads another server's answer with it. Null where no
// function of that name was found.
function handedTo(index, name, n, depth) {
  for (const { text, tokens } of depth < 4 ? index.files : []) {
    if (!text.includes(name)) continue;
    for (let i = 0; i < tokens.length; i++) {
      if (!isName(tokens[i], name) || !isName(tokens[i - 1], ['function', 'const']) || isName(tokens[i - 1], 'const') && !isPunct(tokens[i + 1], '=')) continue;
      let p = i + 1;
      while (p < tokens.length && !isPunct(tokens[p], '(') && !isPunct(tokens[p], ';')) p++;
      const shut = isPunct(tokens[p], '(') ? closing(tokens, p) : -1;
      const param = shut > 0 ? parts(tokens, p, shut)[n] : null;
      if (!param || tokens[param[0]].type !== 'name') continue;
      let k = shut + 1;
      while (k < tokens.length && !isPunct(tokens[k], '=>') && !isPunct(tokens[k], '{') && !isPunct(tokens[k], ';')) k++;
      const open = isPunct(tokens[k], '=>') ? k + 1 : k;
      let end = isPunct(tokens[open], '{') ? closing(tokens, open) : open;
      if (!isPunct(tokens[open], '{')) while (end < tokens.length && !isPunct(tokens[end], ';') && !isName(tokens[end], ['export', 'const', 'function'])) end = opens(tokens[end]) ? closing(tokens, end) + 1 || tokens.length : end + 1;
      const kinds = [];
      for (let u = open; u < end; u++) if (isName(tokens[u], tokens[param[0]].value) && !isPunct(tokens[u - 1], '.') && !isPunct(tokens[u + 1], ':')) { const w = useAt(index, tokens, u, false, depth + 1); if (typeof w === 'string') kinds.push(w); }
      return kinds.includes('caller') ? 'caller' : kinds.find((w) => !['answer', 'lost'].includes(w)) ?? kinds.find((w) => w === 'answer') ?? null;
    }
  }
  return null;
}

// Where the value read by a parse comes from.
function readFrom(index, tokens, a, b, depth = 0) {
  const names = tokens.slice(a, b + 1).filter((t) => t.type === 'name');
  const has = (re) => names.some((t) => re.test(t.value));
  // const raw = await call(): what a lone name was given says more than the name.
  if (names.length > 1 && has(REQUEST) || has(/^locals$/)) return 'caller';
  if (has(/^(?:readFileSync|readFile|fetch)$/) || names[0]?.value === 'process' && has(/^env$/)) return 'answer';
  const root = tokens.slice(a, b + 1).find((t) => t.type === 'name' && t.value !== 'await');
  if (opens(tokens[a]) && !isPunct(tokens[a], '(')) return 'built';
  if (!root || depth > 2) return 'caller';
  for (let k = a - 1; k > 0; k--) {
    // Set in a line of its own: configuration = yaml.load(await readFile(file)).
    const set = isName(tokens[k], root.value) && isPunct(tokens[k + 1], '=') && !isPunct(tokens[k - 1], '.');
    if (!set && !isName(tokens[k], ['const', 'let'])) continue;
    let eq = k + 1;
    while (eq < a && !isPunct(tokens[eq], '=') && !isPunct(tokens[eq], ';')) eq = opens(tokens[eq]) ? closing(tokens, eq) + 1 || a : eq + 1;
    if (!isPunct(tokens[eq], '=') || !set && !tokens.slice(k + 1, eq).some((t) => isName(t, root.value))) continue;
    let e = eq + 1;
    while (e < a && !isPunct(tokens[e], ';') && !isPunct(tokens[e], '}') && !isName(tokens[e], ['const', 'let', 'return', 'if', 'try'])) e = opens(tokens[e]) ? closing(tokens, e) + 1 || a : e + 1;
    if (!isName(tokens[eq + 1], 'await')) return readFrom(index, tokens, eq + 1, e - 1, depth + 1);
    // What the call is given may be the caller's; what it gives back is its own.
    let c = eq + 2;
    while (c < e && !isPunct(tokens[c], '(')) c++;
    const called = tokens.slice(eq + 2, c).filter((t) => t.type === 'name').map((t) => t.value);
    if (called.some((n) => REQUEST.test(n)) || called.length === 1 && /body|json|form|input|request/i.test(called[0])) return 'caller';
    return called.includes('fetch') ? 'answer' : 'given';
  }
  if (/^res(?:p|ponse)?$/.test(root.value)) return names.length > 1 && has(/^(?:json|data|text|rows)$/) ? 'answer' : 'given';
  return OWN.test(root.value) ? 'given' : 'caller';
}

// One use of the schema at token i: a kind, or the next name to follow.
function useAt(index, tokens, i, dto, depth = 0) {
  if (isName(tokens[i - 1], ['typeof', 'type', 'interface'])) return null;
  if (dto) {
    if (isPunct(tokens[i - 1], ':') && isName(tokens[i - 2]) && isPunct(tokens[i - 3], ')')) return 'caller';
    if (isPunct(tokens[i - 1], '<') || isPunct(tokens[i - 1], ':') && isName(tokens[i - 2], 'type')) return 'answer';
  }
  // form: Extraction, <Extraction>: a type of the same name.
  if (!dto && (isPunct(tokens[i - 1], '<') || isPunct(tokens[i - 1], ':') && (isPunct(tokens[i - 2], ')') || isName(tokens[i - 3], ['const', 'let']) || isPunct(tokens[outer(tokens, i)], '(')))) return null;
  let at = i;
  for (let k = i + 1; ;) {
    if (isPunct(tokens[k], '[')) { k = closing(tokens, k) + 1; if (!k) break; continue; }
    if (!isPunct(tokens[k], '.') && !isPunct(tokens[k], '?.')) break;
    const open = isPunct(tokens[k + 2], '(') ? k + 2 : -1;
    if (open > 0) {
      const end = closing(tokens, open);
      if (end < 0) break;
      if (PARSES.test(tokens[k + 1].value)) return readFrom(index, tokens, open + 1, end - 1);
      k = end + 1;
    } else k += 2;
  }
  for (let o = outer(tokens, at); o >= 0; at = o, o = outer(tokens, o)) {
    const key = (n) => { let k = n; while (k > o && !isPunct(tokens[k], ',')) { if (closes(tokens[k])) { let d = 1; while (--k > o && d) { if (closes(tokens[k])) d++; else if (opens(tokens[k])) d--; } continue; } if (isPunct(tokens[k], ':')) return tokens[k - 1].value; k--; } return null; };
    const k = isPunct(tokens[o], '{') ? key(at - 1) : null;
    if (k !== null && ANSWERS.test(k)) {
      // const shapes = { response: tipSchema }, and then shapes.response.parse(req.body).
      const kept = isPunct(tokens[o - 1], '=') ? declared(tokens, i) : null;
      return kept && index.files.some((f) => new RegExp(`\\b${kept.name}\\s*\\??\\.\\s*${k}\\b`).test(f.text)) ? kept : 'answer';
    }
    if (!isPunct(tokens[o], '(')) {
      // z.object({ body: z.object(...) }) names a field, and no part of a request, unless it is handed to what validates one.
      if (k !== null && TAKEN.test(k) && !isPunct(tokens[o - 1], '(')) return 'caller';
      continue;
    }
    const fn = tokens[o - 1]?.type === 'name' ? tokens[o - 1].value : null;
    if (!fn) continue;
    const built = isPunct(tokens[o - 2], '.');
    if (ASKS_MODEL.test(fn)) return 'model';
    if (DESCRIBES.test(fn)) return null;
    const end = closing(tokens, o);
    if (built && end > 0 && isPunct(tokens[end + 1], '.') && PARSES.test(tokens[end + 2]?.value ?? '') && isPunct(tokens[end + 3], '(')) return readFrom(index, tokens, end + 4, closing(tokens, end + 3) - 1);
    if (built && PARSES.test(fn) || built && /^(?:input|body|inputSchema|inputValidator|validator)$/.test(fn)) return 'caller';
    if (built && fn === 'output') return 'answer';
    // A name says whose text is read only where the function is not the project's.
    if (!built && end > 0) {
      const to = handedTo(index, fn, parts(tokens, o, end).findIndex(([a, b]) => a <= i && i <= b), depth);
      if (to) return to;
      if (TAKES.test(fn)) return 'caller';
    }
  }
  const by = declared(tokens, i);
  return by && by.at !== i ? by : 'lost';
}

export function usedFor(root, file, tokens, at) {
  const start = declared(tokens, at);
  if (!start) return 'caller';
  const index = indexOf(root);
  const kinds = new Set();
  const met = new Set();
  const next = [{ ...start, file }];
  while (next.length) {
    const { name, file: home, dto } = next.pop();
    if (met.has(name)) continue;
    met.add(name);
    if (met.size > 60) return 'caller';
    for (const { file: other, text, tokens: ts } of index.files) {
      if (!text.includes(name)) continue;
      const brings = other === home || [...text.matchAll(/\b(?:import|const|let|var)\b([^;'"=]*)(?:\bfrom\s*['"]|=\s*require\()/g)].some(([, w]) => new RegExp(`\\b${name}\\b`).test(w));
      // import * as S, const S = require(): S.name
      const spaces = new Set([...text.matchAll(/\*\s*as\s+(\w+)|\b(?:const|let|var)\s+(\w+)\s*=\s*require\(/g)].map((m) => m[1] ?? m[2]));
      if (!brings && !spaces.size) continue;
      // import { a as b }: what b is then used for was not followed.
      if (new RegExp(`\\b${name}\\s+as\\s+(?!${name}\\b)\\w+`).test(text)) return 'caller';
      for (let i = 0; i < ts.length; i++) {
        if (!isName(ts[i], name) || isName(ts[i - 1], ['const', 'let', 'class'])) continue;
        if (isPunct(ts[i - 1], '.') ? !spaces.has(ts[i - 2]?.value) : !brings) continue;
        const o = outer(ts, i);
        if (o >= 0 && isPunct(ts[o], '{') && (isName(ts[o - 1], ['import', 'export', 'type']) || isPunct(ts[o - 1], ',') && isName(ts[o - 3], 'import'))) continue;
        if (isPunct(ts[i + 1], ':')) continue;
        const use = useAt(index, ts, i, dto);
        if (use?.name) next.push({ ...use, file: other });
        else if (use) kinds.add(use);
        if (use === 'caller' || use === 'lost') return 'caller';
      }
    }
  }
  return ['model', 'given', 'built', 'answer'].find((k) => kinds.has(k)) ?? (index.whole ? 'unused' : 'caller');
}
