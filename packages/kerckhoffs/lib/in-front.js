// What a project's own files say of what stands in front of the app: whether its proxy adds to X-Forwarded-For or writes
// it anew, and whether the app is told to listen on more than its own machine anywhere.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decode } from './isolate.js';
import { walk } from './env.js';
import { jsFiles } from './routes.js';

const SETS = /(?:^|\/)(?:[^/]*nginx[^/]*|[^/]*\.conf(?:\.[\w-]+)?|Caddyfile[^/]*|haproxy[^/]*|traefik[^/]*|[^/]*Dockerfile[^/]*|[^/]*Containerfile[^/]*|[^/]*compose[^/]*\.ya?ml|fly\.toml|Procfile|package\.json|[^/]*\.service|[^/]*\.(?:example|sample|template|dist)|[^/]*\.sh|ecosystem\.config\.\w+)$/i;
const ADDS = /\$proxy_add_x_forwarded_for|^\s*option\s+forwardfor\b/i;
const ANEW = /x-forwarded-for["']?\s+["']?(?:\$(?:remote_addr|realip_remote_addr|http_cf_connecting_ip)|\{(?:http\.request\.)?(?:remote|client)|%\[src\])/i;
// Caddy ignores what a caller sent in this header unless it is told whom to trust, so its silence says that it writes it anew.
const CADDY = /^\s*reverse_proxy\b/;
// What these do with it is not read here.
const ANOTHER = /\bimage:\s*["']?\S*(?:caddy|traefik|envoy|haproxy)|\bFROM\s+\S*(?:caddy|traefik|envoy|haproxy)/i;
const ELSEWHERE = /(?<![\d.])0\.0\.0\.0(?![\d.])|\bHOST(?:NAME)?["']?\s*[:=]\s*["']?(?:::|\*)|["']::["']|\[::\]/;
const COMMENT = /^\s*(?:#|\/\/|\*)/;

export const saidIn = ({ file, line }) => `${file}:${line}`;

export function proxyOf(root) {
  const out = { adds: null, anew: null, another: null, elsewhere: null, told: false };
  const code = jsFiles(root);
  for (const file of new Set([...walk(root, (name) => SETS.test(name)), ...code])) {
    let text;
    // One that can't be read may say either, so nothing is taken from what the others don't say.
    try { text = decode(readFileSync(join(root, file))); } catch { out.anew ??= { file, line: 1 }; out.elsewhere ??= { file, line: 1 }; continue; }
    if (/\bHOSTNAME\b/.test(text) && code.includes(file) || file.endsWith('package.json') && /["']next["']\s*:/.test(text)) out.told = true;
    text.split('\n').forEach((l, i) => {
      if (COMMENT.test(l) || l.length > 2000) return;
      const at = { file, line: i + 1 };
      if (ADDS.test(l)) out.adds ??= at;
      if (ANEW.test(l) || CADDY.test(l) && /caddyfile/i.test(file)) out.anew ??= at;
      if (ANOTHER.test(l)) out.another ??= at;
      if (ELSEWHERE.test(l)) out.elsewhere ??= at;
    });
  }
  return out;
}
