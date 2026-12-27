// Where a project runs and what stands in front of it, as the files beside its
// code say. Both decide whether a header can be believed, so what these files
// leave open is never taken for a yes.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { composeFiles, readCompose } from '../compose.js';
import { walk } from '../env.js';
import { projectOf } from '../refs.js';
import { jsFiles } from '../routes.js';

const read = (root, f) => { try { return readFileSync(join(root, f), 'utf8'); } catch { return ''; } };
const kept = (make) => { const had = new Map(); return (root, ...rest) => { const key = [root, ...rest].join('\0'); if (!had.has(key)) had.set(key, make(root, ...rest)); return had.get(key); }; };
const manifests = kept((root) => walk(root, (name) => name === 'package.json').flatMap((f) => { try { const p = JSON.parse(read(root, f)); return [{ dir: posix.dirname(f), name: p.name, scripts: Object.values(p.scripts ?? {}).join('\n'), needs: Object.keys({ ...p.dependencies, ...p.devDependencies, ...p.peerDependencies }) }]; } catch { return []; } }));
const codeOf = kept((root, dir) => jsFiles(root).filter((f) => (projectOf(root, f) ?? '.') === dir).map((f) => read(root, f)));

// A server started, or the entry of a platform that starts one.
const STARTS = /@hono\/node-server|\bhono\/(?:aws-lambda|lambda-edge|vercel|netlify|bun|deno)\b|\b(?:Bun|Deno)\.serve\b|\.listen\s*\(|\bcreateServer\s*\(/;
const RUNS = /(?:^|&&|\s)(?:bun(?:\s+(?:--?\w+|run))*|deno\s+(?:run|serve)|node|tsx|ts-node|nodemon)\s+(?:watch\s+)?(?:--?\S+\s+)*[\w./-]+\.[cm]?[jt]sx?\b/m;
const servesItself = kept((root, dir) => { const p = manifests(root).find((q) => q.dir === dir); return !p || RUNS.test(p.scripts) || existsSync(join(root, dir, 'Dockerfile')) || codeOf(root, dir).some((t) => STARTS.test(t)); });
// import type { AppType } from 'api' runs nothing of it.
const runsIt = (text, name) => {
  const from = `['"]${name.replace(/[^\w-]/g, '\\$&')}(?:/[^'"]*)?['"]`;
  if (new RegExp(`(?<!typeof\\s{0,4})\\b(?:import|require)\\s*\\(\\s*${from}|\\bimport\\s*${from}`).test(text)) return true;
  return [...text.matchAll(new RegExp(`\\b(?:import|export)\\b([^;'"]*?)\\bfrom\\s*${from}`, 'g'))].some(([, what]) => !/^\s*type\b(?!\s*(?:,|from\b))/.test(what) && !/^\s*\{(?:\s*type\s[^,}]*,?)*\s*\}\s*$/.test(what));
};
// The apps of a workspace that run one of its packages, at any distance: those
// nothing else takes in, and those between that serve themselves.
export const takers = kept((root, dir) => {
  const all = manifests(root);
  const out = new Set();
  const seen = new Set();
  const up = (d) => {
    if (seen.has(d)) return;
    seen.add(d);
    const name = all.find((p) => p.dir === d)?.name;
    const by = name ? all.filter((p) => p.dir !== d && p.needs.includes(name) && codeOf(root, p.dir).some((t) => runsIt(t, name))) : [];
    if (d !== dir && (!by.length || servesItself(root, d))) out.add(d);
    for (const p of by) up(p.dir);
  };
  up(dir);
  return [...out];
});

// The packages whose code has another's folder in a path: ../../packages/forms.
export const namedBy = kept((root, dir) => { const at = new RegExp(`['"/@]${posix.basename(dir).replace(/[^\w-]/g, '\\$&')}(?:/|['"])`); return manifests(root).map((p) => p.dir).filter((d) => d !== dir && codeOf(root, d).some((t) => at.test(t))); });

// The ports a project's servers listen on: { sure } where the code writes
// them, { maybe } where a setting may say another.
const PORT_SAID = /\b(?:\w*_)?port\b["']?\s*(?:=|:|\?\?|\|\|)[^\n;]{0,60}?\b(\d{2,5})\b/gi;
const portsOf = kept((root, dir) => {
  const sure = new Set();
  const maybe = new Set();
  let unsaid = false;
  for (const text of codeOf(root, dir)) {
    for (const m of text.matchAll(/(?:\.listen|\bserve)\s*\(/g)) {
      let end = m.index + m[0].length;
      for (let deep = 1; deep && end < text.length; end++) deep += text[end] === '(' ? 1 : text[end] === ')' ? -1 : 0;
      const given = text.slice(m.index + m[0].length, end - 1);
      const said = given.match(/^\s*(\d{2,5})\s*(?:,|$)/)?.[1] ?? given.match(/\bport\s*:\s*(\d{2,5})\s*(?=[,}\n])/)?.[1];
      if (said) sure.add(+said); else unsaid = true;
    }
    for (const [, n] of text.matchAll(PORT_SAID)) maybe.add(+n);
  }
  for (const f of walk(root, (name) => /^(?:\.env(?:\..+)?|Dockerfile(?:\..+)?|.+\.Dockerfile)$/.test(name)).filter((q) => [dir, '.'].includes(projectOf(root, q) ?? '.'))) for (const [, a, b] of read(root, f).matchAll(/^\s*(?:EXPOSE\s+(\d+)|(?:ENV\s+|export\s+)?PORT\s*=?\s*["']?(\d+))/gm)) maybe.add(+(a ?? b));
  return { sure: unsaid ? new Set() : sure, maybe: new Set([...sure, ...maybe]) };
});
const HERE = /^(?:|localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\]|host\.docker\.internal|172\.17\.0\.1)$/;
const composed = kept((root) => composeFiles(root).flatMap((f) => { try { return [{ text: read(root, f), services: readCompose(root, f).services }]; } catch { return []; } }));
// Whether what a proxy is told to ask is this project's own server: true,
// false, or null where the files do not say.
function isOurs(root, dir, target) {
  const said = target.replace(/\{\$\w+:([^}]*)\}/g, '$1');
  const m = said.match(/^(?:(https?|h2c):\/\/)?(\[[\d:a-f]*\]|[\w.-]*)(?::(\d+))?(?:\/.*)?$/i);
  if (!m) return null;
  const host = m[2].toLowerCase();
  const { sure, maybe } = portsOf(root, dir);
  const at = new Set([+(m[3] ?? (m[1] === 'https' ? 443 : 80))]);
  // ports: ['8080:3000'], asked from outside the container.
  if (HERE.test(host)) for (const { text } of composed(root)) for (const [, out, inner] of text.matchAll(/["'\s:](\d{2,5}):(\d{2,5})\b/g)) if (at.has(+out)) at.add(+inner);
  const port = [...at].some((n) => maybe.has(n)) ? true : sure.size ? false : null;
  if (port === false) return false;
  const services = composed(root).flatMap((c) => c.services).filter((s) => s.name.toLowerCase() === host);
  const built = services.filter((s) => s.build).map((s) => { const by = posix.dirname(s.build.dockerfile); const of = projectOf(root, s.build.dockerfile) ?? '.'; return by !== '.' && of !== '.' ? of === dir : [s.build.context || '.', '.'].includes(dir) || dir.startsWith(`${s.build.context}/`) ? true : s.build.context === '' ? null : false; });
  if (built.length && built.every((b) => b === false)) return false;
  const name = manifests(root).find((p) => p.dir === dir)?.name?.split('/').at(-1);
  const alone = manifests(root).length < 2 && /^(?:app|api|server|backend)$/.test(host) && !services.length;
  const named = HERE.test(host) || built.includes(true) || !services.length && !!host && (host === name || host === posix.basename(dir)) || alone;
  return named && port ? true : null;
}
function leadsTo(root, dir, targets) {
  const each = targets.map((t) => isOurs(root, dir, t));
  return each.includes(true) ? true : each.length && each.every((q) => q === false) ? false : null;
}

// The files that say a project is put somewhere, by the place.
const PLACES = { cloudflare: ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc', 'alchemy.run.ts'], vercel: ['vercel.json'], netlify: ['netlify.toml'], fly: ['fly.toml'], other: ['render.yaml', 'railway.json', 'railway.toml', 'app.yaml', 'Procfile', 'heroku.yml', 'nixpacks.toml', 'captain-definition', 'apprunner.yaml'] };
const has = (root, dir, f) => existsSync(join(root, dir, f));
const STARTS_NODE = /(?:^|&&|\s)(?:bun|deno|node|tsx|ts-node|pm2|forever)\b/;
// Whether the same code is also started where that host does not stand in front:
// by a container, by its start script, or on another host. A script for the
// desk (dev) is nobody's way in.
const elsewhereToo = kept((root, dir, place) => {
  if (Object.entries(PLACES).some(([name, files]) => name !== place && files.some((f) => has(root, dir, f)))) return true;
  // Fly builds the container it runs.
  if (place === 'fly') return false;
  const contained = has(root, dir, 'Dockerfile') ? read(root, posix.join(dir, 'Dockerfile')) : '';
  if (contained && !/\b(?:wrangler|workerd)\b/.test(contained.split('\n').filter((l) => /^\s*(?:CMD|ENTRYPOINT)\b/i.test(l)).at(-1) ?? '')) return true;
  let scripts = {};
  try { scripts = JSON.parse(read(root, posix.join(dir, 'package.json'))).scripts ?? {}; } catch { /* no manifest says how it starts */ }
  return ['start', 'start:prod', 'start:production', 'serve', 'prod'].some((k) => STARTS_NODE.test(scripts[k] ?? '') && !/\bwrangler\b/.test(scripts[k]));
});

const platform = new Map();
const partly = new Map();
// Whether a project runs on Cloudflare, which sets cf-connecting-ip itself.
export function onCloudflare(root, file) {
  const key = `${root}\0${projectOf(root, file) ?? '.'}`;
  if (!platform.has(key)) {
    const dir = projectOf(root, file) ?? '.';
    const CONFIGS = PLACES.cloudflare;
    // One further up is this project's where its main is in here.
    const above = () => { for (let at = posix.dirname(dir); dir !== '.'; at = posix.dirname(at)) { for (const f of CONFIGS.slice(0, 3)) { try { const main = readFileSync(join(root, at, f), 'utf8').match(/["']?\bmain["']?\s*[=:]\s*["'](?:\.\/)?([^"']+)/)?.[1]; if (main && posix.join(at, main).startsWith(`${dir}/`)) return true; } catch { /* none there */ } } if (at === '.' || at === '/') return false; } return false; };
    const here = (d) => CONFIGS.some((f) => has(root, d, f)) && !elsewhereToo(root, d, 'cloudflare');
    // A package of the workspace runs where the apps that take it in do.
    const shippedBy = () => { const all = takers(root, dir); return !servesItself(root, dir) && all.length > 0 && all.every(here); };
    platform.set(key, here(dir) || !elsewhereToo(root, dir, 'cloudflare') && above() || shippedBy());
    if (!platform.get(key)) partly.set(key, takers(root, dir).some(here));
  }
  return platform.get(key);
}

// Whether one of the apps that take the package in runs there, and another may not.
export const partlyCloudflare = (root, file) => !onCloudflare(root, file) && !!partly.get(`${root}\0${projectOf(root, file) ?? '.'}`);

// Headers a host other than Cloudflare writes over whatever the client sent.
const HOSTS = [{ place: 'vercel', sets: ['x-forwarded-for', 'x-vercel-forwarded-for', 'x-real-ip', 'x-vercel-ip-country'] }, { place: 'netlify', sets: ['x-nf-client-connection-ip'] }, { place: 'fly', sets: ['fly-client-ip'] }];
// proxy_set_header X-Real-IP $remote_addr, in a config kept beside the app.
const PROXY_FILE = /^(?:caddyfile(?:\.\w+)?|[\w.-]+\.caddy|[\w.-]*nginx[\w.-]*|[\w.-]+\.conf(?:\.(?:template|tpl|j2))?)$/i;
const SET_ASIDE = /\.(?:old|bak|backup|orig|save|disabled|off|example|sample|dist)$|~$/i;
const SAMPLE = /(?:^|\/)(?:examples?|samples?|tests?|__tests__|e2e|fixtures?|docs?)\//i;
const shipped = new Map();
const proxyFiles = (root) => { if (!shipped.has(root)) shipped.set(root, walk(root, (name) => PROXY_FILE.test(name) && !SET_ASIDE.test(name)).filter((f) => !SAMPLE.test(f))); return shipped.get(root); };
const proxied = new Map();
function setByProxy(root, dir, name) {
  const key = `${root}\0${dir}`;
  if (!proxied.has(key)) proxied.set(key, proxyFiles(root).filter((f) => [dir, '.'].includes(projectOf(root, f) ?? '.')).flatMap((f) => { try { const text = readFileSync(join(root, f), 'utf8'); return /caddy/i.test(posix.basename(f)) ? relays(text) : passes(text); } catch { return []; } }));
  const writes = (w) => w.headers.get(name) === '$remote_addr';
  const ways = proxied.get(key).map((w) => ({ ...w, ours: leadsTo(root, dir, w.to) })).filter((w) => w.ours !== false);
  const ours = ways.filter((w) => w.ours);
  if (ours.length ? ours.every(writes) : ways.length > 0 && ways.every(writes)) return ours.length > 0 && ways.every(writes) ? true : 'unsure';
  return false;
}
// The headers each proxy_pass of an nginx config sends on, and to where. A
// block that sets one takes none from the block around it.
function passes(text) {
  // set_real_ip_from 0.0.0.0/0: $remote_addr is then whatever was sent.
  const believes = /^[ \t]*set_real_ip_from\s+(?:0\.0\.0\.0\/0|::\/0)\s*;/m.test(text);
  const out = [];
  const groups = new Map();
  const open = [{ own: null, pass: null }];
  const close = () => { const b = open.pop(); if (b.pass !== null) out.push({ headers: b.own ?? open.findLast((o) => o.own)?.own ?? new Map(), to: [b.pass] }); };
  for (const [, quoted, mark, word] of text.replace(/(^|\s)#.*$/gm, '$1').matchAll(/("[^"]*"|'[^']*')|([;{}])|([^\s;{}"']+)/g)) {
    const at = open.at(-1);
    if (mark === '{') { open.push({ own: null, pass: null, group: at.words?.[0] === 'upstream' ? at.words[1] : null }); at.words = []; } else if (mark === '}') { if (open.length > 1) close(); } else if (mark) {
      const [name, header, value] = at.words ?? [];
      if (name === 'proxy_set_header' && header) (at.own ??= new Map()).set(header.toLowerCase(), value === '$realip_remote_addr' ? '$remote_addr' : believes && value === '$remote_addr' ? '$sent' : value);
      if (name === 'proxy_pass') at.pass = header ?? '';
      if (name === 'server' && at.group && header) groups.set(at.group, [...groups.get(at.group) ?? [], header]);
      at.words = [];
    } else (at.words ??= []).push(quoted ? quoted.slice(1, -1) : word);
  }
  while (open.length) close();
  return out.map((w) => ({ ...w, to: w.to.flatMap((t) => groups.get(t.replace(/^https?:\/\//, '').replace(/\/.*$/, '')) ?? [t]) }));
}
// The same of a Caddyfile. Caddy writes X-Forwarded-For anew unless it is told
// which proxies in front of it to believe.
function relays(text) {
  const bare = text.replace(/(^|\s)#.*$/gm, '$1');
  const own = /\btrusted_proxies\b/.test(bare) ? [] : [['x-forwarded-for', '$remote_addr']];
  return [...bare.matchAll(/^[ \t]*reverse_proxy\b[^\n]*/gm)].map((m) => {
    const headers = new Map(own);
    const to = m[0].trim().replace(/\s*\{$/, '').split(/\s+/).slice(1).filter((w, i) => i || !/^[/@*]/.test(w));
    if (!/\{\s*$/.test(m[0])) return { headers, to };
    let depth = 1;
    for (const line of bare.slice(m.index + m[0].length).split('\n')) {
      if (/^\s*\}/.test(line) && !--depth) break;
      if (/\{\s*$/.test(line)) depth++;
      const [, more] = line.match(/^\s*to\s+(.*?)\s*$/) ?? [];
      if (more) to.push(...more.split(/\s+/));
      if (/^\s*dynamic\b/.test(line)) to.push('{dynamic}');
      const [, name, value] = line.match(/^\s*header_up\s+[+-]?([\w-]+)\s*(.*?)\s*$/) ?? [];
      if (name) headers.set(name.toLowerCase(), /^"?\{(?:remote_host|http\.request\.remote\.host)\}"?$/.test(value) && !/header_up\s+\+/.test(line) ? '$remote_addr' : value);
    }
    return { headers, to };
  });
}
// true, false, or 'unsure' where a proxy writes it and what that proxy stands
// in front of could not be told.
export const setByHost = (root, file, name) => {
  const dir = projectOf(root, file) ?? '.';
  const by = HOSTS.filter((h) => h.sets.includes(name) && PLACES[h.place].some((f) => has(root, dir, f)));
  if (by.some((h) => !elsewhereToo(root, dir, h.place))) return true;
  return setByProxy(root, dir, name) || (by.length ? 'unsure' : false);
};
// Where a request gets in only by a host name the project owns.
export const routedByHost = (root, file) => { const dir = projectOf(root, file) ?? '.'; return onCloudflare(root, file) || HOSTS.some((h) => PLACES[h.place].some((f) => has(root, dir, f)) && !elsewhereToo(root, dir, h.place)); };
