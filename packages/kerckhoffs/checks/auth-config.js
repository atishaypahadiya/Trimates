// auth-config (ATH-01) and auth-implicit-flow (ATH-02): the Supabase Auth
// settings that decide whether an account can be taken over.
//
// auth-config reads each Supabase project's supabase/config.toml [S59], the
// file that sets the local stack, and the hosted project too where the owner
// applies it there; every finding says it read config.toml. Warnings:
//   - a wildcard in the host of auth.site_url or an additional redirect URL
//     (outside localhost): * and ** match across a host's labels, so a page
//     on any matching host, such as another app on a shared preview domain,
//     can receive a sign-in link's tokens [S108];
//   - an http:// site or redirect URL outside localhost: the tokens travel
//     in clear text;
//   - auth.enable_refresh_token_rotation = false: "the refresh token will
//     never expire" [S59];
//   - auth.email.double_confirm_changes = false: an email change needs only
//     the new address to confirm, so whoever holds a session can move the
//     account to an address they control [S59].
// Info, since several are the CLI's own defaults and none is wrong for a
// local stack: auth.email.enable_confirmations = false while email sign-ups
// are on (anyone can sign up as anyone's address); secure_password_change
// = false; jwt_expiry or otp_expiry over an hour.
// Not read: minimum password length and leaked-password protection, which
// the config reference does not list, and MFA, which no key enforces.
//
// auth-implicit-flow: a Supabase client created with flowType 'implicit'
// written out, in source that is not a test: sign-in links and OAuth then
// return the tokens in the URL fragment [S109], where browser history and
// shared screenshots keep them; the PKCE flow returns a one-time code
// instead [S110]. Only the written option is read; what a library defaults
// to is not assumed.

import { readFileSync } from 'node:fs';
import { posix, join } from 'node:path';
import { projects } from '../lib/supabase.js';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { perFile, decode } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { outsideRoutes } from '../lib/aside.js';

export const CHECKS = ['auth-config', 'auth-implicit-flow'];
const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/;
const TESTY = outsideRoutes(/(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|spec|stories)\.[a-z]+$/i);
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;
const HOUR = 3600;
const REDIRECT = { cwe: ['CWE-601'], top10: ['A01:2025'] };
const EXPIRY = { cwe: ['CWE-613'], top10: ['A07:2025'] };
const AUTHN = { cwe: ['CWE-287'], top10: ['A07:2025'] };
const MAPS = {
  'auth.site_url': REDIRECT, 'auth.additional_redirect_urls': REDIRECT,
  'auth.enable_refresh_token_rotation': EXPIRY, 'auth.jwt_expiry': EXPIRY, 'auth.email.otp_expiry': EXPIRY,
  'auth.email.double_confirm_changes': AUTHN, 'auth.email.enable_confirmations': AUTHN, 'auth.email.secure_password_change': AUTHN,
};

const text = (v) => (v && typeof v === 'object' && typeof v.s === 'string' ? v.s : null);
const bool = (v) => (v === 'true' ? true : v === 'false' ? false : null);
const int = (v) => (typeof v === 'string' && /^[+]?\d+$/.test(v) ? Number(v) : null);

// The host of a URL as written: what lies between :// and the next /, ?
// or #, with any user part dropped. null for a URL with no ://.
function hostOf(url) {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)/.exec(url);
  if (!m) return null;
  return { scheme: m[1].toLowerCase(), authority: m[2], host: m[2].slice(m[2].lastIndexOf('@') + 1) };
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const read = [];
  for (const p of projects(root)) perFile(gaps, p.dir || '.', () => {
    if (!p.config.found) return;
    const file = posix.join(p.dir, 'config.toml');
    const auth = p.config.auth;
    read.push({ config: file, settings: auth.size });
    const push = (key, severity, sub, message, note) => {
      const line = auth.get(key).line;
      const locations = [{ file, line }];
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: 'auth-config',
        severity,
        fingerprint: fingerprint('auth-config', p.dir || '.', key, ...(sub ? [sub] : [])),
        message: `${file}:${line} sets ${key}: ${message} Kerckhoffs read this from config.toml, which sets the local stack, and the hosted project too where you apply it there; check the hosted project's Auth settings in the dashboard as well.`,
        floor: 'security',
        detection: ['config'],
        rules: ['ATH-01'],
        where: { locations },
        extension: checked({ strength: severity === 'info' ? 'SHOULD' : 'MUST', ...MAPS[key], supabase: p.dir || '.', setting: key, fix: { kind: 'guided', locations, note } }, file),
      }));
    };
    const urls = [];
    if (auth.has('auth.site_url')) {
      const v = text(auth.get('auth.site_url').value);
      if (v === null) notes.push(`${file}: auth.site_url is not a string; not judged`);
      else urls.push({ key: 'auth.site_url', url: v });
    }
    if (auth.has('auth.additional_redirect_urls')) {
      const v = auth.get('auth.additional_redirect_urls').value;
      if (!Array.isArray(v) || v.some((x) => text(x) === null)) notes.push(`${file}: auth.additional_redirect_urls is not a list of strings; not judged`);
      else for (const x of v) urls.push({ key: 'auth.additional_redirect_urls', url: text(x) });
    }
    for (const { key, url } of urls) {
      const h = hostOf(url);
      // No scheme: the whole entry is matched as a pattern, so any wildcard
      // before its first / can stand for a host.
      const authority = h ? h.authority : url.split('/')[0];
      const glob = /[*?[\]{}]/.test(authority) || /@/.test(authority);
      if (!h && !glob) { notes.push(`${file}: ${key} holds an entry with no scheme://; not judged`); continue; }
      // Wildcards in a loopback host's port alone match nothing else.
      // A literal port only: a wildcard there can match user@ and another host.
      if (h && !h.authority.includes('@') && LOOPBACK.test(h.authority.replace(/:\d+$/, ''))) continue;
      if (glob) {
        push(key, 'warning', url, `the URL ${url} has a wildcard (or a user part) before its path, so a sign-in, magic-link or password-reset redirect may go to any host it matches, and the page there receives the user's tokens. On a shared domain (a preview host, a platform subdomain) anyone can deploy such a page.`,
          'List each host exactly, with the path you redirect to; keep wildcards for a host you alone control, or for localhost.');
      } else if (h.scheme === 'http') {
        push(key, 'warning', url, `the URL ${url} is http://, so the tokens a sign-in link carries to it cross the network unencrypted.`,
          'Use the https:// URL of the site. http:// is fine for localhost only.');
      }
    }
    const flag = (key) => (auth.has(key) ? bool(auth.get(key).value) : null);
    if (flag('auth.enable_refresh_token_rotation') === false) {
      push('auth.enable_refresh_token_rotation', 'warning', null, 'false, so a refresh token never expires: one that leaks keeps minting sessions until the user signs out everywhere.',
        'Set auth.enable_refresh_token_rotation = true (the default), so each refresh token is used once.');
    }
    if (flag('auth.email.double_confirm_changes') === false) {
      push('auth.email.double_confirm_changes', 'warning', null, 'false, so an email change needs only the new address to confirm it: whoever holds a session, stolen or left open, can move the account to an address they control and then reset its password.',
        'Set auth.email.double_confirm_changes = true (the default), so the old address confirms the change too.');
    }
    const signup = p.config.signup && flag('auth.email.enable_signup') !== false;
    if (signup && flag('auth.email.enable_confirmations') === false) {
      push('auth.email.enable_confirmations', 'info', null, 'false while email sign-ups are on, so anyone can sign up with another person\'s address and use the account without ever opening that inbox. It is the CLI\'s default for the local stack.',
        'Set auth.email.enable_confirmations = true for any project real users sign up to.');
    }
    if (flag('auth.email.secure_password_change') === false) {
      push('auth.email.secure_password_change', 'info', null, 'false, so a session of any age can change the password without signing in again: a stolen session becomes the account. It is the CLI\'s default.',
        'Set auth.email.secure_password_change = true, so a session over 24 hours old must reauthenticate first.');
    }
    for (const key of ['auth.jwt_expiry', 'auth.email.otp_expiry']) {
      if (!auth.has(key)) continue;
      const n = int(auth.get(key).value);
      if (n === null) { notes.push(`${file}: ${key} is not a whole number; not judged`); continue; }
      if (n > HOUR) {
        push(key, 'info', null, key === 'auth.jwt_expiry'
          ? `${n} seconds, over an hour: an access token that leaks stays valid that long.`
          : `${n} seconds, over an hour: an emailed code or link stays usable that long.`,
        `Set ${key} to 3600 or less.`);
      }
    }
  });
  // Clients created with the implicit flow written out.
  const files = walk(root, (n) => SOURCE.test(n)).filter((f) => !TESTY.test(f) && !f.split('/').some((s) => OUTPUT_DIRS.has(s)));
  for (const file of files) perFile(gaps, file, () => {
    const src = decode(readFileSync(join(root, file)));
    if (!/@supabase\//.test(src)) return;
    const re = /\bflowType\s*:\s*(['"`])implicit\1/g;
    let m;
    let n = 0;
    while ((m = re.exec(src))) {
      const line = src.slice(0, m.index).split('\n').length;
      const locations = [{ file, line }];
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: 'auth-implicit-flow',
        severity: 'warning',
        fingerprint: fingerprint('auth-implicit-flow', file, String(++n)),
        message: `${file}:${line} creates a Supabase client with flowType 'implicit': after a sign-in link, a password reset or an OAuth sign-in, Supabase Auth puts the access and refresh tokens in the URL fragment, where browser history, synced tabs and shared screenshots keep them. Use flowType 'pkce', which returns a one-time code that expires in five minutes. That code works only in the browser that asked for it, so a link that is opened on another device has to be asked for again.`,
        floor: 'security',
        detection: ['static'],
        rules: ['ATH-02'],
        where: { locations },
        extension: checked({ strength: 'SHOULD', cwe: ['CWE-598'], top10: ['A06:2025'], fix: { kind: 'guided', locations, note: "Set flowType: 'pkce' in the client's auth options, and exchange the code on the redirect page (supabase.auth.exchangeCodeForSession), or use @supabase/ssr's helpers, which do it." } }, file),
      }));
    }
  });
  return { findings, run: { read, notes }, incomplete: gaps };
}
