// client-derived-value (INP-03): a value the server must derive (a price,
// a total, a role, an owner, a payment state) taken from the request and
// written or charged. The client sets its own price, role or status.
//
// Read per route handler, with lib/body.js: a body field named for such a
// value (total, amount, price, subtotal, discount, role, isAdmin, ownerId,
// userId, status, paymentStatus, paid, balance, credits, score, plan,
// tier, and their _cents and snake_case forms), read directly
// (req.body.total) or destructured (const { total } = req.body), and used
// in the arguments of a write: an insert, update, upsert, create (a
// payment intent or checkout session too), save, or SQL that inserts or
// updates. A field only compared (if (req.body.total !== total)) is not
// used, and admin routes may set what they like.
//
// Not followed: a value passed through a helper or another variable
// before the write.

import { notReadFindings } from '../lib/route-frameworks.js';
import { jsFiles, readJs, routesIn, middlewareOf, guardAt } from '../lib/routes.js';
import { closing, isName, isPunct, flat } from '../lib/js.js';
import { bodyIn } from '../lib/body.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'client-derived-value';
const DERIVED = /^(?:total|total_?cents|totalCents|amount|amount_?cents|amountCents|price|unit_?price|unitPrice|price_?cents|priceCents|subtotal|cost|discount|role|roles|is_?admin|isAdmin|owner_?id|ownerId|user_?id|userId|status|payment_?status|paymentStatus|paid|is_?paid|isPaid|balance|credits|score|plan|tier)$/i;
const WRITES = /^(?:insert|insertOne|insertMany|update|updateOne|updateMany|upsert|create|createMany|save|findByIdAndUpdate|findOneAndUpdate|set)$/;
const WRITE_SQL = /^\s*(?:with\b[\s\S]*?\b)?(?:insert|update|upsert|merge)\b/i;
const ADMIN = /admin|staff|role/i;
const KIND = (f) => (/total|amount|price|subtotal|cost|discount|balance|credits/i.test(f) ? 'a price or amount' : /role|admin/i.test(f) ? 'a role' : /owner|user/i.test(f) ? 'an owner' : /status|paid/i.test(f) ? 'a payment or workflow state' : 'a score or plan');

// Write calls in from..to: [{ at, from, to }] with their argument range.
function writes(tokens, from, to) {
  const out = [];
  for (let i = from; i <= to; i++) {
    const t = tokens[i];
    if (t.type !== 'name' || !isPunct(tokens[i + 1], '(') || !isPunct(tokens[i - 1], '.')) continue;
    const close = closing(tokens, i + 1);
    if (close < 0) continue;
    if (WRITES.test(t.value)) out.push({ at: i, from: i + 2, to: close - 1 });
    else if (['query', 'execute', 'exec', 'run', 'none', 'one', 'any'].includes(t.value)) {
      const first = tokens[i + 2];
      if (first && (first.type === 'str' || first.type === 'tpl') && WRITE_SQL.test(first.value)) out.push({ at: i, from: i + 2, to: close - 1 });
    }
  }
  return out;
}

// Whether tokens a..b use a body value: req.body.FIELD, or a local bound
// from the body (not as a property key, not as a member of something else).
function uses(tokens, a, b, req, locals) {
  const all = flat(tokens, a, b);
  const hits = [];
  for (let k = 0; k < all.length; k++) {
    const t = all[k];
    if (t.type !== 'name' || isPunct(all[k - 1], '.') || isPunct(all[k - 1], '?.')) continue;
    if (t.value === req && isPunct(all[k + 1], '.') && isName(all[k + 2], 'body') && isPunct(all[k + 3], '.') && DERIVED.test(all[k + 4]?.value ?? '')) hits.push({ field: all[k + 4].value, t });
    else if (locals.has(t.value) && !isPunct(all[k + 1], ':') && !isPunct(all[k + 1], '.')) hits.push({ field: locals.get(t.value).field, t, local: t.value });
  }
  return hits;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  for (const file of jsFiles(root)) perFile(gaps, file, () => {
    const read = readJs(root, file, notes);
    if (!read) return;
    const { text, tokens } = read;
    const { routes, uses: appUses } = routesIn(file, text, tokens);
    for (const r of routes) {
      if (!r.handler?.req) continue;
      if (middlewareOf(r, appUses).some((m) => m.name && ADMIN.test(m.name))) continue;
      const { from, to, req } = r.handler;
      const g = guardAt(tokens, from, to);
      if (g >= 0 && tokens.slice(from, g + 1).some((t) => t.type === 'name' && /^(?:require|ensure|assert)(?:Admin|Staff|Role)/.test(t.value))) continue;
      const body = bodyIn(tokens, from, to, req);
      const locals = new Map([...body.fields].filter(([, v]) => DERIVED.test(v.field)));
      if (!locals.size && !body.direct.some((d) => DERIVED.test(d.field))) continue;
      judged++;
      const found = [];
      for (const w of writes(tokens, from, to)) for (const h of uses(tokens, w.from, w.to, req, locals)) found.push({ ...h, w });
      if (!found.length) continue;
      const fields = [...new Set(found.map((h) => h.field))];
      const first = found[0];
      const locations = [{ file, line: tokens[first.w.at].line, column: tokens[first.w.at].column }];
      if (first.local) {
        const b = locals.get(first.local);
        if (b.line !== locations[0].line) locations.push({ file, line: b.line, ...(b.column ? { column: b.column } : {}) });
      }
      const kinds = [...new Set(fields.map(KIND))];
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'error',
        fingerprint: fingerprint(CHECK, file, `${r.method} ${r.path}`),
        message: `${r.method} ${r.path} takes ${fields.join(', ')} from the request and writes ${fields.length > 1 ? 'them' : 'it'} (${file}:${locations[0].line}): ${kinds.join(' and ')} the client chooses. A request can set its own ${fields.join(' or ')}. Derive ${fields.length > 1 ? 'these' : 'it'} on the server: prices and totals from the product records, the owner from the session, roles from your own records, payment state from the payment provider.`,
        floor: 'security',
        detection: ['static'],
        rules: ['INP-03'],
        where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
        extension: checked({
          strength: 'MUST',
          cwe: ['CWE-602', 'CWE-639'],
          asvs: ['v5.0.0-2.2.2', 'v5.0.0-8.3.1'],
          top10: ['A06:2025', 'A01:2025'],
          fix: { kind: 'guided', locations, note: 'Stop reading the value from the request. Compute it on the server: look prices up by product id and add them up, take the owner from the session, keep roles in your own table, and mark orders paid only from the payment provider\'s verified webhook. A value the client sends for these may be compared and rejected, never used.' },
        }, file),
      }));
    }
  });
  findings.push(...notReadFindings(root, CHECK, { rule: 'INP-03', strength: 'MUST', cwe: ['CWE-602', 'CWE-639'], asvs: ['v5.0.0-2.2.2', 'v5.0.0-8.3.1'], top10: ['A06:2025', 'A01:2025'] }, 'whether its routes trust a price, total or owner the client sends'));
  return { findings, run: { judged, notes }, incomplete: gaps };
}
