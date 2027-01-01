// pii-in-url (SEC-09): an email address or phone number put in a URL's
// query string or fragment. URLs are written to server and proxy logs, and to
// the history of a browser that opens one.
//
// Read in JavaScript and TypeScript outside tests, in the shapes
// secret-in-url reads (lib/js.js tokens): a parameter in a string or
// template, searchParams.set or .append, new URLSearchParams({ ... }), and
// axios's params. The parameter's name says email or phone (email, e_mail,
// emailAddress, phone, phone_number, mobile, tel, msisdn), and its value is
// an expression, not a literal: a fixed address in code is the app's own.
// Not reported: a line that runs only in development, or that only tests load.
// Left to a person: an address that also carries a token or a code, or whose
// path names a step of confirming an account (reset, verify, invite, confirm,
// magic link, unsubscribe), where the email says which one.
// A params object that no HTTP call is seen to take is left to a person, and
// not reported where no client that reads one is installed.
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
import { handedTo, ofMessage, takesParams } from '../lib/address.js';
import { onlyTests, UNDER_TEST } from '../lib/only-tests.js';
import { indexOf, IN_TYPE, NO_CLIENT, NOT_SEEN_SENT, paramsIn, ONE_TIME, CODE, TESTY } from './secret-in-url.js';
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

// Another parameter of the same address that lets somebody in: &token=, ?code=.
const LETS_IN = /[?&]((?:\w*_)?(?:token|code|otp|sig(?:nature)?))=/i;
function flow(text, kind) {
  const by = text.match(LETS_IN)?.[1];
  if (by) return `the same address carries ${by}, so the two together may be what lets in somebody who is not signed in, and whether it could do without ${kind} was not followed`;
  return ONE_TIME.test(text) ? `the words of the address name a step such as confirming an account, where ${kind} says which one, and whether that page could take it another way was not followed` : null;
}

const DEV_BY_NAME = 'a name in the condition around it says development, and where that name gets its value was not followed';

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const tested = onlyTests(root);
  let clients = null;
  const client = () => (clients ??= takesParams(walk(root, (n) => n === 'package.json').map((f) => perFile(gaps, f, () => decode(readFileSync(join(root, f))), ''))));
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
      const i = indexOf(tokens, q.at);
      if (q.sent === false && (ofMessage(tokens, i) || !client()) && proved({ check: CHECK, file, line: q.at.line }, NO_CLIENT, { file, line: q.at.line })) continue;
      const dev = onlyInDevelopment(tokens, i);
      if (dev?.proof && proved({ check: CHECK, file, line: q.at.line }, IN_DEVELOPMENT, { file, line: dev.line })) continue;
      const test = tested(file);
      if (test && proved({ check: CHECK, file, line: q.at.line }, UNDER_TEST, test)) continue;
      const sign = dev ? DEV_BY_NAME : flow(q.text ?? '', kind.replace(/^an? /, 'the '));
      const to = handedTo(tokens, i);
      const kept = q.sent === false ? 'An HTTP client that takes such an object writes it into the address, which servers and proxies write to their logs.'
        : to?.to === 'call' ? `It is the address of a request, which the server that answers it, and any proxy on the way, may write to their logs, and the ${kind === 'an email address' ? 'email' : 'number'} with it.`
        : `${to ? `Line ${to.line} sends the visitor's browser there. ` : ''}A browser keeps the addresses it opens in its history, and servers, proxies and analytics write them down, so the ${kind === 'an email address' ? 'email' : 'number'} is kept in places made for no such thing.`;
      counts[q.param] = (counts[q.param] ?? 0) + 1;
      const locations = [{ file, line: q.at.line, column: q.at.column }];
      const said = finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'warning',
        fingerprint: fingerprint(CHECK, file, q.param, String(counts[q.param])),
        message: `${file}:${q.at.line} puts ${kind} (${expr}) in ${q.sent === false ? `an object called params, as ${q.param}` : `a URL, as the ${q.param} parameter ${q.how}`}. ${kept} Send it in the body of a POST, or name the person by the session or an opaque id instead.`,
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
