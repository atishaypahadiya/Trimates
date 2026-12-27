// Supabase Edge Functions that config.toml opens to a caller with no token
// (verify_jwt = false), and that write past row-level security with the
// service role key. Whether the function itself asks who is calling is read
// from its file, and from what it imports by name.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { jsFiles, readJs } from './routes.js';
import { decode } from './isolate.js';
import { closing, isName, isPunct } from './js.js';

const FILE = /^(.*?(?:^|\/)supabase)\/functions\/([^/_][^/]*)\/index\.[jt]sx?$/;
const HEADER = /auth|key|secret|token|signature|cron|hmac/i;
const ASKS = /^(?:getUser|getClaims|jwtVerify|constructEvent(?:Async)?|timingSafeEqual|verify\w*|require\w*|assert\w*|authenticate\w*|authorize\w*|check\w*(?:Auth|Secret|Token|Admin|User|Access|Key)\w*|is(?:Authorized|Admin|Authenticated)\w*)$/;
const dot = (t) => isPunct(t, '.') || isPunct(t, '?.');

// The functions of a config.toml that take a call with no token.
export function openIn(text) {
  const out = new Set();
  let name = null;
  for (const line of text.split('\n')) {
    const head = line.match(/^\s*\[([^\]]+)\]/);
    if (head) name = head[1].match(/^\s*functions\s*\.\s*["']?([\w-]+)["']?\s*$/)?.[1] ?? null;
    else if (name && /^\s*verify_jwt\s*=\s*false\b/.test(line)) out.add(name);
  }
  return out;
}

// [{ name, file, line, column, spends, asks, reads }] for each open function
// that writes with the service role: asks is 'no', or 'maybe' where a
// function from another file may ask. One that does ask is left out.
export function openWriters(root, notes = []) {
  const out = [];
  const open = new Map();
  for (const file of jsFiles(root)) {
    const m = file.match(FILE);
    if (!m) continue;
    const config = posix.join(m[1], 'config.toml');
    if (!open.has(m[1])) open.set(m[1], existsSync(join(root, config)) ? openIn(decode(readFileSync(join(root, config)))) : new Set());
    if (!open.get(m[1]).has(m[2])) continue;
    const read = readJs(root, file, notes);
    if (!read) continue;
    const { tokens, text } = read;
    if (!/SERVICE_ROLE/.test(text)) continue;
    const w = tokens.findIndex((t, i) => isName(t, ['insert', 'update', 'upsert', 'delete']) && dot(tokens[i - 1]) && isPunct(tokens[i + 1], '(') && isPunct(tokens[i - 2], ')') && tokens.slice(Math.max(0, i - 8), i).some((q) => isName(q, 'from')));
    if (w < 0) continue;
    const asked = tokens.some((t, i) => t.type === 'name' && isPunct(tokens[i + 1], '(') && ASKS.test(t.value)
      || isName(t, 'get') && isName(tokens[i - 2], 'headers') && isPunct(tokens[i + 1], '(') && !(tokens[i + 2]?.type === 'str' && !HEADER.test(tokens[i + 2].value))
      || isName(t, 'headers') && isPunct(tokens[i + 1], '[')
      // A secret in the address or the body, held against a setting.
      || ['===', '!==', '==', '!='].some((p) => isPunct(t, p)) && tokens.slice(i - 6, i + 8).some((q) => q.type === 'name' && /secret|token|password|api_?key/i.test(q.value)));
    if (asked) continue;
    const local = [...text.matchAll(/import\s*(?:type\s+)?\{([^}]*)\}\s*from\s*['"]\.{1,2}\/[^'"]*['"]/g)].flatMap((q) => q[1].split(',').map((n) => n.trim().split(/\s+as\s+/).at(-1)));
    const handsOver = tokens.some((t, i) => t.type === 'name' && local.includes(t.value) && isPunct(tokens[i + 1], '(') && tokens.slice(i + 2, closing(tokens, i + 1)).some((q) => isName(q, ['req', 'request', 'headers'])));
    const spends = tokens.some((t, i) => isName(t, 'fetch') && isPunct(tokens[i + 1], '(') && tokens.slice(i + 2, closing(tokens, i + 1)).some((q) => q.type === 'name' && /_KEY$|apiKey/i.test(q.value) && !/SUPABASE/i.test(q.value)));
    out.push({ name: m[2], file, line: tokens[w].line, column: tokens[w].column, config, spends, asks: handsOver ? 'maybe' : 'no', reads: tokens.some((t, i) => isName(t, ['json', 'text', 'formData', 'searchParams']) && dot(tokens[i - 1]) && isName(tokens[i - 2], ['req', 'request', 'url'])) });
  }
  return out;
}
