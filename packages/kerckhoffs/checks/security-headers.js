// Security headers (HDR-01 to HDR-07), configuration half, over
// lib/headers.js: what each project's own configuration sets. Seven checks:
//   csp-missing      HDR-01  no Content-Security-Policy for HTML, or one
//                            without object-src 'none' and base-uri 'none'
//                            or 'self' (no other site's <base> either way)
//   csp-unsafe       HDR-02  'unsafe-inline' or 'unsafe-eval' for scripts
//                            (script-src, or default-src without one)
//   frame-ancestors  HDR-03  a header CSP without frame-ancestors
//                            (X-Frame-Options alone is not relied upon;
//                            a meta CSP cannot carry it)
//   hsts             HDR-04  Strict-Transport-Security with no period or 0;
//                            a warning for one under a year
//   nosniff          HDR-05  no X-Content-Type-Options: nosniff
//   referrer-policy  HDR-06  none, or one weaker than
//                            strict-origin-when-cross-origin
//   stack-headers    HDR-07  X-Powered-By sent (set, or Express's default
//                            left on), or a Server header with a version
// Judged per project where Kerckhoffs can see where headers are set: a
// header table (vercel.json, netlify.toml, _headers, firebase.json
// hosting, next.config headers()) or a server in the code. A project with
// neither gets a note: its host may set headers Kerckhoffs cannot read,
// and live mode (--live) shows what is actually served. The CSP checks
// apply to projects that serve HTML, and Referrer-Policy to those that send a
// page at all. A header set anywhere in the project counts as set: live mode
// shows whether the routes it requests get it. One that is only named, in code
// that may answer a single route or in a web server's configuration, leaves
// its absence to be checked by hand; so does a server that listens on this
// machine alone, which is a tool or has something in front of it.
// HSTS is only judged where it is set: hosts that serve HTTPS add their
// own, and browsers ignore it over plain HTTP.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { CATCH_ALL, headersOf, valuesOf, csp, anchorOf, onlyItsOwn } from '../lib/headers.js';
import { perFile, decode } from '../lib/isolate.js';
import { walk } from '../lib/env.js';
import { byHand } from '../lib/by-hand.js';
import { isTest, isTool } from '../lib/aside.js';
import { aside, proved } from '../lib/quiet.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { forEvery } from '../lib/stands-there.js';

export const CHECKS = ['csp-missing', 'csp-unsafe', 'frame-ancestors', 'hsts', 'nosniff', 'referrer-policy', 'stack-headers'];
export const META = {
  'csp-missing': { rule: 'HDR-01', strength: 'SHOULD', severity: 'warning', cwe: ['CWE-693'], asvs: ['v5.0.0-3.4.3'], top10: ['A06:2025'] },
  'csp-unsafe': { rule: 'HDR-02', strength: 'SHOULD', severity: 'warning', cwe: [], top10: [] },
  'frame-ancestors': { rule: 'HDR-03', strength: 'SHOULD', severity: 'warning', cwe: ['CWE-1021'], asvs: ['v5.0.0-3.4.6'], top10: ['A06:2025'] },
  hsts: { rule: 'HDR-04', strength: 'MUST', severity: 'error', cwe: ['CWE-319'], asvs: ['v5.0.0-3.4.1'], top10: ['A04:2025'] },
  nosniff: { rule: 'HDR-05', strength: 'SHOULD', severity: 'warning', cwe: [], asvs: ['v5.0.0-3.4.4'], top10: [] },
  'referrer-policy': { rule: 'HDR-06', strength: 'SHOULD', severity: 'warning', cwe: [], asvs: ['v5.0.0-3.4.5'], top10: [] },
  'stack-headers': { rule: 'HDR-07', strength: 'SHOULD', severity: 'warning', cwe: ['CWE-497'], asvs: ['v5.0.0-13.4.6'], top10: ['A01:2025'] },
};
const STRONG_REFERRER = new Set(['no-referrer', 'same-origin', 'strict-origin', 'strict-origin-when-cross-origin']);
const YEAR = 31536000;
// A policy that is put on at once stops what the app itself loads: its own start script, where that stands in the page.
const startPolicy = (next) => `Send it first as Content-Security-Policy-Report-Only, which blocks nothing and names in the browser's console what it would stop. Begin with: object-src 'none'; base-uri 'self'; frame-ancestors 'self'. Then add script-src with a nonce or hashes: script-src 'self' alone stops every script that stands in the page${next ? ", and Next.js starts its pages with such scripts (a nonce there needs pages that are rendered for each request)" : ', which many frameworks start their pages with'}. Before you add default-src 'self', name the hosts that images, fonts, styles and calls come from. Send it as Content-Security-Policy once nothing that the app needs is named any more.`;
// Where another line sets the header, adding it once more is the second step and not the first.
const lookFirst = (p, name, note) => { const at = p.off.has(name) ? null : p.partly.find((h) => h.name === name); return at ? `Look at ${at.file}:${at.line} first: where every page that visitors open gets the header from there, change nothing. Where one does not: ${note[0].toLowerCase()}${note.slice(1)}` : note; };

// Whether a project's _headers file is Cloudflare Pages', which sends nosniff
// and strict-origin-when-cross-origin with every file unless told otherwise.
function onPages(root, p) {
  const dir = p.project === '.' ? '' : `${p.project}/`;
  const read = (f) => { try { return decode(readFileSync(join(root, f))); } catch { return ''; } };
  if (['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'].some((n) => /pages_build_output_dir/.test(read(dir + n)))) return true;
  const deploys = /\bwrangler\b[^\n]*\bpages\s+(?:deploy|publish)\b|\bpages\s+deploy\b|cloudflare\/pages-action/;
  if (deploys.test(read(`${dir}package.json`))) return true;
  if (!existsSync(join(root, '.github', 'workflows'))) return false;
  return walk(join(root, '.github', 'workflows'), (n) => /\.ya?ml$/.test(n)).map((f) => read(posix.join('.github/workflows', f))).some((t) => deploys.test(t) && (!dir || t.includes(p.project)));
}

// Why a header no configuration sets may be sent all the same, or null.
function maybeSent(root, p, name, anchor) {
  const at = p.partly.find((h) => h.name === name);
  if (at && !p.off.has(name)) {
    const all = /(?:^|\/)_headers$/.test(anchor.file) && !walk(join(root, posix.dirname(anchor.file)), (n) => /\.(?:x?html?|svelte|astro|vue|mdx?|njk|hbs|ejs)$/i.test(n)).length && forEvery(root, at.file, at.line);
    if (all) return `${at.file}:${at.line} sets one in what ${at.file}:${all} runs for every path, and no page stands in the folder of ${anchor.file}. What is left to see is whether a page is answered before line ${all}, or put into that folder by a build`;
    return { place: at, why: `${at.file}:${at.line} sets one, and whether every answer gets it was not seen` };
  }
  if (name === 'content-security-policy' && anchor.sends && !p.anchors.some((a) => a.via === 'server' && !a.sends)) return `the server at ${anchor.file}:${anchor.line} ${anchor.sends}, and was seen to send no page`;
  if (anchor.elsewhere) return `headers() in ${anchor.file} takes its rules from somewhere else, which was not followed`;
  if (anchor.local) return `the server at ${anchor.file}:${anchor.line} listens on this machine alone, so it is a tool of the project's own, or something stands in front of it that may set the header`;
  return null;
}

// Where the header would be set, as the one that sets none, and whether any
// other file names it. A report of a header that is sent nowhere says "sets no",
// which the live probe can refute (cli/src/run/live-proof.ts).
function setsNo(p, name, anchor) {
  const at = p.off.has(name.toLowerCase()) ? null : p.partly.find((h) => h.name === name.toLowerCase());
  const by = anchor.via === 'server' ? `the server at ${anchor.file}:${anchor.line} sets no ${name}` : `${anchor.file} sets no ${name}${anchor.via === 'next.config' ? ', as it has no headers()' : ''}`;
  const whole = p.project === '.' ? '' : ` in ${p.project}`;
  return `${by}${at ? `, and ${at.file}:${at.line} sets one` : `, and no other file that was read${whole} sets one`}`;
}
// A test's server, where the app's own code names the header: nothing is missing.
const ownSets = (p, name, anchor) => isTest(anchor.file) && valuesOf(p, name).find((h) => h.value?.trim() && !partly(h, p) && !isTest(h.file) && !isTool(h.file)) || null;
const capital = (s) => (s.startsWith('the ') ? `T${s.slice(1)}` : s);

// apps/compiler/server.js in a repository with one package.json: what
// apps/site sends is none of its answers.
const partOf = (file) => file.match(/^(?:.*\/)?(?:apps|packages|services)\/[^/]+\//)?.[0] ?? '';
const sendsPages = (p, anchor) => p.pages.some((f) => f.startsWith(partOf(anchor.file)));

// What may load a script once a page's <base> points elsewhere: a nonce, a
// hash or a wildcard trusts the address the page ends up with, a list of hosts does not.
const FROM_LIST = (d) => { const v = d['script-src'] ?? d['default-src']; return !!v?.length && !v.some((x) => /^'(?:nonce-|sha\d|strict-dynamic|unsafe-inline)|^(?:\*|https?:|data:|blob:)$/i.test(x)); };

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const projects = headersOf(root, gaps, perFile);
  judge(root, projects, notes, (f, doubt) => findings.push(doubt ? byHand(f, doubt) : f));
  const said = new Set(findings.map((f) => f.fingerprint));
  judge(root, headersOf(root, [], perFile, true), [], (f, doubt) => {
    const { file } = f.where.locations[0];
    if (said.has(f.fingerprint)) return;
    if (isTest(file) && /\.[cm]?[jt]s$/.test(file) && onlyItsOwn(decode(readFileSync(join(root, file)))) && proved({ check: f.check, file, line: f.where.locations[0].line }, 'the server is made inside a test, on a port the system picks or for this machine alone, and no visitor reaches it', f.where.locations[0])) return;
    if (isTest(file) || isTool(file)) findings.push(aside(f, 'by its path it is a test, a fixture or a tool that the repository carries, and whether anything serves people from there was not seen'));
    else findings.push(byHand(f, doubt ?? 'no server was read here but that of a test or a tool, so which answers carry this was not seen'));
  });
  return { findings, run: { projects: projects.length, notes }, incomplete: gaps };
}

// One route's answer, or some of the paths of a table of headers.
const partly = (h, p) => !!h.one || h.via === 'meta' && (p.documents ?? []).some((file) => !valuesOf(p, h.name).some((x) => x.via === 'meta' && x.file === file)) || h.via !== 'meta' && !!h.scope && !CATCH_ALL.test(h.scope) && !/\(\?!/.test(h.scope);
const UNREAD = 'the value is not written out where it is set';

// What another folder's server sends, for pages whose own folder has no server.
function setBeside(projects, p) {
  for (const q of projects) {
    const h = q !== p && [...valuesOf(q, 'content-security-policy').filter((x) => x.via !== 'meta'), ...q.partly.filter((x) => x.name === 'content-security-policy')][0];
    if (h) return { place: h, why: `${h.file}:${h.line} sets one, and whether the server there sends these pages was not followed` };
  }
  return null;
}

function judge(root, projects, notes, tell) {
  // Fingerprints name the file and the rule's scope (its source pattern),
  // never a line, with an ordinal for repeats: stable while the file is edited.
  const seen = new Map();
  // unsent: the header is on no answer at all, or the one this is about is on every one, so that any answer can show it.
  const push = (check, p, key, loc, message, note, doubt = null, { severity = META[check].severity, unsent = false } = {}) => {
    const m = META[check];
    const n = (seen.get(`${check}|${p.project}|${key}`) ?? 0) + 1;
    seen.set(`${check}|${p.project}|${key}`, n);
    if (n > 1) key = `${key}#${n}`;
    const locations = [{ file: loc.file, line: loc.line, ...(loc.column ? { column: loc.column } : {}) }];
    const f = finding({
      specialist: 'kerckhoffs', check, severity,
      fingerprint: fingerprint(check, p.project, key),
      message, floor: 'security', detection: ['config'], rules: [m.rule], where: { locations },
      extension: checked({ strength: m.strength, cwe: m.cwe, ...(unsent ? { onEveryAnswer: true } : {}), ...(doubt?.place ? { setAt: { file: doubt.place.file, line: doubt.place.line } } : {}), ...(m.asvs ? { asvs: m.asvs } : {}), top10: m.top10, fix: { kind: 'guided', locations, note } }, loc.file),
    });
    tell(f, doubt?.why ?? doubt);
  };
  // A value that is put together as the server runs.
  const unread = (check, p, h, name) => push(check, p, `${h.file}#${h.scope}#unread`, h, `${h.file}:${h.line} sets ${name} to a value that is not written out there, so what it says was not read. Look at what is sent.`, `Look at the ${name} that the running site answers with.`, UNREAD);
  for (const p of projects) {
    notes.push(...p.notes);
    const anchor = anchorOf(p);
    if (!anchor && !valuesOf(p, 'content-security-policy').length) {
      const off = (p.html || p.pages.length) && p.off.get('content-security-policy');
      const name = p.project === '.' ? 'The project' : p.project;
      const note = `Give every page a Content-Security-Policy. ${startPolicy(false)}`;
      if (off) push('csp-missing', p, 'none', off, `${name} serves HTML, and ${off.file}:${off.line} tells helmet() to send no Content-Security-Policy, which nothing else that was read sets for every page. With none, an injected script runs with the page's full power. Give helmet() a policy with at least object-src 'none' and base-uri 'none', and scripts restricted to nonces, hashes or an allow-list.`, note, null, { unsent: true });
      // The only server that was read is a test's: the page is what is left to
      // say it of, as it could carry a policy itself.
      else if (p.tested && p.page) push('csp-missing', p, 'none', p.page, `${p.page.file} is a page with no Content-Security-Policy of its own${maybeSent(root, p, 'content-security-policy', p.page) ?? setBeside(projects, p) ? '' : `, and nothing that was read in ${name === 'The project' ? 'the project' : name} sets one`}. Where none is sent with it, an injected script runs with the page's full power. Add a policy where the page is served, with at least object-src 'none' and base-uri 'none', and scripts restricted to nonces, hashes or an allow-list.`, note, maybeSent(root, p, 'content-security-policy', p.page) ?? setBeside(projects, p));
    }
    if (!anchor) { if (p.html) notes.push(`${p.project}: no header configuration Kerckhoffs reads (vercel.json, netlify.toml, _headers, firebase.json hosting, next.config headers(), a server); headers not judged`); continue; }
    const where = `${anchor.file}:${anchor.line} (${anchor.via})`;
    const header = valuesOf(p, 'content-security-policy');
    const fromHeaders = header.filter((h) => h.via !== 'meta');
    const tables = p.anchors.some((a) => a.via !== 'server');
    // Two policies in one project: which answers get which is not read.
    const another = (h) => { const o = h.via === 'meta' ? null : fromHeaders.find((x) => x !== h && x.value?.trim() && x.value !== h.value); return o ? `${o.file}:${o.line} sets another policy, and which answers get which of the two was not followed` : null; };
    // csp-missing
    const servers = new Set(p.anchors.filter((a) => a.via === 'server').map((a) => a.file));
    const testOnly = (check, name) => { const own = ownSets(p, name, anchor); return !!own && proved({ check, file: anchor.file, line: anchor.line }, "the server is a test's, and the app's own code sets the header", { file: own.file, line: own.line }); };
    const isSet = (check, name, all) => { const sent = all.filter((x) => x.value?.trim()); const h = sent.find((x) => !partly(x, p)) ?? sent[0]; if (!h || testOnly(check, all[0].name)) return; if (partly(h, p)) { if (all.some((x) => x.value === null && !partly(x, p))) return; push(check, p, 'some', anchor, `${h.file}:${h.line} sets ${name} for ${h.one ? 'the answer of one route' : h.scope}, and nothing that was read sets it for all.`, `Send ${name} with every answer.`, 'which answers need it was not followed'); return; } if (servers.size > 1 && h.file !== anchor.file && servers.has(anchor.file)) push(check, p, 'other', anchor, `${where} is one of ${servers.size} servers here, and ${name} is set at ${h.file}:${h.line}.`, `Send ${name} from each server that a browser can reach.`, 'which of the servers send it was not followed'); else proved({ check, file: anchor.file, line: anchor.line }, `${name} is set`, { file: h.file, line: h.line }); };
    if (p.html) {
      isSet('csp-missing', 'a Content-Security-Policy', header);
      if (!header.length) push('csp-missing', p, 'none', anchor, `${p.project === '.' ? 'The project' : p.project} serves HTML, and ${setsNo(p, 'Content-Security-Policy', anchor)}. Where none is sent, an injected script runs with the page's full power. Add a policy for HTML responses with at least object-src 'none' and base-uri 'none', and scripts restricted to nonces, hashes or an allow-list.`, lookFirst(p, 'content-security-policy', `${CATCH_ALL.test(anchor.scope ?? '') ? 'Add a policy to the catch-all rule' : anchor.via === 'next.config' ? `Add headers() to ${posix.basename(anchor.file)} with a rule for every path that sends a policy` : 'Send a policy with every page'}. ${startPolicy(anchor.via.startsWith('next.config'))}`), maybeSent(root, p, 'content-security-policy', anchor) ?? (p.html === 'handed on' ? `${p.handsOn.file}:${p.handsOn.line} sends a page that its caller names, and no page or template was seen here, so which pages the server sends, if any, is not known` : null) ?? (tables || sendsPages(p, anchor) ? null : `the server at ${anchor.file}:${anchor.line} was seen to send no page, and what serves the project's HTML was not seen`), { unsent: true });
      for (const h of header) {
        if (h.value === null) { unread('csp-missing', p, h, 'the Content-Security-Policy'); continue; }
        const d = csp(h.value);
        // A sandbox in a meta tag is not heeded.
        if (d.sandbox && !d.sandbox.some((v) => /^allow-scripts$/i.test(v)) && h.via !== 'meta' && proved({ check: 'csp-missing', file: h.file, line: h.line }, 'its sandbox lets no script run', { file: h.file, line: h.line })) continue;
        const plugins = d['object-src'] ?? d['default-src'];
        const objectNone = !!plugins?.includes("'none'");
        const ownPlugins = !!plugins?.length && plugins.every((v) => v.toLowerCase() === "'self'");
        const base = d['base-uri'];
        const baseNone = !!base && base.every((v) => ["'none'", "'self'"].includes(v.toLowerCase()));
        if (base && baseNone && !base.some((v) => v.toLowerCase() === "'none'") && objectNone) proved({ check: 'csp-missing', file: h.file, line: h.line }, "its base-uri allows this site's own address alone", { file: h.file, line: h.line });
        if (objectNone && baseNone) continue;
        const fromList = !baseNone && !base && FROM_LIST(d);
        const lacks = [!objectNone && "object-src 'none'", !baseNone && "base-uri 'none'"].filter(Boolean);
        const open = [
          !objectNone && (ownPlugins ? `plugins load from this site alone, by its ${d['object-src'] ? 'object-src' : 'default-src'}` : 'a plugin that an injection adds can load from elsewhere'),
          !baseNone && (fromList ? 'a <base> tag that points elsewhere loads no script, as scripts come from a list of hosts only' : 'a <base> tag that an injection adds can point the scripts of the page at another site'),
        ].filter(Boolean).join(', and ');
        const closed = (objectNone || ownPlugins) && (baseNone || fromList);
        push('csp-missing', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sets a Content-Security-Policy without ${lacks.join(' or ')}, the minimum ASVS 3.4.3 asks for: ${open}.`, `Add ${lacks.join(' and ')} to the policy. Look first for an <object>, an <embed> or a <base> in the pages: what one of these needs has to be named instead of 'none'.`, closed ? 'what the policy leaves out is closed by another part of it' : another(h));
      }
    }
    // csp-unsafe
    for (const h of header) {
      if (h.value === null) continue;
      const d = csp(h.value);
      const scripts = d['script-src'] ?? d['default-src'] ?? [];
      const bad = scripts.filter((v) => ["'unsafe-inline'", "'unsafe-eval'"].includes(v.toLowerCase()));
      if (bad.length) push('csp-unsafe', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} allows ${bad.join(' and ')} for scripts${h.via === 'meta' ? ' (a meta tag in this page)' : ''}: an injected <script> or event handler runs, so the policy stops little of what it is for. Use a fresh nonce per response (script-src 'nonce-...' 'strict-dynamic') or hashes of the inline scripts, and move inline handlers into script files.`, "Replace 'unsafe-inline' with a per-response nonce or the hashes of the inline scripts, and drop 'unsafe-eval' once no code needs eval or new Function. Move handlers that stand in the HTML (onclick=) into script files first: a nonce does not cover them. 'strict-dynamic' makes browsers pass over a list of hosts, so add it only where each script is loaded by one that has the nonce. Try the new policy as Content-Security-Policy-Report-Only before it takes the old one's place.", another(h));
    }
    // frame-ancestors: header policies only.
    if (p.html && fromHeaders.length && !fromHeaders.some((h) => h.value === null || csp(h.value)['frame-ancestors'])) {
      const h = fromHeaders[0];
      push('frame-ancestors', p, 'none', h, `${p.project === '.' ? 'The project' : p.project}'s Content-Security-Policy (${h.file}:${h.line}) has no frame-ancestors, so any site can load its pages in a frame and trick users into clicking${valuesOf(p, 'x-frame-options').length ? '; X-Frame-Options is set, but it is obsolete and not relied upon' : ''}. Add frame-ancestors 'none' (or 'self', or the hosts that may embed it) to the header policy; a meta tag cannot carry it.`, "Add frame-ancestors to the header policy: 'none' where no page is shown in a frame, 'self' where the app frames its own, and the hosts by name where others embed it.");
    }
    // hsts
    for (const h of valuesOf(p, 'strict-transport-security')) {
      if (h.value === null) { unread('hsts', p, h, 'Strict-Transport-Security'); continue; }
      const age = Number(h.value.match(/max-age\s*=\s*"?(\d+)/i)?.[1] ?? NaN);
      const days = Math.round(age / 86400);
      const sent = `${h.file}:${h.line} sends Strict-Transport-Security with`;
      // A short period protects whoever comes back within it, and is how a site begins.
      const said = Number.isNaN(age) ? `${sent} no max-age, so browsers ignore it: a user can be downgraded to plain HTTP.`
        : age === 0 ? `${sent} max-age=0, which tells browsers to forget that this site is HTTPS only: a user can be downgraded to plain HTTP.`
          : `${sent} max-age=${age} (${days ? `${days} day${days === 1 ? '' : 's'}` : 'less than a day'}), under the year ASVS 3.4.1 asks for. Whoever comes back within that time is protected; whoever stays away longer can be downgraded to plain HTTP on a network that someone else controls.`;
      if (!(age >= YEAR)) push('hsts', p, `${h.file}#${h.scope}`, h, `${said} Use max-age=63072000 (two years) once every page works over HTTPS, with includeSubDomains where every subdomain serves HTTPS.`, 'See first that every page works over HTTPS: a browser that was told keeps to it for the whole period. Then set max-age to at least 31536000 (two years, 63072000, is the cheat sheet\'s value), with includeSubDomains once every subdomain serves HTTPS.', null, { severity: age > 0 ? 'warning' : 'error' });
    }
    // nosniff
    const sniff = valuesOf(p, 'x-content-type-options');
    const byHost = anchor.via === '_headers' && onPages(root, p);
    const hosted = byHost ? 'a script here deploys to Cloudflare Pages, which sends one with every file itself, and whether this is where the site is served from was not seen' : null;
    isSet('nosniff', 'X-Content-Type-Options', sniff);
    if (!sniff.length) { if (!testOnly('nosniff', 'x-content-type-options')) push('nosniff', p, 'none', anchor, `${capital(setsNo(p, 'X-Content-Type-Options', anchor))}. Without it, a browser may run an uploaded or mis-typed response as a script or a page. Send X-Content-Type-Options: nosniff on every response.`, lookFirst(p, 'x-content-type-options', 'Send X-Content-Type-Options: nosniff with every response. See that scripts and styles are sent with their own content type: with this header a browser runs no other.'), maybeSent(root, p, 'x-content-type-options', anchor) ?? hosted, { unsent: true }); }
    else for (const h of sniff) if (h.value === null) unread('nosniff', p, h, 'X-Content-Type-Options'); else if (h.value.trim().toLowerCase() !== 'nosniff') push('nosniff', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sets X-Content-Type-Options to something other than nosniff, which browsers ignore.`, 'Set the value to nosniff.');
    // referrer-policy
    const refs = valuesOf(p, 'referrer-policy');
    const pageless = !tables && !p.html && !p.pages.length ? 'no page that it serves was seen, and the policy matters only for pages' : null;
    isSet('referrer-policy', 'Referrer-Policy', refs);
    if (!refs.length) { if (!testOnly('referrer-policy', 'referrer-policy')) push('referrer-policy', p, 'none', anchor, `${capital(setsNo(p, 'Referrer-Policy', anchor))}. Browsers default to strict-origin-when-cross-origin today, but older ones send full URLs, paths and query strings included, to every site a page links to. Send Referrer-Policy: strict-origin-when-cross-origin or stricter.`, lookFirst(p, 'referrer-policy', 'Add Referrer-Policy: strict-origin-when-cross-origin, which is what browsers of today do by themselves.'), maybeSent(root, p, 'referrer-policy', anchor) ?? hosted ?? pageless, { unsent: true }); }
    else for (const h of refs) {
      if (h.value === null) { unread('referrer-policy', p, h, 'Referrer-Policy'); continue; }
      const last = h.value.split(',').map((v) => v.trim().toLowerCase()).filter(Boolean).at(-1);
      if (!STRONG_REFERRER.has(last)) push('referrer-policy', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sets Referrer-Policy: ${last}, which sends full URLs, paths and query strings included, to other sites. Use strict-origin-when-cross-origin or stricter.`, 'Set Referrer-Policy to strict-origin-when-cross-origin, or no-referrer, same-origin or strict-origin.');
    }
    // stack-headers
    for (const h of valuesOf(p, 'x-powered-by')) push('stack-headers', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sends X-Powered-By${h.value ? `: ${h.value}` : ''}, telling every visitor which stack to look up advisories for. Remove it.`, 'Remove the header.');
    if (p.express && !p.poweredByOff) push('stack-headers', p, 'express', p.express, `${p.express.file}:${p.express.line} creates an Express app that sends X-Powered-By: Express on every response, since nothing turns it off. Call app.disable('x-powered-by'), or use helmet().`, "Add app.disable('x-powered-by') after creating the app (helmet() does it too).", null, { unsent: true });
    for (const h of valuesOf(p, 'server')) if (h.value && /\d/.test(h.value)) push('stack-headers', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sends a Server header with a version (${h.value}), telling every visitor which advisories apply. Remove it or drop the version.`, 'Remove the Server header, or set it to a value without a product version.');
  }
}
