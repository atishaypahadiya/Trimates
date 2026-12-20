// flow-order (INP-04): a step that depends on an earlier one, done without
// checking the earlier one happened. The commonest shape: an order marked
// paid by a request to the success page or a confirm endpoint, which
// anyone can send without paying.
//
// Read per route handler: a write that sets a payment's done state (SQL
// setting status to paid, succeeded, complete, completed, fulfilled or
// active, or paid / is_paid to true; an object with status: 'paid',
// paymentStatus: 'paid', paid: true, isPaid: true) with no confirmation
// from the payment provider in the handler: a verified webhook event
// (constructEvent, a verify call, or signature middleware on the route) or
// a lookup of the payment itself (sessions.retrieve,
// paymentIntents.retrieve, a capture). Admin routes, which mark payments
// by hand (a bank transfer), are not judged.
//
// Not read: a confirmation in a helper the handler calls, and flows other
// than payment (sign-up and approval steps).

import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn, middlewareOf, guardAt } from '../lib/routes.js';
import { closing, isName, isPunct } from '../lib/js.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'flow-order';
const DONE = /^(?:paid|succeeded|complete|completed|fulfilled|active)$/i;
const DONE_SQL = /\b(?:status|payment_status|state)\s*=\s*'(?:paid|succeeded|complete|completed|fulfilled|active)'|\b(?:is_)?paid\s*=\s*true\b/i;
const STATE_KEY = /^(?:status|paymentStatus|payment_status|state)$/;
const FLAG_KEY = /^(?:paid|isPaid|is_paid)$/;
const CONFIRM = /^(?:constructEvent|constructEventAsync|verifyWebhook|verifySignature|verifyWebhookSignature)$/;
// Generic method names count only on a payment receiver: a jwt.verify or
// a cache.retrieve confirms no payment.
const LOOKUP = /^(?:retrieve|capture|get)$/;
const PAYMENT_RECEIVER = /^(?:sessions|paymentIntents|charges|payments|orders|invoices|subscriptions|checkout)$/;
const VERIFY_RECEIVER = /^(?:webhooks?|signature|svix|wh)$/i;
const SIGNED = /signature|webhook|verify/i;
const ADMIN = /admin|staff|role/i;

// The first write of a done state in from..to: a token index, or -1.
function doneWrite(tokens, from, to) {
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if ((t.type === 'str' || t.type === 'tpl') && /^\s*(?:update|insert)\b/i.test(t.value) && DONE_SQL.test(t.value)) return i;
    if (t.type === 'name' || t.type === 'str') {
      if (!isPunct(tokens[i + 1], ':') || isPunct(tokens[i - 1], '?')) continue;
      const v = tokens[i + 2];
      if (STATE_KEY.test(t.value) && v?.type === 'str' && DONE.test(v.value)) return i;
      if (FLAG_KEY.test(t.value) && isName(v, 'true')) return i;
    }
  }
  return -1;
}

const confirmed = (tokens, from, to) => tokens.slice(from, to + 1).some((t, k, all) => {
  if (t.type !== 'name' || !isPunct(all[k + 1], '(') || !isPunct(all[k - 1], '.')) return false;
  const receiver = all[k - 2]?.type === 'name' ? all[k - 2].value : '';
  return CONFIRM.test(t.value) || (LOOKUP.test(t.value) && PAYMENT_RECEIVER.test(receiver)) || (t.value === 'verify' && VERIFY_RECEIVER.test(receiver));
});

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses } = routesIn(file, text, tokens);
    for (const r of routes) {
      if (!r.handler) continue;
      const mw = middlewareOf(r, uses);
      if (mw.some((m) => m.name && ADMIN.test(m.name))) continue;
      const { from, to } = r.handler;
      const g = guardAt(tokens, from, to);
      if (g >= 0 && tokens.slice(from, g + 1).some((t) => t.type === 'name' && /^(?:require|ensure|assert)(?:Admin|Staff|Role)/.test(t.value))) continue;
      const w = doneWrite(tokens, from, to);
      if (w < 0) continue;
      judged++;
      if (mw.some((m) => m.name && SIGNED.test(m.name)) || confirmed(tokens, from, to)) continue;
      const route = { file, line: r.line };
      const write = { file, line: tokens[w].line };
      const locations = write.line === route.line ? [route] : [route, write];
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'error',
        fingerprint: fingerprint(CHECK, file, `${r.method} ${r.path}`),
        message: `${r.method} ${r.path} marks a payment done (${file}:${write.line}) without confirming it with the payment provider: no verified webhook event, no lookup of the payment. Anyone can send this request without paying, and the order is marked paid. Mark orders paid only from the provider's verified webhook, or after retrieving the payment (stripe.checkout.sessions.retrieve) and checking its status is paid, for this order.`,
        floor: 'security',
        detection: ['static'],
        rules: ['INP-04'],
        where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
        extension: checked({
          strength: 'MUST',
          cwe: ['CWE-841'],
          asvs: ['v5.0.0-2.3.1'],
          top10: ['A06:2025'],
          fix: { kind: 'guided', locations, note: 'Move the state change to the payment provider\'s webhook, verified with its signing secret (stripe.webhooks.constructEvent), and have the success page only show the order\'s state. If the page must update it, retrieve the payment by the id the provider gave, check it is paid and belongs to this order, and only then write.' },
        }, file),
      }));
    }
  });
  findings.push(...notReadFindings(root, CHECK, { rule: 'INP-04', strength: 'MUST', cwe: ['CWE-841'], asvs: ['v5.0.0-2.3.1'], top10: ['A06:2025'] }, 'whether its routes mark an order paid without the payment provider saying so'));
  return { findings, run: { judged, notes }, incomplete: gaps };
}
