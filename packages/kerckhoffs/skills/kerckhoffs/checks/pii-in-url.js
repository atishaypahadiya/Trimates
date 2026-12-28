// pii-in-url (SEC-09): an email address or phone number put in a URL's
// query string or fragment. URLs are written to server and proxy logs,
// analytics and browser history, and are sent to other sites in the
// Referer header, so the address ends up where the app does not control it.
//
// Read in JavaScript and TypeScript outside tests, in the shapes
// secret-in-url reads (lib/js.js tokens): a parameter in a string or
// template, searchParams.set or .append, new URLSearchParams({ ... }), and
// axios's params. The parameter's name says email or phone (email, e_mail,
// emailAddress, phone, phone_number, mobile, tel, msisdn), and its value is
// an expression, not a literal: a fixed address in code is the app's own.
// Not reported: a line that runs only in development. Left to a person: a link
// in a one-time email flow (reset, verify, invite, confirm, magic link,
// unsubscribe), where the address identifies the account it was sent to.
// A params object that no HTTP call is seen to take is left to a person.
//
// A warning (SHOULD): the name is the evidence that the value is personal.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { tokenize } from '../lib/js.js';
import { perFile, decode } from '../lib/isolate.js';
import { IN_DEVELOPMENT, onlyInDevelopment } from '../lib/runs-when.js';
import { byHand } from '../lib/by-hand.js';
import { aside, proved } from '../lib/quiet.js';
import { ASIDE, isAside } from '../lib/aside.js';
import { indexOf, IN_TYPE, NOT_SEEN_SENT, paramsIn, ONE_TIME, CODE, TESTY } from './secret-in-url.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'pii-in-url';
const EMAIL = /^(?:e[_-]?mail|email[_-]?address|user[_-]?email|mail)$/i;
const PHONE = /^(?:phone|phone[_-]?number|phone[_-]?no|mobile|mobile[_-]?number|tel|telephone|msisdn)$/i;
const MAX = 1024 * 1024;

const kindOf = (param) => (EMAIL.test(param) ? 'an email address' : PHONE.test(param) ? 'a phone number' : null);

// The value's last name chain (user.email in encodeURIComponent(user.email)),
// or null for a literal.
function expression(toks) {
  let chain = [];
  let last = null;
  for (const t of toks) {
    if (t.type === 'name' || (t.type === 'punct' && t.value === '.' && chain.length)) { chain.push(t.value); if (t.type === 'name') last = chain.join(''); }
    else chain = [];
  }
  return last && last.length > 60 ? `${last.slice(0, 57)}...` : last;
}

const DEV_BY_NAME = 'a name in the condition around it says development, and where that name gets its value was not followed';

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  for (const file of walk(root, (n) => CODE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)))) perFile(gaps, file, () => {
    if (TESTY.test(file)) return;
    const text = decode(readFileSync(join(root, file)));
    if (text.length > MAX) { notes.push(`${file}: over 1 MB, not read`); return; }
    let tokens;
    try { tokens = tokenize(text, { jsx: /\.[jt]sx$/.test(file) }); } catch (e) { notes.push(`${file}: not read as JavaScript (${e.message})`); return; }
    const counts = {};
    // URLSearchParams sent as a request body never reaches a URL.
    const params = [...paramsIn(tokens)].filter((q) => q.reach !== 'body');
    for (const q of params) {
      const kind = kindOf(q.param);
      if (kind && q.type && proved({ check: CHECK, file, line: q.at.line }, IN_TYPE, { file, line: q.at.line })) continue;
      const expr = kind && expression(q.toks);
      // '?email=' + email: the text that ends there has no value of its own, and what is joined to it does.
      if (!expr && kind && !params.some((o) => o !== q && o.param === q.param && o.at.line === q.at.line && expression(o.toks))) proved({ check: CHECK, file, line: q.at.line }, 'what is put there is written in the code', { file, line: q.at.line });
      if (!expr) continue;
      // The one-time email link: the flow is named in the URL's own text.
      const dev = onlyInDevelopment(tokens, indexOf(tokens, q.at));
      if (dev?.proof && proved({ check: CHECK, file, line: q.at.line }, IN_DEVELOPMENT, { file, line: dev.line })) continue;
      const sign = dev ? DEV_BY_NAME : ONE_TIME.test(q.text ?? '') ? 'the words of the address say that it is a link to be used once, as one sent by email is, and whether it is used up was not seen' : null;
      counts[q.param] = (counts[q.param] ?? 0) + 1;
      const locations = [{ file, line: q.at.line, column: q.at.column }];
      const said = finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'warning',
        fingerprint: fingerprint(CHECK, file, q.param, String(counts[q.param])),
        message: `${file}:${q.at.line} puts ${kind} (${expr}) in a URL, as the ${q.param} parameter ${q.how}. URLs are written to server and proxy logs, analytics and browser history, and are sent to other sites in the Referer header, so the ${kind === 'an email address' ? 'address' : 'number'} is kept and shared where the app does not control it. Send it in the body of a POST, or name the person by the session or an opaque id instead.`,
        floor: 'security',
        detection: ['static'],
        rules: ['SEC-09'],
        where: { locations },
        extension: checked({
          strength: 'SHOULD',
          cwe: ['CWE-598', 'CWE-359'],
          asvs: ['v5.0.0-14.2.1'],
          top10: ['A06:2025'],
          fix: { kind: 'guided', locations, note: `Take the ${kind === 'an email address' ? 'email address' : 'phone number'} out of the URL: send it in the body of a POST, or look the person up from the session or an opaque id on the server. A form that pre-fills it can keep it in memory or sessionStorage between pages.` },
        }, file),
      });
      findings.push(sign || isAside(file) ? aside(said, sign || ASIDE) : q.sent === false ? byHand(said, NOT_SEEN_SENT) : said);
    }
  });
  return { findings, run: { notes }, incomplete: gaps };
}
