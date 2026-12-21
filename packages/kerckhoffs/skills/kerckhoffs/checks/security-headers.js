// Security headers (HDR-01 to HDR-07), configuration half, over
// lib/headers.js: what each project's own configuration sets. Seven checks:
//   csp-missing      HDR-01  no Content-Security-Policy for HTML, or one
//                            without object-src 'none' and base-uri 'none'
//   csp-unsafe       HDR-02  'unsafe-inline' or 'unsafe-eval' for scripts
//                            (script-src, or default-src without one)
//   frame-ancestors  HDR-03  a header CSP without frame-ancestors
//                            (X-Frame-Options alone is not relied upon;
//                            a meta CSP cannot carry it)
//   hsts             HDR-04  Strict-Transport-Security under a year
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
// apply to projects that serve HTML. A header set anywhere in the project
// counts as set: live mode shows whether the routes it requests get it.
// HSTS is only judged where it is set: hosts that serve HTTPS add their
// own, and browsers ignore it over plain HTTP.

import { headersOf, valuesOf, csp, anchorOf } from '../lib/headers.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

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

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const projects = headersOf(root, gaps, perFile);
  // Fingerprints name the file and the rule's scope (its source pattern),
  // never a line, with an ordinal for repeats: stable while the file is edited.
  const seen = new Map();
  const push = (check, p, key, loc, message, note) => {
    const m = META[check];
    const n = (seen.get(`${check}|${p.project}|${key}`) ?? 0) + 1;
    seen.set(`${check}|${p.project}|${key}`, n);
    if (n > 1) key = `${key}#${n}`;
    const locations = [{ file: loc.file, line: loc.line, ...(loc.column ? { column: loc.column } : {}) }];
    findings.push(finding({
      specialist: 'kerckhoffs', check, severity: m.severity,
      fingerprint: fingerprint(check, p.project, key),
      message, floor: 'security', detection: ['config'], rules: [m.rule], where: { locations },
      extension: checked({ strength: m.strength, cwe: m.cwe, ...(m.asvs ? { asvs: m.asvs } : {}), top10: m.top10, fix: { kind: 'guided', locations, note } }, loc.file),
    }));
  };
  for (const p of projects) {
    notes.push(...p.notes);
    const anchor = anchorOf(p);
    if (!anchor) { if (p.html) notes.push(`${p.project}: no header configuration Kerckhoffs reads (vercel.json, netlify.toml, _headers, firebase.json hosting, next.config headers(), a server); headers not judged`); continue; }
    const where = `${anchor.file}:${anchor.line} (${anchor.via})`;
    const header = valuesOf(p, 'content-security-policy');
    const fromHeaders = header.filter((h) => h.via !== 'meta');
    // csp-missing
    if (p.html) {
      if (!header.length) push('csp-missing', p, 'none', anchor, `${p.project === '.' ? 'The project' : p.project} serves HTML, and its header configuration sets no Content-Security-Policy (looked in ${where} and the rest of the project). With none, an injected script runs with the page's full power. Add a policy for HTML responses with at least object-src 'none' and base-uri 'none', and scripts restricted to nonces, hashes or an allow-list.`, "Add Content-Security-Policy to the catch-all rule, starting from: default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'. Tighten script-src to nonces or hashes where the host can add them.");
      for (const h of header) {
        if (h.value === null) continue;
        const d = csp(h.value);
        const objectNone = (d['object-src'] ?? (d['default-src'] ?? [])).includes("'none'");
        const baseNone = (d['base-uri'] ?? []).includes("'none'");
        if (!objectNone || !baseNone) push('csp-missing', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sets a Content-Security-Policy without ${[!objectNone && "object-src 'none'", !baseNone && "base-uri 'none'"].filter(Boolean).join(' or ')}, the minimum ASVS 3.4.3 asks for: plugins, or a <base> tag an injection adds, can still load script from elsewhere.`, `Add ${[!objectNone && "object-src 'none'", !baseNone && "base-uri 'none'"].filter(Boolean).join(' and ')} to the policy.`);
      }
    }
    // csp-unsafe
    for (const h of header) {
      if (h.value === null) continue;
      const d = csp(h.value);
      const scripts = d['script-src'] ?? d['default-src'] ?? [];
      const bad = scripts.filter((v) => ["'unsafe-inline'", "'unsafe-eval'"].includes(v.toLowerCase()));
      if (bad.length) push('csp-unsafe', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} allows ${bad.join(' and ')} for scripts${h.via === 'meta' ? ' (a meta tag in this page)' : ''}: an injected <script> or event handler runs, so the policy stops little of what it is for. Use a fresh nonce per response (script-src 'nonce-...' 'strict-dynamic') or hashes of the inline scripts, and move inline handlers into script files.`, "Replace 'unsafe-inline' with a per-response nonce or the hashes of the inline scripts, add 'strict-dynamic', and drop 'unsafe-eval' (rewrite the code that needs eval or new Function).");
    }
    // frame-ancestors: header policies only.
    if (p.html && fromHeaders.length && !fromHeaders.some((h) => h.value === null || csp(h.value)['frame-ancestors'])) {
      const h = fromHeaders[0];
      push('frame-ancestors', p, 'none', h, `${p.project === '.' ? 'The project' : p.project}'s Content-Security-Policy (${h.file}:${h.line}) has no frame-ancestors, so any site can load its pages in a frame and trick users into clicking${valuesOf(p, 'x-frame-options').length ? '; X-Frame-Options is set, but it is obsolete and not relied upon' : ''}. Add frame-ancestors 'none' (or 'self', or the hosts that may embed it) to the header policy; a meta tag cannot carry it.`, "Add frame-ancestors 'none' to the header policy (or 'self' or the hosts that embed the pages).");
    }
    // hsts
    for (const h of valuesOf(p, 'strict-transport-security')) {
      if (h.value === null) continue;
      const age = Number(h.value.match(/max-age\s*=\s*"?(\d+)/i)?.[1] ?? NaN);
      if (Number.isNaN(age) || age < YEAR) push('hsts', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sends Strict-Transport-Security with ${Number.isNaN(age) ? 'no max-age' : `max-age=${age} (${Math.round(age / 86400)} days)`}: under the year ASVS 3.4.1 asks for, so a user who has not visited for a while can be downgraded to plain HTTP. Use max-age=63072000 (two years), with includeSubDomains where every subdomain serves HTTPS.`, 'Set max-age to at least 31536000 (two years, 63072000, is the cheat sheet\'s value), with includeSubDomains once every subdomain serves HTTPS.');
    }
    // nosniff
    const sniff = valuesOf(p, 'x-content-type-options');
    if (!sniff.length) push('nosniff', p, 'none', anchor, `${p.project === '.' ? 'The project' : p.project} sets no X-Content-Type-Options (looked in ${where} and the rest of the project), so a browser may run an uploaded or mis-typed response as a script or a page. Send X-Content-Type-Options: nosniff on every response.`, 'Add X-Content-Type-Options: nosniff to the catch-all rule (or the server\'s headers for every response).');
    else for (const h of sniff) if (h.value !== null && h.value.trim().toLowerCase() !== 'nosniff') push('nosniff', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sets X-Content-Type-Options to something other than nosniff, which browsers ignore.`, 'Set the value to nosniff.');
    // referrer-policy
    const refs = valuesOf(p, 'referrer-policy');
    if (!refs.length) push('referrer-policy', p, 'none', anchor, `${p.project === '.' ? 'The project' : p.project} sets no Referrer-Policy (looked in ${where} and the rest of the project). Browsers default to strict-origin-when-cross-origin today, but older ones send full URLs, paths and query strings included, to every site a page links to. Send Referrer-Policy: strict-origin-when-cross-origin or stricter.`, 'Add Referrer-Policy: strict-origin-when-cross-origin (or no-referrer, same-origin, strict-origin).');
    else for (const h of refs) {
      if (h.value === null) continue;
      const last = h.value.split(',').map((v) => v.trim().toLowerCase()).filter(Boolean).at(-1);
      if (!STRONG_REFERRER.has(last)) push('referrer-policy', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sets Referrer-Policy: ${last}, which sends full URLs, paths and query strings included, to other sites. Use strict-origin-when-cross-origin or stricter.`, 'Set Referrer-Policy to strict-origin-when-cross-origin, or no-referrer, same-origin or strict-origin.');
    }
    // stack-headers
    for (const h of valuesOf(p, 'x-powered-by')) push('stack-headers', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sends X-Powered-By${h.value ? `: ${h.value}` : ''}, telling every visitor which stack to look up advisories for. Remove it.`, 'Remove the header.');
    if (p.express && !p.poweredByOff) push('stack-headers', p, 'express', p.express, `${p.express.file}:${p.express.line} creates an Express app that sends X-Powered-By: Express on every response, since nothing turns it off. Call app.disable('x-powered-by'), or use helmet().`, "Add app.disable('x-powered-by') after creating the app (helmet() does it too).");
    for (const h of valuesOf(p, 'server')) if (h.value && /\d/.test(h.value)) push('stack-headers', p, `${h.file}#${h.scope}`, h, `${h.file}:${h.line} sends a Server header with a version (${h.value}), telling every visitor which advisories apply. Remove it or drop the version.`, 'Remove the Server header, or set it to a value without a product version.');
  }
  return { findings, run: { projects: projects.length, notes }, incomplete: gaps };
}
