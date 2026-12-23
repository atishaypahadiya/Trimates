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
import { judgeApps, writes as rowsWritten, operations, adminAt, isCaller, place, find } from '../lib/app/judge.js';
import { chain } from '../lib/app/values.js';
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

const MONEY = /price|amount|total|cost|discount|balance|credits/i;
const PAYING = /order|payment|checkout|invoice|purchase|charge|billing|cart|subscription|payout|wallet|credit|stripe|refund|ledger/i;
const FLOW = /^(?:status|payment_?status|score|plan|tier|paid|is_?paid)$/i;
// The fields named for a value only the server may set, among what a write
// is given: a price where something is paid for, an owner who is not the
// caller, a role. A status or a plan is a payment's only near a payment.
function derivedIn(value, e, paying) {
  const out = [];
  const compared = (v) => e.facts.some((f) => f.eq && f.t && f.eq.includes(v) && f.eq.some((q) => q !== v && (isCaller(q) || !find(q, (w) => w.src))));
  find(value, (v) => {
    const field = v.src?.in === 'body' && v.src.path.at(-1);
    if (field && DERIVED.test(field) && (paying || !MONEY.test(field) && !FLOW.test(field)) && !compared(v)) out.push(v);
    return false;
  }, (v) => v.k === 'x' && v.call && !v.pure);
  return out;
}

function judge(r, report) {
  for (const { e, op } of operations(r.trace)) {
    const pays = !op && /^(?:create|update|confirm|capture)$/.test(e.v.name ?? '') && PAYING.test(chain(e.v).map((l) => l.name).join('.'));
    if (!(op?.write || pays) || adminAt(e.facts, r.path)) continue;
    const paying = pays || PAYING.test(`${r.path} ${op.table ?? ''}`);
    const found = (pays ? e.v.args ?? [] : op.rows).flatMap((v) => derivedIn(v, e, paying));
    if (!found.length) continue;
    const fields = [...new Set(found.map((v) => v.src.path.at(-1)))];
    report(r, fields, [place(e), ...(found[0].file && (found[0].line !== e.line || found[0].file !== e.file) ? [place(found[0])] : [])]);
    return { found: true, judged: true };
  }
  return { found: false, judged: rowsWritten(r.trace).length > 0 };
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const report = (r, fields, locations) => {
    const kinds = [...new Set(fields.map(KIND))];
    findings.push(finding({
      specialist: 'kerckhoffs',
      check: CHECK,
      severity: 'error',
      fingerprint: fingerprint(CHECK, r.file, `${r.method} ${r.path}`),
      message: `${r.method} ${r.path} takes ${fields.join(', ')} from the request and writes ${fields.length > 1 ? 'them' : 'it'} (${locations[0].file}:${locations[0].line}): ${kinds.join(' and ')} the client chooses. A request can set its own ${fields.join(' or ')}. Derive ${fields.length > 1 ? 'these' : 'it'} on the server: prices and totals from the product records, the owner from the session, roles from your own records, payment state from the payment provider.`,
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
      }, r.file),
    }));
  };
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
      report({ ...r, file }, fields, locations);
    }
  });
  const meta = { rule: 'INP-03', strength: 'MUST', cwe: ['CWE-602', 'CWE-639'], asvs: ['v5.0.0-2.2.2', 'v5.0.0-8.3.1'], top10: ['A06:2025', 'A01:2025'] };
  findings.push(...judgeApps(root, CHECK, meta, 'whether a price, total or owner the client sends is trusted', (r) => { const { found, judged: any } = judge(r, report); if (any) judged++; return found; }));
  findings.push(...notReadFindings(root, CHECK, meta, 'whether its routes trust a price, total or owner the client sends'));
  return { findings, run: { judged, notes }, incomplete: gaps };
}
