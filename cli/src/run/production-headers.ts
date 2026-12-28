import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

// The headers an app's live site sends by its host's own configuration: _headers (Netlify, Cloudflare Pages),
// netlify.toml, vercel.json and firebase.json. No local server applies these files, so a header they send that
// the VM's server did not is something only the server Trimates started lacks.

export type Production = {
  // Where the live site's configuration sends rule's header, good enough to pass it, on route; or undefined.
  sends(rule: string, route: string): string | undefined;
  // The host that sends rule's header on route by itself, whatever the project's files say; or undefined.
  hostSends?(rule: string, route: string): string | undefined;
  // Whether the started command is a dev server, which also shapes CORS, error pages and rate limits.
  dev: boolean;
};

type Header = { name: string; value: string; at: string };
// vouches: false for a rule with a condition, or whose path pattern is not read, which is then taken to match
// every path: it can never say the live site sends a header, but a weaker value in it still casts doubt.
type Rule = { matches: (path: string) => boolean; headers: Header[]; detached: string[]; vouches: boolean };

const DEV = /\bdev\b|\b(?:ng|vue-cli-service|webpack)\s+serve\b|webpack-dev-server|\bvite\b(?!\s+(?:build|preview)\b)/;
// A command for working on the app, which can leave protections out: watching it, or a server of the framework's own for
// that. A Worker has no other command on a machine, and wrangler runs the code it deploys.
export const developed = (start: string) => {
  const s = start.replace(/\bwrangler(?:\s+pages)?\s+dev\b/g, 'wrangler');
  return DEV.test(s) || /\b(?:nodemon|ts-node-dev|develop)\b|\s--watch\b|\s(?:tsx|bun)\s+watch\b|^(?:tsx|bun)\s+watch\b/.test(s);
};
// Servers that read the host's header files themselves, so what they did not send, the live site does not either.
const APPLIES_ITSELF = /\b(?:wrangler\s+pages\s+dev|netlify\s+dev|vercel\s+dev|firebase\s+(?:serve|emulators))\b/;
const STRICT_REFERRER = new Set(['no-referrer', 'same-origin', 'strict-origin', 'strict-origin-when-cross-origin']);

const GOOD: Record<string, (h: Header[]) => boolean> = {
  nosniff: (h) => h.some((x) => x.name === 'x-content-type-options' && x.value.trim().toLowerCase() === 'nosniff'),
  'referrer-policy': (h) => h.some((x) => x.name === 'referrer-policy' && STRICT_REFERRER.has(x.value.split(',').at(-1)!.trim().toLowerCase())),
  // The static run judged the policy's value; these only say one is sent.
  'csp-missing': (h) => h.some((x) => x.name === 'content-security-policy' && x.value.trim() !== ''),
  'csp-unsafe': (h) => h.some((x) => x.name === 'content-security-policy' && x.value.trim() !== ''),
  'frame-ancestors': (h) => h.some((x) => (x.name === 'content-security-policy' && /(?:^|;)\s*frame-ancestors\s/i.test(x.value)) || (x.name === 'x-frame-options' && /^(?:deny|sameorigin)$/i.test(x.value.trim()))),
};
// The header names a rule's check reads, which a rule's ! line can take off a path again.
const NAMES: Record<string, string[]> = { nosniff: ['x-content-type-options'], 'referrer-policy': ['referrer-policy'], 'csp-missing': ['content-security-policy'], 'csp-unsafe': ['content-security-policy'], 'frame-ancestors': ['content-security-policy', 'x-frame-options'] };
// The headers on a path that must each pass for the live site to be vouched for: a host joins every rule that
// matches, so one weaker value beside a good one leaves the header in doubt.
const EVERY: Record<string, string[]> = { nosniff: ['x-content-type-options'], 'referrer-policy': ['referrer-policy'], 'csp-missing': ['content-security-policy'], 'csp-unsafe': ['content-security-policy'], 'frame-ancestors': ['x-frame-options'] };
// Where Netlify and Cloudflare Pages take _headers from: the published folder, which a build copies from these.
const HEADERS_FILES = ['_headers', 'public/_headers', 'static/_headers'];

const escape = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const exact = (re: string) => {
  const r = new RegExp(`^${re}$`);
  return (p: string) => r.test(p);
};
// Netlify and Cloudflare Pages: * is a splat, :name one segment. A pattern with a host is read by its path, and
// vouches for nothing: which hosts the live site answers on is not in the repository, and a rule for a preview's
// host says nothing of the live one's.
const HOSTED = /^https?:\/\//i;
const splat = (pattern: string) => exact(pattern.replace(/^https?:\/\/[^/]+/i, '').split('*').map((part) => escape(part).replace(/:[A-Za-z_]\w*/g, '[^/]+')).join('.*'));
// Vercel's path-to-regexp: (.*), :name, :name*, :name+ and :name?; any other group is not read.
function vercelSource(source: string): ((p: string) => boolean) | undefined {
  let re = '';
  for (let i = 0; i < source.length; ) {
    if (source.startsWith('(.*)', i)) {
      re += '.*';
      i += 4;
      continue;
    }
    const m = /^:[A-Za-z_]\w*([*+?])?/.exec(source.slice(i));
    if (m) {
      re += m[1] === '*' ? '.*' : m[1] === '+' ? '.+' : m[1] === '?' ? '[^/]*' : '[^/]+';
      i += m[0].length;
      continue;
    }
    if ('()[]{}|\\'.includes(source[i]!)) return undefined;
    re += escape(source[i]!);
    i++;
  }
  return exact(re);
}
const glob = (source: string) => exact(source.split('**').map((p) => p.split('*').map(escape).join('[^/]*')).join('.*'));

function headersFile(text: string, shown: string): Rule[] {
  const rules: Rule[] = [];
  let cur: Rule | undefined;
  text.split('\n').forEach((line, i) => {
    if (!line.trim() || line.trim().startsWith('#')) return;
    if (!/^\s/.test(line)) {
      cur = { matches: splat(line.trim()), headers: [], detached: [], vouches: !HOSTED.test(line.trim()) };
      rules.push(cur);
      return;
    }
    if (!cur) return;
    const t = line.trim();
    if (t.startsWith('!')) cur.detached.push(t.slice(1).trim().toLowerCase());
    else if (t.includes(':')) cur.headers.push({ name: t.slice(0, t.indexOf(':')).trim().toLowerCase(), value: t.slice(t.indexOf(':') + 1).trim(), at: `${shown}:${i + 1}` });
  });
  return rules;
}

function netlifyToml(text: string, shown: string): Rule[] {
  const rules: Rule[] = [];
  let cur: Rule | undefined;
  let values = false;
  text.split('\n').forEach((line, i) => {
    const t = line.trim();
    if (t === '[[headers]]') {
      cur = { matches: () => true, headers: [], detached: [], vouches: false };
      rules.push(cur);
      values = false;
    } else if (/^\[/.test(t)) values = !!cur && t === '[headers.values]';
    else if (cur && !values && /^for\s*=/.test(t)) {
      const v = /^for\s*=\s*["']([^"']*)["']/.exec(t);
      if (v) {
        cur.matches = splat(v[1]!);
        cur.vouches = !HOSTED.test(v[1]!);
      }
    } else if (cur && values) {
      const m = /^["']?([A-Za-z0-9-]+)["']?\s*=\s*["']([^"']*)["']/.exec(t);
      if (m) cur.headers.push({ name: m[1]!.toLowerCase(), value: m[2]!, at: `${shown}:${i + 1}` });
    }
  });
  return rules;
}

function jsonTable(text: string, shown: string, table: unknown, matcher: (s: string) => ((p: string) => boolean) | undefined): Rule[] {
  const lineOf = (needle: string, from: number) => {
    const at = text.indexOf(needle, from);
    return at < 0 ? 1 : text.slice(0, at).split('\n').length;
  };
  const rules: Rule[] = [];
  let from = 0;
  for (const r of Array.isArray(table) ? table : []) {
    const source = typeof r?.source === 'string' ? r.source : typeof r?.glob === 'string' ? r.glob : undefined;
    if (source !== undefined) from = Math.max(from, text.indexOf(JSON.stringify(source), from));
    const headers = (Array.isArray(r.headers) ? r.headers : []).flatMap((h: { key?: unknown; value?: unknown }) =>
      typeof h?.key === 'string' && typeof h.value === 'string' ? [{ name: h.key.toLowerCase(), value: h.value, at: `${shown}:${lineOf(JSON.stringify(h.key), from)}` }] : [],
    );
    // A rule with a condition sends its headers only on some requests, so it vouches for none.
    const matches = source === undefined ? undefined : matcher(source);
    rules.push({ matches: matches ?? (() => true), headers, detached: [], vouches: !!matches && r.has === undefined && r.missing === undefined });
  }
  return rules;
}

function rulesOf(appDir: string, shownDir: string): Rule[] {
  const shown = (rel: string) => (shownDir && shownDir !== '.' ? posix.join(shownDir, rel) : rel);
  const read = (rel: string) => {
    try {
      return readFileSync(join(appDir, rel), 'utf8');
    } catch {
      return undefined;
    }
  };
  const rules: Rule[] = [];
  for (const p of HEADERS_FILES) {
    let st;
    try {
      st = lstatSync(join(appDir, p));
    } catch {
      continue;
    }
    if (st.isFile()) rules.push(...headersFile(read(p) ?? '', shown(p)));
  }
  const toml = read('netlify.toml');
  if (toml) rules.push(...netlifyToml(toml, shown('netlify.toml')));
  for (const [file, tableOf, matcher] of [
    ['vercel.json', (j: Record<string, unknown>) => j.headers, vercelSource],
    ['firebase.json', (j: Record<string, unknown>) => [j.hosting].flat().flatMap((h) => (h && typeof h === 'object' ? [(h as Record<string, unknown>).headers ?? []].flat() : [])), glob],
  ] as const) {
    const text = read(file);
    if (!text) continue;
    try {
      rules.push(...jsonTable(text, shown(file), tableOf(JSON.parse(text)), matcher));
    } catch {
      // Not JSON: it sends nothing Trimates can vouch for.
    }
  }
  return rules;
}

// https://developers.cloudflare.com/pages/configuration/serving-pages/: sent with every file Pages serves.
const PAGES_SENDS = new Set(['nosniff', 'referrer-policy']);
const PAGES_DEPLOY = /\bwrangler\b[^\n]*\bpages\s+(?:deploy|publish)\b|\bpages\s+deploy\b|cloudflare\/pages-action/;
// The same signs, and the same _headers file beside them, that Kerckhoffs' static check goes by.
function onPages(appDir: string, shownDir: string): boolean {
  const read = (path: string) => {
    try {
      return readFileSync(path, 'utf8');
    } catch {
      return '';
    }
  };
  if (!HEADERS_FILES.some((f) => read(join(appDir, f)))) return false;
  if (['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'].some((f) => read(join(appDir, f)).includes('pages_build_output_dir')) || PAGES_DEPLOY.test(read(join(appDir, 'package.json')))) return true;
  const inRepo = shownDir && shownDir !== '.' ? shownDir : '';
  const workflows = join(appDir, posix.relative(inRepo, ''), '.github', 'workflows');
  let names: string[] = [];
  try {
    names = readdirSync(workflows).filter((n) => /\.ya?ml$/.test(n));
  } catch {
    return false;
  }
  return names.some((n) => {
    const text = read(join(workflows, n));
    return PAGES_DEPLOY.test(text) && (!inRepo || text.includes(inRepo));
  });
}

// appDir: the app's folder in the run's checkout; shownDir: that folder as the person's findings name it.
export function productionOf(appDir: string, shownDir: string, start: string): Production {
  const dev = DEV.test(start);
  if (APPLIES_ITSELF.test(start)) return { sends: () => undefined, dev };
  const rules = rulesOf(appDir, shownDir);
  const pages = onPages(appDir, shownDir);
  return {
    dev,
    hostSends(rule, route) {
      const path = /^GET (\/\S*)$/.exec(route)?.[1];
      if (!pages || !PAGES_SENDS.has(rule) || !path) return undefined;
      const on = rules.filter((r) => r.matches(path.split('?')[0]!));
      const changed = on.some((r) => r.detached.some((d) => NAMES[rule]!.includes(d)) || r.headers.some((h) => EVERY[rule]!.includes(h.name) && !GOOD[rule]!([h])));
      return changed ? undefined : 'Cloudflare Pages';
    },
    sends(rule, route) {
      const good = GOOD[rule];
      const path = /^GET (\/\S*)$/.exec(route)?.[1];
      if (!good || !path) return undefined;
      const on = rules.filter((r) => r.matches(path.split('?')[0]!));
      if (on.some((r) => r.detached.some((d) => NAMES[rule]!.includes(d)))) return undefined;
      if (on.flatMap((r) => r.headers).some((h) => EVERY[rule]!.includes(h.name) && !good([h]))) return undefined;
      return on.filter((r) => r.vouches).flatMap((r) => r.headers).find((h) => good([h]))?.at;
    },
  };
}
