// mail-relay (LIM-04): a route or a server action that sends a mail for
// anybody, to whom the request says and with the words it brings. It goes out
// from the project's own address, so it passes for the project's own mail.
//
// Said only where the code shows all three: the recipient starts with the
// request, so does what the mail says, and nothing asks who is calling
// (lib/guards.js). A contact form writes to its owner, and a sign-up mail says
// the app's own words with a name in them; neither is said.
//
// Not seen: a mail sent through an API with fetch, a sender two calls away
// from the handler, and Hono and Fastify.

import { jsFiles, readJs } from '../lib/routes.js';
import { perFile } from '../lib/isolate.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { byHand } from '../lib/by-hand.js';
import { Flow, bare, children } from '../lib/flow.js';
import { handlerOf, keyOf, ownRoutes } from '../lib/rows.js';
import { follower } from '../lib/follow.js';
import { layersOn, layersBefore, limits, notBuilt, NOT_BUILT } from '../lib/guards.js';
import { Quiet } from '../lib/quiet.js';
import { shutAt, closedFor } from './unauthenticated-read.js';
import { TESTY } from './secret-in-url.js';

export const CHECK = 'mail-relay';
const SENDS = /^(?:send|sendMail|send\w*E?mail\w*|send(?:Message|Notification)|(?:e?mail|deliver)\w*)$/i;
const MAILS = /mail|resend|postmark|smtp/i;
const TO = /^(?:to|recipients?|to_?(?:e?mail|address)(?:es)?|recipient_?e?mails?)$/i;
const SAYS = /^(?:subject|html(?:Body|Content)?|text(?:Body|Content)?|body|content|message|attachments?|template(?:Data)?)$/i;
// What a mail says about whom it is for, or a value that is checked elsewhere.
const ABOUT = /name|mail|phone|token|code|otp|date|time|id$|url|link|amount|price|total|quantity|status|type|lang|locale/i;
const SINK = { readsHelpers: true };

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  let judged = 0;
  const files = jsFiles(root);
  const flow = new Flow(root, files);
  const follow = follower(root);
  const sent = (node, f) => flow.starts(node, f, SINK).filter((s) => s.k === 'request');
  for (const file of files) if (!TESTY.test(file)) perFile(gaps, file, () => {
    if (!/send|mail/i.test(flow.text(file) ?? '')) return;
    const read = readJs(root, file, notes);
    if (!read) return;
    const { routes, uses } = ownRoutes(root, file, read.text, read.tokens);
    const ctx = follow.own(file, read.text, read.tokens);
    for (const r of routes) {
      if (r.method === 'GET' && r.kind !== 'action') continue;
      const h = handlerOf(r, file, read.tokens, flow);
      if (!h) continue;
      judged++;
      const mails = mailsIn(h, flow).filter((m) => sent(m.to, m.f).length && m.says.some((n) => sent(n, m.f).some((s) => !ABOUT.test(s.field ?? ''))));
      if (!mails.length) continue;
      const mail = mails.find((m) => !shutAt(follow, ctx, r, uses, h, m.node).some((held) => held?.proof)) ?? mails[0];
      const quiet = new Quiet({ check: 'mail-relay', file, line: r.line, route: `${r.method} ${r.path}` });
      const closed = closedFor(quiet, follow, ctx, r, uses, h, mail.node);
      if (closed === false) continue;
      const limited = !r.kind && [...layersOn(follow, ctx, r), ...layersBefore(follow, ctx, r, uses)].some(limits);
      const doubt = closed ?? (r.kind === 'action' && notBuilt(follow, ctx, r) ? NOT_BUILT : null) ?? (limited ? 'a limit on requests stands before it, and how many mails that lets through could not be told' : null);
      const route = { file, line: r.line };
      const at = { file: h.f.file, line: mail.node.loc.start.line };
      const locations = at.file === route.file && at.line === route.line ? [route] : [route, at];
      const name = r.kind === 'action' ? r.path : `${r.method} ${r.path}`;
      const f = finding({
        specialist: 'kerckhoffs', check: CHECK, severity: 'error', fingerprint: fingerprint(CHECK, file, `${r.method} ${r.path}`),
        message: `${name} (${file}:${r.line}) ${quiet.front ? `sends a mail, and ${quiet.front}` : 'sends a mail for anyone, signed in or not'}: the request says who gets it and what it says (${at.file}:${at.line}). ${quiet.front ? 'If a stranger gets by, they can send their' : 'Strangers can send their'} own words to anybody from your address, and your mail stops arriving once it is reported as spam. Send only to an address you hold, or ask who is calling and write the words yourself.`,
        floor: 'security', detection: ['static'], rules: ['LIM-04'],
        where: { endpoints: [{ method: r.method === 'ALL' ? 'POST' : r.method, route: r.path }], locations },
        extension: checked({
          strength: 'MUST', cwe: ['CWE-862', 'CWE-799'], asvs: ['v5.0.0-2.4.1'], top10: ['A01:2025', 'A06:2025'],
          fix: { kind: 'guided', locations, note: 'Refuse whoever is not signed in before the mail is made. Take the recipient from your own records, not from the request, keep the subject and the text in the code, and limit how many go out for one account.' },
        }, file),
      });
      findings.push(quiet.tell(doubt ? byHand(f, doubt) : f));
    }
  });
  return { findings, run: { routes: judged, notes }, incomplete: gaps };
}

// The mails a handler sends: { node, to, says, f }.
function mailsIn({ fn, f }, flow) {
  const out = [];
  const visit = (n) => {
    if (/^(?:Optional)?CallExpression$/.test(n.type)) {
      const callee = bare(n.callee);
      const name = callee.type === 'Identifier' ? callee.name : callee.property?.name ?? '';
      if (SENDS.test(name)) {
        const said = f.text.slice(callee.start, callee.end);
        for (const a of n.arguments) {
          const o = objectAt(a, f, flow);
          if (!o) continue;
          const to = o.properties.find((p) => p.value && TO.test(keyOf(p) ?? ''));
          const says = o.properties.filter((p) => p.value && SAYS.test(keyOf(p) ?? ''));
          if (to && says.length && (MAILS.test(said) || says.some((p) => /subject|html|attachment/i.test(keyOf(p))))) out.push({ node: n, to: to.value, says: says.map((p) => p.value), f });
        }
        const d = MAILS.test(said) ? flow.def(callee, f) : null;
        const params = d?.node ? (bare(d.node).params ?? []).map((p) => (p.type === 'AssignmentPattern' ? p.left : p).name ?? '') : [];
        const to = params.findIndex((p) => TO.test(p) || /^e?mail$/i.test(p));
        const says = params.flatMap((p, i) => (SAYS.test(p) && n.arguments[i] ? [n.arguments[i]] : []));
        if (n.arguments[to] && says.length) out.push({ node: n, to: n.arguments[to], says, f });
      }
    }
    for (const c of children(n)) visit(c);
  };
  visit(fn.body);
  return out;
}

function objectAt(node, f, flow) {
  const n = bare(node);
  if (n?.type === 'ObjectExpression') return n;
  if (n?.type !== 'Identifier') return null;
  const b = flow.lookup(flow.scopeOf(f, n), n.name);
  const init = b?.kind === 'var' && !b.path.length ? bare(b.init) : null;
  return init?.type === 'ObjectExpression' ? init : null;
}
