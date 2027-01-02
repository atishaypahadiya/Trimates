// Injection (INJ-01 to INJ-05), static. Seven checks over the project's own
// code (tests, fixtures, examples, build output and code of others that the
// project carries aside):
//   sql-concat         INJ-01  SQL handed to a query call as a text built
//                              with a value in it
//   shell-exec         INJ-02  a command built so for exec, or for spawn and
//                              execFile with a shell
//   html-sink          INJ-03  innerHTML and its like, dangerouslySetInnerHTML,
//                              v-html, {@html} given a value unsanitised
//   unsafe-url-scheme  INJ-04  a link, a form, window.open or location given
//                              an address whose scheme nobody checked; and a
//                              redirect to an address taken from the request
//   redirect-filter    INJ-04  a path from the request behind a filter that
//                              still lets // or /\ through, which a browser
//                              reads as the start of another site
//   dynamic-eval       INJ-05  eval, new Function, a timer given a string,
//                              vm.runIn*Context and new vm.Script
//   postgrest-filter   INJ-01  a Supabase filter string built with a value,
//                              which supabase-js passes on as written
//                              [S119][S120], or .match() given the whole
//                              request, so the caller picks the columns
//
// What is said turns on where the value starts (lib/flow.js), not on what it
// is called. It is a problem when it starts with a request, with another
// person, or in a field a person fills in (a review's text, a profile's
// website). It is nothing when the code wrote it, cleaned it for this use, or
// it belongs to whoever runs the code. When neither shows, it is said as
// something to check by hand, with where the reading stopped.

import { keepsOut } from '../lib/sanitizer.js';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { tokenize } from '../lib/js.js';
import { routesIn } from '../lib/routes.js';
import { perFile, decode } from '../lib/isolate.js';
import { parseText } from '../lib/parse.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';
import { leftOpen, openParts, quoted } from '../lib/open-part.js';
import { proved } from '../lib/quiet.js';
import { conditionsAt, HIDDEN, keptIn, piecesOf } from '../lib/lets-through.js';
import { APART, CHANGED, Flow, bare, children, LARGEST, TYPED } from '../lib/flow.js';
import { outsideRoutes } from '../lib/aside.js';
import { keepReason, settle } from '../lib/reasons.js';
import { straight } from '../lib/straight.js';
import { sendsTo, servedBy } from '../lib/served.js';

const ownSite = (by) => `Compare where it leads with your own site (origin, such as 'https://example.com'), and go to the address that was compared: const to = typeof next === 'string' && URL.canParse(next, origin) ? new URL(next, origin) : null; ${sendsTo(by, "to?.origin === origin ? to.href : '/'")} Don't send on the value as it came: https:evil.example reads as a path of an https site, and as another site from a page served over http. Keep URL.canParse (Node 18.17 or later): new URL throws on an address it can't read, and that can stop the server. A test for a first / is not enough: browsers read both // and /\\ as the start of another site.`;
export const CHECKS = ['sql-concat', 'shell-exec', 'html-sink', 'unsafe-url-scheme', 'dynamic-eval', 'postgrest-filter', 'redirect-filter'];
const META = {
  'sql-concat': { rule: 'INJ-01', cwe: ['CWE-89'], asvs: ['v5.0.0-1.2.4'], top10: ['A05:2025'] },
  'shell-exec': { rule: 'INJ-02', cwe: ['CWE-78'], asvs: ['v5.0.0-1.2.5'], top10: ['A05:2025'] },
  'html-sink': { rule: 'INJ-03', cwe: ['CWE-79'], asvs: ['v5.0.0-3.2.2', 'v5.0.0-1.3.1'], top10: ['A05:2025'] },
  'redirect-filter': { rule: 'INJ-04', cwe: ['CWE-601'], asvs: ['v5.0.0-1.2.2'], top10: ['A01:2025', 'A05:2025'] },
  'unsafe-url-scheme': { rule: 'INJ-04', cwe: ['CWE-79', 'CWE-601'], asvs: ['v5.0.0-1.2.2'], top10: ['A05:2025', 'A01:2025'] },
  'dynamic-eval': { rule: 'INJ-05', cwe: ['CWE-94', 'CWE-95'], asvs: ['v5.0.0-1.3.2'], top10: ['A05:2025'] },
  'postgrest-filter': { rule: 'INJ-01', cwe: ['CWE-943'], asvs: ['v5.0.0-1.2.4'], top10: ['A05:2025'] },
};
const WHOLE_REQUEST = /^(?:req|request|ctx\.request|ctx|event)\.(?:body|query|params)$/;
const CODE = /\.(?:[cm]?js|ts|mts|cts|jsx|tsx|vue|svelte|html?)$/;
const TESTY = outsideRoutes(/(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|examples?|samples?|e2e|cypress|mocks?|__mocks__|stories)\/|[._-](?:test|tests|spec|stories)\.[a-z]+$|\.d\.[cm]?ts$/i);
// Code of others the project carries with it: its tools, and libraries as
// they were packed. A person who runs the project did not write it, and
// dependency-advisory reads what is known of it.
const CARRIED = /(?:^|\/)(?:\.yarn|vendor|vendors|third[-_]party|bower_components)\/|[.-]min\.[cm]?js$|\.bundle\.js$/i;
const PACKED = (text) => text.length > 20_000 && text.length / (text.split('\n').length || 1) > 500;
const LOOK = /query|exec|execute|raw|unsafe|spawn|eval|Function|setTimeout|setInterval|runIn|Script|redirect|execa|\.(?:or|filter|not|match)\s*\(|innerHTML|outerHTML|insertAdjacentHTML|document\.write|dangerouslySetInnerHTML|v-html|\{@html|href|formAction|action|window\.open|location/;
const SQL_CALL = /^(?:query|execute|exec|raw|unsafe|\$queryRawUnsafe|\$executeRawUnsafe|any|one|none|many|oneOrNone|manyOrNone|result)$/;
const SQL_TEXT = /^\s*(?:select|insert|update|delete|with|merge|create|alter|drop|truncate|call)\b|\b(?:from|where|values|set|order by|limit)\b/i;
const URL_NAME = /(?:website|homepage|url|link|redirect|returnTo|return_to|next|callback|target)$/i;
// A field a person fills in about themselves: an address, or words.
const PERSON_URL = /^(?:website|web_?site_?url|home_?page|home_?page_?url|portfolio(?:_?url)?|personal_?(?:site|url)|blog_?url|social_?(?:link|url)|(?:twitter|linkedin|github|instagram|facebook)_?url)$/i;
const PERSON_WORDS = /^(?:bio|about|comment|description|review|note|notes|caption|signature|reply)$/i;
// These hold a person's words only on a thing a person writes: a server's own
// answer has a message too, and an editor's page has a body.
const LOOSE_WORDS = /^(?:text|answer|content|body|message|summary|excerpt|question)$/i;
const WRITTEN = /\b(?:review|comment|reply|replies|feedback|testimonial|chat|msg|post)s?\b/i;
// The elements whose href, action or formaction is followed, where a javascript: address runs; and any component
// (Link, ui.Anchor, or a kebab-case one such as router-link or v-btn), which passes it on to one. <image>, <use>
// and <link> only load or draw it.
const FOLLOWED = new Set(['a', 'area', 'base', 'form', 'button', 'input']);

// The name of the tag an attribute at index sits in, or undefined when it is not inside one.
export function elementAt(text, index) {
  let depth = 0;
  for (let i = index - 1; i >= 0 && i >= index - 4000; i--) {
    const ch = text[i];
    if (ch === '}') depth++;
    else if (ch === '{') { if (depth) depth--; else return undefined; }
    else if (depth) continue;
    else if (ch === '"' || ch === "'") { const open = text.lastIndexOf(ch, i - 1); if (open < 0) return undefined; i = open; }
    else if (ch === '>') return undefined;
    else if (ch === '<') return /^<([A-Za-z][\w.:-]*)/.exec(text.slice(i, i + 80))?.[1];
  }
  return undefined;
}
export const followed = (tag) => tag === undefined || FOLLOWED.has(tag.toLowerCase().replace(/^svg:/, '')) || /^[A-Z]/.test(tag) || /[.-]/.test(tag);


const SANITIZER = /^(?:sanitize|sanitizeHtml|sanitizeHTML|purify|escapeHtml|escapeHTML|escape|xss|filterXSS|escapeXml|htmlEscape|encodeHTML|escapeExpression)$/;
const URL_CHECKER = /^(?:safeUrl|sanitizeUrl|isSafeUrl|safeHref|validUrl|isValidUrl|allowedUrl|cleanUrl|sanitizeHref|safeRedirect|isSafeRedirect)$/;
const NAMES_SQL = /^(?:quoteIdent|quoteIdentifier|quoteName|escapeIdentifier|escapeId|escapeLiteral|quoteLiteral|quote_ident|identifier)$/;
const QUOTES_SHELL = /^(?:shellQuote|shellEscape|shellescape|escapeShellArg|escapeShell|quoteShellArg)$/;
// What each library does under the name it is called by. A library that is
// known to escape in one call may hand text through in the next.
const LIBRARY = {
  html: [[/^(?:isomorphic-)?dompurify$/, /^(?:sanitize|default|\*)$/], [/^sanitize-html$/, /^(?:sanitizeHtml|default|\*|sanitize)$/], [/^xss$/, /^(?:xss|filterXSS|process|default|\*)$/], [/^he$/, /^(?:encode|escape)$/], [/^html-entities$/, /^encode$/], [/^entities$/, /^(?:encode\w*|escape\w*)$/], [/^(?:escape-html|lodash\.escape)$/, /./], [/^lodash(?:-es)?$/, /^escape$/],
    [/^(?:shiki|@shikijs\/.*)$/, /^codeToHtml$/], [/^highlight\.js(?:\/.*)?$/, /^highlight(?:Auto)?$/], [/^prismjs$/, /^highlight$/], [/^katex$/, /^renderToString$/], [/^react-dom\/server(?:\..*)?$/, /^renderTo(?:StaticMarkup|String)$/], [/^qrcode$/, /^to(?:String|DataURL)$/], [/^bwip-js$/, /^toSVG$/]],
  url: [[/^@braintree\/sanitize-url$/, /./]],
  sql: [[/^pg(?:-format)?$/, /^(?:escapeIdentifier|escapeLiteral|format|default|\*)$/], [/^(?:mysql2?|sqlstring)$/, /^(?:escape|escapeId|format)$/]],
  shell: [[/^shell-quote$/, /^quote$/], [/^(?:shell-escape|shescape|shell-escape-tag)$/, /./]],
};
const byLibrary = (kind, name, d) => !!d?.ext && LIBRARY[kind].some(([pkg, call]) => pkg.test(d.ext) && (call.test(name) || !!d.want && d.want !== '*' && call.test(d.want)));

const isMember = (n) => /^(?:Optional)?MemberExpression$/.test(n?.type ?? '');
const isCall = (n) => /^(?:Optional)?CallExpression$/.test(n?.type ?? '');
const keyOf = (n) => (n?.computed ? (n.property.type === 'StringLiteral' ? n.property.value : null) : n?.property?.name ?? null);
const called = (n) => { const c = bare(n.callee); return c?.type === 'Identifier' ? c.name : isMember(c) ? keyOf(c) : null; };

// Whether a pattern holds the whole of a value to letters, digits and the
// like, with nothing that ends a quote, a command or a tag.
function plain(re) {
  const src = re.pattern;
  if (!/^\^/.test(src) || !/(?<!\\)\$$/.test(src) || /m/.test(re.flags ?? '')) return false;
  const rest = src.replace(/\[(?!\^)((?:\\.|[^\]\\])*)\]/g, (m, set) => (/\\[sSWDnrt]|["'`;<>&|$()\s]/.test(set) ? '.' : 'x'));
  return !/(?<!\\)\.|\[\^|\\[sSWD]|["'`;<>&|]|\s/.test(rest) && !/(?<!\\)\|/.test(rest.replace(/\((?:[^()]*)\)/g, ''));
}
const strippedPlain = (re, by) => re?.type === 'RegExpLiteral' && /g/.test(re.flags) && /^\[\^[\w\s\\-]*\]\+?$/.test(re.pattern) && !/\\[SWD]/.test(re.pattern) && by?.type === 'StringLiteral' && !/["'`<>;]/.test(by.value);
// JSON.stringify(data).replace(/</g, '\\u003c'), which only a script reads as it was.
const losesOpen = (re, by) => by?.type === 'StringLiteral' && /^\\u003c$/i.test(by.value) && (re?.type === 'RegExpLiteral' && /g/.test(re.flags) && /^(?:<|\[(?!\^)[^\]]*<[^\]]*\])$/.test(re.pattern));
const swaps = (re, by, ch, to, f, flow) => (re?.type === 'StringLiteral' ? re.value === ch : re?.type === 'RegExpLiteral' && /g/.test(re.flags) && re.pattern.includes(ch)) && (by?.type === 'StringLiteral' ? by.value === to : to === '&lt;' && !!by && /&lt;|&#0*60;|&#x0*3c;/i.test(mapped(by, f, flow)));
// The text of a swap that works out what to put, with the table it looks in.
function mapped(by, f, flow) {
  const own = f.text.slice(by.start, by.end);
  const d = flow.def(by, f);
  const at = d?.node && d.f ? d.f.text.slice(d.node.start, d.node.end) : own;
  return [at, ...[...at.matchAll(/\b([A-Za-z_$][\w$]*)\s*\[/g)].map((m) => { const t = flow.def({ type: 'Identifier', name: m[1], top: true }, d?.f ?? f); return t?.node && t.f ? t.f.text.slice(t.node.start, t.node.end) : ''; })].join(' ');
}

// A helper of the app is followed for what it does. Where it takes a way that
// is not followed (the page's own textContent, say), this is only a sign.
const CLEANS = /&lt;|&#60;|&#x3c;|DOMPurify|sanitize-?html|textContent|createTextNode|allowedTags|ALLOWED_(?:TAGS|ATTR)/i;
const bodyOf = (d) => d.f.text.slice(d.node.start, d.node.end);
// With settings that were not read whole, or that let more through, the library's name is only a sign.
const cleansHtml = (n, name, d, f, flow, ctx) => (byLibrary('html', name, d) ? !/^process$/.test(name) && keepsOut(n, d.ext, f, flow, ctx) || 'by name' : null) || (SANITIZER.test(name) || /^(?:codeToHtml|renderToStaticMarkup|renderToString)$/.test(name) || !!d?.node && !d.ext && CLEANS.test(bodyOf(d))) && 'by name';
// One or two letters are no tag.
const few = (n, name) => name === 'charAt' || /^(?:slice|substring|substr)$/.test(name) && bare(n.arguments[0])?.value === 0 && bare(n.arguments[1])?.value <= 3;

// Whether a value that was parsed with a base goes to the same host when a browser reads it on the page it is on.
const hostOf = (n) => { try { return n?.type === 'StringLiteral' ? new URL(/^[a-z]+:\/\//i.test(n.value) ? n.value : `http://${n.value}`).host : null; } catch { return null; } };
// A base that is not the host asked for lets no path of its own by.
const sameThere = (o, f, flow, wanted) => !o.arguments?.[1] || !!wanted && !!hostOf(bare(o.arguments[1])) && hostOf(bare(o.arguments[1])) !== hostOf(wanted) && !!hostOf(wanted) || /^(?:(?:window|document|self|globalThis)\.)?location\b/.test(f.text.slice(o.arguments[1].start, o.arguments[1].end)) || flow.rooted(f);
const BASED = 'the host was compared after the value was resolved against an address written here, and a value like https:other.example goes elsewhere from a page on another one';
// url.protocol, where url is the value or was parsed from it.
function addressOf(x, is, f, flow, home, wanted = null) {
  let m = bare(x);
  for (let k = 0; k < 4; k++) {
    if (m?.type === 'Identifier' && !is(m)) { const b = flow.lookup(flow.scopeOf(f, m), m.name); if (b?.kind !== 'var' || b.writes.length || b.path.length) break; m = bare(b.init); } else if (isCall(m) && called(m) === 'toLowerCase') m = bare(bare(m.callee).object); else break;
  }
  if (!isMember(m) || !(home ? /^(?:origin|host|hostname)$/ : /^(?:protocol|origin|host|hostname)$/).test(keyOf(m) ?? '')) return false;
  const made = (o) => (o?.type === 'NewExpression' || isCall(o)) && o.arguments.some((a) => is(a) || isCall(bare(a)) && bare(a).arguments.some(is));
  const o = bare(m.object);
  if (is(o)) return true;
  const by = made(o) ? { node: o, f } : o.type === 'Identifier' ? flow.def(o, f) : null;
  if (!by?.node || is(by.node)) return !!by?.node;
  if (!made(by.node)) return false;
  if (!home || sameThere(by.node, by.f, flow, wanted)) return true;
  (flow.doubt ??= []).push(BASED);
  return false;
}
// What a filter that asks only for a first / still lets out to another site: '//',
// or '/\\', which a browser reads as the same. null where its code keeps both out.
const NEARBY = 'nearby';
const BOTH_OUT = /\\\\|%5c|\.(?:origin|host|hostname)\s*[!=]==?|[!=]==?\s*[\w.()]*\.(?:origin|host|hostname)\b/i;
function letsOut(t, f, re = null) {
  let fn = t;
  while (fn && !/Function|^Program$|^ObjectMethod$|^ClassMethod$/.test(fn.type)) fn = f.parent.get(fn) ?? null;
  const code = fn ? f.text.slice(fn.start, fn.end) : f.text;
  const near = fn?.type === 'Program' || !fn ? f.text.slice(Math.max(0, t.start - 500), t.end + 500) : code;
  let whole = t;
  for (let up = f.parent.get(t); up && /^(?:Logical|Unary|Parenthesized|Binary|Conditional)Expression$/.test(up.type); up = f.parent.get(up)) whole = up;
  if (BOTH_OUT.test(f.text.slice(whole.start, whole.end)) || !!re && /\\\\/.test(re.pattern)) return null;
  // The same words elsewhere in the function: whether they refuse anything was not followed.
  if (BOTH_OUT.test(near)) return NEARBY;
  return /['"`]\/\/['"`]|\(\?!\\\/|\[1\]|charAt\(1\)|\(\?!\[|\[\^\\?\//.test(near) ? '/\\' : '//';
}
// Whether nothing in the value comes from a caller.
function ours(node, f, flow) {
  const all = flow.all(node, f, null, [], 1);
  return !!all?.length && all.every((s) => s.k === 'fixed' || s.k === 'own' || s.k === 'host');
}
// The first value, and the ones after it for as long as those before may be empty.
const leading = (list, f, flow) => { const out = []; for (const x of list) { if (typeof x === 'string') break; out.push(x); if (!mayBeEmpty(x, f, flow)) break; } return out; };
function mayBeEmpty(node, f, flow, left = 4) {
  const n = bare(node);
  if (!n || !left) return false;
  if (n.type === 'StringLiteral') return n.value === '';
  if (n.type === 'LogicalExpression') return n.operator !== '&&' && mayBeEmpty(n.right, f, flow, left - 1);
  if (n.type === 'ConditionalExpression') return mayBeEmpty(n.consequent, f, flow, left - 1) || mayBeEmpty(n.alternate, f, flow, left - 1);
  if (n.type !== 'Identifier') return false;
  const d = flow.def(n, f);
  return !!d?.node && d.node !== n && mayBeEmpty(d.node, d.f, flow, left - 1);
}
// /^\/(?:app|admin)(?:\/|$)/: a name stands right after the first /, so the host is this one.
// Not where the name may be left out, or where a later line may be the one that fits.
const NAMED_PATH = /^\^\\\/(?:[\w-]|\((?:\?:)?[\w-]+(?:\|[\w-]+)*\))(?![?*]|\{0)(?:[^|()]|\((?:\?:)?[^()]*\))*$/;
const SAFE_LEAD = /^(?:https?:|mailto:|tel:|sms:|blob:|data:image\/|[/#?.]|[\w-]+\/)/i;

function sinks(flow) {
  const address = (kind) => ({
    scheme: true,
    home: kind === 'host',
    clean: (n, name, d) => kind === 'scheme' && byLibrary('url', name, d) || URL_CHECKER.test(name) && 'by name',
    // Held to something the caller does not send too.
    equal: (a, b, is, f) => [[a, b], [b, a]].some(([x, y]) => addressOf(x, is, f, flow, kind === 'host', bare(y)) && (y.type === 'StringLiteral' ? !/^(?:javascript|data|vbscript):?$/i.test(y.value) : ours(y, f, flow))),
    about: (x, is, f) => addressOf(x, is, f, flow, kind === 'host'),
    pattern: (re) => (kind === 'host' ? /^\^\(?(?:\?:)?\\\//.test(re.pattern) || plain(re) && !/[:/]/.test(re.pattern) : /^\^\(?(?:\?:)?(?:https?|https\?|\\\/)/.test(re.pattern) || plain(re) && !/:/.test(re.pattern.replace(/\(\?:/g, '('))),
    // For a redirect the host has to be written out, up to the slash that ends it.
    begins: (arg) => (kind === 'host' ? /^(?:https?:\/\/[^/?#]+[/?#]|\/)/ : /^(?:https?:|\/)/).test(arg?.value ?? ''),
    parts: kind === 'scheme'
      ? (list, f) => (typeof list[0] === 'string' ? (SAFE_LEAD.test(list[0]) || list[0].includes(':') && !/^\s*(?:javascript|data|vbscript):/i.test(list[0]) ? [] : list.slice(1).filter((x) => typeof x !== 'string').slice(0, 1)) : leading(list, f, flow))
      // The value may name the host until a slash has closed it.
      : (list) => { const out = []; let text = ''; for (const x of list) { if (typeof x !== 'string') { out.push(x); text += 'x'; continue; } text += x; if (/^(?:[a-z]+:)?\/\/[^/?#]+[/?#]|^[/?#]|^x[/?#]/i.test(text)) break; } return out; },
  });
  return {
    link: address('scheme'),
    away: address('host'),
    // The same, where a first / is not enough: which filters let it through is kept in passed.
    path: (passed) => {
      const host = address('host');
      const enough = (t, f, re) => { if (!passed) return false; const lets = letsOut(t, f, re); if (lets) passed.push(lets); return !lets; };
      return { ...host, readsHelpers: true,
        clean: (n, name, d) => !d?.node && host.clean(n, name, d),
        begins: (arg, t, f) => (arg?.value === '/' ? enough(t, f) : host.begins(arg)),
        pattern: (re, t, f) => (host.pattern(re) && (!t || NAMED_PATH.test(re.pattern) && !/m/.test(re.flags) || !/^\^\(?(?:\?:)?\\\//.test(re.pattern) || plain(re) || enough(t, f, re))),
        parts: (list, f) => leading(list, f, flow) };
    },
    html: { clean: (n, name, d, f, _, ctx) => cleansHtml(n, name, d, f, flow, ctx) || few(n, name), strips: (re, by, f, w) => swaps(re, by, '<', '&lt;', f, w) || losesOpen(re, by) || strippedPlain(re, by), pattern: plain,
      // Taking tags out by a pattern says the markup is not the app's own, and a pattern misses other ways to write them.
      weak: (re, by) => (re?.type === 'RegExpLiteral' && by?.value === '' && /^<\\?\/?(?:\(\?:)?(?:script|iframe|foreignObject)|\bon\[?\\?[\w-]*\]?.*=/i.test(re.pattern) ? 'markup the app takes tags out of with a pattern of its own' : null) },
    sql: {
      direct: true,
      clean: (n, name, d) => byLibrary('sql', name, d) || (NAMES_SQL.test(name) || /quote|escape|ident/i.test(name)) && 'by name',
      stop: (n, f, w) => n.type === 'TaggedTemplateExpression' && !/raw$/i.test(keyOf(bare(n.tag)) ?? bare(n.tag).name ?? '') && !!w.def(n.tag, f)?.ext,
      strips: (re, by) => swaps(re, by, '"', '""') || swaps(re, by, "'", "''") || swaps(re, by, '`', '``') || strippedPlain(re, by),
      pattern: plain,
    },
    shell: { direct: true, clean: (n, name, d) => byLibrary('shell', name, d) || QUOTES_SHELL.test(name) && 'by name', strips: (re, by) => strippedPlain(re, by) || swaps(re, by, "'", "'\\''"), pattern: plain },
    code: { direct: true, pattern: plain },
  };
}

const SINK_OF = { 'html-sink': 'html', 'unsafe-url-scheme': 'link', 'sql-concat': 'sql', 'shell-exec': 'code', 'dynamic-eval': 'code' };
const CHECK_OF = { html: 'html-sink', link: 'unsafe-url-scheme', away: 'unsafe-url-scheme', sql: 'sql-concat' };

// { level: 'problem' | 'hand', from, why }, or null when nothing in the
// value can do harm where it goes.
const quote = (m) => `\`${m.said}\` (${m.file}:${m.line})`;
// The tests on the way that were not worked out, by name and line.
const stands = (met) => (met?.length ? `. On the way ${met.slice(0, 2).map(quote).join(' and ')} ${met.length > 1 ? 'look' : 'looks'} at it or at what it comes with, and what ${met.length > 1 ? 'those let' : 'that lets'} through was not judged` : '');
// Of a value whose start is known: what it goes through in the place itself, or what looks at it, or that the way was not judged.
const PASSES = /^(?:toString|trim|String|join|map|filter|stringify|concat|slice)$/;
function between(v, flow, see) {
  const calls = (v.parts ?? []).map((p) => ({ call: bare(p.node), f: p.f })).filter(({ call }) => isCall(call) && called(call) && !PASSES.test(called(call)));
  const through = [...new Set(calls.map(({ call }) => called(call)))];
  const places = through.slice(0, 2).flatMap((n) => { const { call, f } = calls.find((c) => called(c.call) === n); const d = flow.def(bare(call.callee), f); const line = d?.node?.loc?.start.line; return line && d.f?.file ? [`${n}() is at ${d.f.file}:${line}${asksOf(flow, see, { file: d.f.file, line })}`] : []; });
  const look = places.length ? ` (${places.join(', ')}: ${SEE[see] ?? 'see what it lets through'})` : '';
  if (through.length) return `it starts with ${v.from} and goes through ${through.slice(0, 2).map((n) => `${n}()`).join(' and ')}, and what ${through.length > 1 ? 'those let' : 'that lets'} through was not judged${look}${v.met}`;
  return v.met ? `it starts with ${v.from}${v.met}` : `it starts with ${v.from}, and ${/fills in/.test(v.from) ? 'who may fill that in was not followed' : 'not every step from there to here was judged'}`;
}
// Where a function of the project is written: in the file itself, or the one place in the project that has it. Null where two could be meant.
function writtenWhere(flow, file, name) {
  const word = name.replace(/\$/g, '\\$');
  const makes = new RegExp(`\\bfunction\\*?\\s+${word}\\b|\\b(?:const|let|var)\\s+${word}\\s*(?::[^=]+)?=|^\\s*(?:(?:public|private|protected|static|async|override)\\s+)*${word}\\s*(?:<[^>]*>)?\\([^()]*(?:\\([^()]*\\)[^()]*)*\\)\\s*(?::[^{;]+)?\\{\\s*(?:$|\\S)`);
  const inFile = (f) => (flow.text(f) ?? '').split('\n').flatMap((l, i) => (l.length < 2000 && l.includes(name) && makes.test(l) && !/^\s*(?:if|for|while|switch|return|await)\b/.test(l) ? [{ file: f, line: i + 1 }] : []));
  const here = inFile(file);
  const all = here.length ? here : flow.files.flatMap((f) => (f === file ? [] : inFile(f)));
  return all.length === 1 ? all[0] : null;
}
const SEE = { html: 'see that every text put in is escaped there', link: 'see that only http: and https: addresses get through', away: 'see that only addresses of your own get through', sql: 'see that it doubles a quote inside the name, or lets only known names through', code: 'see whether a caller has a say in it' };
const ESCAPES = /^(?:esc|escape|escapeHtml|escapeHTML|escHtml|htmlEscape|sanitize|sanitizeHtml|encodeHtml|encodeHTML)$/;
// The function to open next, with its line and what to look for in it.
function lookNext(flow, kind, s, part) {
  const own = /\b([A-Za-z_$][\w$]*)\(\)/.exec(s.what)?.[1];
  const shown = /^`(?:this\.|[\w$]+\.)?([A-Za-z_$][\w$]*)\(/.exec(part)?.[1];
  const names = [...new Set([own, shown].filter(Boolean))];
  const said = names.map((n) => ({ n, at: writtenWhere(flow, s.file, n) })).filter((q) => q.at);
  const guard = kind === 'html' && !names.some((n) => ESCAPES.test(n)) ? [...new Set((flow.text(s.file) ?? '').match(/\b[a-z]\w*(?=\()/g) ?? [])].filter((n) => ESCAPES.test(n)).map((n) => ({ n, at: writtenWhere(flow, s.file, n) })).find((q) => q.at) : null;
  const list = [...said.slice(0, 2), ...(guard ? [guard] : [])].map(({ n, at }) => `${n}() is at ${at.file}:${at.line}${asksOf(flow, kind, at)}`);
  const pieces = kind === 'html' && (guard || names.some((n) => ESCAPES.test(n))) ? said.map((q) => piecesSaid(flow, q)).find(Boolean) ?? '' : '';
  return list.length ? ` (${list.join(', ')}${pieces}: ${SEE[kind] ?? 'see what it lets through'})` : '';
}
// assertAllowedReturnUrl() for data.returnUrl: a function that by its name looks at this field is the place to open.
function heldByName(flow, part) {
  const field = /[.?]([A-Za-z_$][\w$]{5,})`?$/.exec(part)?.[1];
  if (!field || /^(?:\w*href|address|website|location|redirect)$/i.test(field)) return '';
  const word = new RegExp(`\\b(?:assert|check|ensure|validate|valid|verify|allow|allowed|isAllowed|isSafe|isValid|safe|sanitize|require)\\w*${field.replace(/\$/g, '\\$')}\\b`, 'i');
  const names = [...new Set(flow.files.flatMap((f) => (flow.text(f) ?? '').match(new RegExp(word, 'gi')) ?? []))];
  const at = names.length === 1 ? flow.files.map((f) => ((flow.text(f) ?? '').includes(names[0]) ? writtenWhere(flow, f, names[0]) : null)).find(Boolean) : null;
  return at ? ` (by its name ${names[0]}() at ${at.file}:${at.line} looks at it${asksOf(flow, 'link', at)}: see whether everything that is stored there goes through that)` : '';
}
// Which pieces a function puts into markup without an escape by name. Whether the escape does its work stays the question.
function piecesSaid(flow, { n, at }) {
  const f = flow.open(at.file);
  let fn = null;
  const find = (q) => { if (!fn && /^(?:Arrow)?Function|Method$/.test(q.type) && q.body && q.loc.start.line === at.line) fn = q; if (!fn) for (const c of children(q)) find(c); };
  if (f) find(f.program);
  const got = fn && piecesOf(fn, f.text, ESCAPES);
  if (!got) return '';
  const { all, loose } = got;
  if (!loose.length) return `; ${all === 1 ? `the one piece that ${n}() puts in goes` : `all ${all} pieces that ${n}() puts in go`} through such a function`;
  return `; of ${all} pieces that ${n}() puts in, ${loose.length === all ? 'none goes' : `${all - loose.length} ${all - loose.length === 1 ? 'goes' : 'go'}`} through such a function, and these do not: ${loose.slice(0, 4).map((q) => `${q.said === 'a longer piece' ? q.said : `\`${q.said}\``} (line ${q.line})`).join(', ')}${loose.length > 4 ? ` and ${loose.length - 4} more` : ''}`;
}
// What a function asks of an address, quoted from it: whether that is enough stays the question.
const ABOUT = { away: /origin|host|protocol|startsWith|includes|has\(/, link: /protocol|https?:|startsWith/ };
function asksOf(flow, kind, at, deep = true) {
  if (!ABOUT[kind]) return '';
  const { asks, calls, past } = conditionsAt(flow.root, at.file, at.line);
  const asked = asks.filter((c) => ABOUT[kind].test(c.about ?? c.said)).slice(0, 3);
  const does = { refuses: 'refuses where', gives: 'gives it back only where', asks: 'asks' };
  if (asked.length) {
    const held = asked.filter((c) => c.does === 'gives').slice(0, 1);
    const open = past(held.length ? held : asked.filter((c) => c.does === 'refuses')).slice(0, 3);
    return ` and ${asked.map((c, i) => `${i && asked[i - 1].does === c.does ? '' : `${does[c.does]} `}${c.hidden ? `something at line ${c.line} (${HIDDEN})` : `\`${c.said}\` (line ${c.line})`}`).join(', ')}${open.length && asked.some((c) => c.does !== 'asks') ? `, but also comes to an end without that at line ${open.join(' and ')}` : ''}`;
  }
  // One step further, where the function hands the address on to another one.
  if (deep) for (const n of calls) { const to = writtenWhere(flow, at.file, n); const more = to && asksOf(flow, kind, to, false); if (more) return `, which calls ${n}() at ${to.file}:${to.line}, and that one${more.replace(/^ and/, '')}`; }
  return '';
}
const VAGUE = /^(?:what holds it is passed on|it goes through more code)/;
function weighed(flow, starts, kind, file, shown = '', about = null, part = 'the value', see = kind) {
  const says = (s) => (s.line ? `${s.file}:${s.line}` : s.file);
  const numbered = (s) => kind === 'html' && s.k === 'person' && /^(?:id|_id)$/.test(s.field ?? '');
  const theirs = starts.find((s) => s.k === 'request' || s.k === 'person' && !numbered(s));
  const met = stands(starts.met);
  if (theirs) return { level: 'problem', from: `${theirs.what || 'the request'} (${says(theirs)})`, met };
  const field = kind === 'link' ? PERSON_URL : kind === 'html' ? { test: (w) => PERSON_WORDS.test(w) || LOOSE_WORDS.test(w) && WRITTEN.test(shown) } : null;
  const open = starts.filter((s) => s.k === 'stored' || s.k === 'reply' || s.k === 'unknown' || numbered(s));
  const filled = field && open.find((s) => s.field && field.test(s.field) && !flow.alone?.has(`${s.file}|${s.line}|${s.field}`));
  if (filled) return { level: 'problem', from: `${filled.field}, by its name a field that a person fills in (${says(filled)})`, met };
  const kept = kind === 'code' && open.find((s) => s.k === 'stored');
  if (kept) return { level: 'problem', from: `${kept.what} (${says(kept)})`, met };
  if (!starts.length) return { level: 'hand', why: 'where it comes from was not followed' };
  // A server can start a command with something that a caller sent.
  const typed = !open.length && starts.find((s) => s.what === TYPED);
  const reached = typed && reachedFrom(flow, file);
  if (reached) return { level: 'hand', why: `a part of it is ${TYPED} (${says(typed)}), and ${reached}, so whether a caller has a say in it was not followed` };
  // Every start is written in the code or made there, so where the first one stands is the place to look.
  const named = starts.find((s) => s.what);
  if (!open.length) { if (about) proved(about, `every part of the value is written in the code or made there${starts.some((s) => s.k === 'own') ? ', or comes from the machine it runs on' : ''}${named?.what ? ` (${named.what})` : ''}`, named?.line ? named : starts[0].line ? starts[0] : { file, line: about?.line }); return null; }
  if (flow.isTool(file)) return { level: 'hand', why: 'its place in the project says that it is run by hand or by a build, and nothing was seen to keep a server from it' };
  const s = open.find((x) => x.checked && x.what !== APART) ?? open.find((x) => x.checked) ?? open.find((x) => x.k !== 'unknown') ?? open.find((x) => !VAGUE.test(x.what)) ?? open[0];
  // Every word that was seen put there is the code's own: that is more than not knowing where it comes from.
  const handed = open.length < starts.length && open.every((x) => x.what === CHANGED);
  const written = handed ? starts.find((x) => x.what !== CHANGED && x.line) : null;
  const kept_ = written && keptIn(flow.root, written.file, written.line);
  const why = kept_ ? `every value that was seen put into ${part} ${kept_.settings ? 'comes from the settings the app is started with, or is written in the code' : 'is written in the code or made by it'} (at ${says(written)}), and it is kept in ${kept_.name}, a private field of ${kept_.of} that nothing in that class writes to again`
    : handed ? `every value that was seen put into ${part} is written in the code or made by it${written ? ` (at ${says(written)})` : ''}, but what holds it is handed on at ${says(s)}, and whether other code changes it there was not followed`
    : s.k === 'unknown' ? `where ${part} comes from was followed no further than ${says(s)}: ${see === 'html' && ESCAPES.test(/^it is what ([\w$]+)\(\) gives/.exec(s.what)?.[1] ?? '') ? s.what.replace('it is', 'one piece of it is') : s.what}${lookNext(flow, see, s, part)}`
      : `${part} is, or is made from, ${s.what} at ${says(s)}, and ${s.k !== 'reply' ? 'who may write that' : / answers$/.test(s.what) ? 'what the server puts there' : 'where that gets it'} was not followed${see === 'html' ? lookNext(flow, see, s, part) : see === 'link' || see === 'away' ? heldByName(flow, part) : ''}`;
  return { level: 'hand', checked: s.checked, why: s.checked ? why : why + met };
}

const SERVES = /\.(?:get|post|put|patch|delete|use|all|route|listen)\s*\(\s*['"`/]|\blisten\s*\(|export\s+(?:async\s+)?(?:function|const)\s+(?:GET|POST|PUT|PATCH|DELETE)\b|\bcreateServer\b/;
// Why a file may be more than a command that a person types: null where nothing that was read serves or names it.
function reachedFrom(flow, file) {
  if (SERVES.test(flow.text(file) ?? '')) return 'its file answers requests as well';
  const name = posix.basename(file).replace(/\.[^.]+$/, '');
  const by = new RegExp(`(?:^|[/'"\`\\s])${name.replace(/[^\w-]/g, '\\$&')}(?:\\.[cm]?[jt]sx?)?['"\`\\s]`);
  const other = flow.files.find((f) => f !== file && (flow.text(f) ?? '').split('\n').some((l) => /import|require|spawn|exec|fork|run|node/i.test(l) && by.test(l)));
  return other ? `${other} names its file` : null;
}

const manifests = new WeakMap();
function dependencyOf(flow, file, name) {
  if (!manifests.has(flow)) manifests.set(flow, new Map());
  const known = manifests.get(flow);
  for (let dir = posix.dirname(file); ; dir = posix.dirname(dir)) {
    if (!known.has(dir)) try { const m = JSON.parse(decode(readFileSync(join(flow.root, dir, 'package.json')))); known.set(dir, { ...m.peerDependencies, ...m.devDependencies, ...m.dependencies }); } catch { known.set(dir, {}); }
    if (known.get(dir)[name]) return known.get(dir)[name];
    if (dir === '.') return null;
  }
}
const reactOf = new WeakMap();
// React 19 puts an error in place of a javascript: address.
function reactRefuses(flow, file) {
  if (!reactOf.has(flow)) reactOf.set(flow, new Map());
  const known = reactOf.get(flow);
  for (let dir = posix.dirname(file); ; dir = posix.dirname(dir)) {
    if (!known.has(dir)) {
      let v = null;
      try {
        const text = decode(readFileSync(join(flow.root, dir, 'package.json')));
        const m = JSON.parse(text);
        const has = { ...m.peerDependencies, ...m.devDependencies, ...m.dependencies }.react;
        if (has) v = { has, at: { file: posix.join(dir, 'package.json'), line: text.split('\n').findIndex((l) => /"react"\s*:/.test(l)) + 1 } };
      } catch { v = null; }
      known.set(dir, v);
    }
    const v = known.get(dir);
    if (v) return Number(/^[~^]?(\d+)(?:\.|$)/.exec(v.has)?.[1] ?? 0) >= 19 && !/\|\||</.test(v.has) ? v.at : null;
    if (dir === '.') return null;
  }
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const counts = {};
  const files = walk(root, (n) => CODE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)));
  const own = files.filter((f) => !TESTY.test(f) && !CARRIED.test(f));
  const flow = new Flow(root, own);
  const kinds = sinks(flow);
  const carried = files.filter((f) => CARRIED.test(f) && !TESTY.test(f));
  const unread = [];
  const push = (check, file, line, message, note, verdict, endpoints = null, all = null) => {
    const m = META[check];
    const key = `${check}|${file}`;
    counts[key] = (counts[key] ?? 0) + 1;
    const locations = all ?? [{ file, line }];
    const f = finding({
      specialist: 'kerckhoffs', check, severity: 'error',
      fingerprint: fingerprint(check, file, String(counts[key])),
      message: typeof message !== 'string' ? verdict?.level === 'hand' ? message.seen : `${message.fault}${verdict?.from ? ` The value starts with ${verdict.from}.` : ''}` : message, floor: 'security', detection: ['static'], rules: [m.rule],
      where: { ...(endpoints ? { endpoints } : {}), locations },
      extension: checked({ strength: 'MUST', cwe: m.cwe, asvs: m.asvs, top10: m.top10, fix: { kind: 'guided', locations, note } }, file),
    });
    findings.push(verdict?.level === 'hand' ? leftOpen(f, verdict.why, message.harm) : verdict?.straight ? settle(f) : keepReason(f, verdict?.from && between(verdict, flow, message.see ?? SINK_OF[check]), message.seen ? message : null));
  };
  for (const file of own) perFile(gaps, file, () => {
    const text = decode(readFileSync(join(root, file)));
    if (!LOOK.test(text)) { const f = /<script/i.test(text) && !PACKED(text) && flow.open(file); if (f) inScript(f, flow, kinds, push); return; }
    if (PACKED(text)) { carried.push(file); return; }
    const f = flow.open(file);
    if (!f && text.length > LARGEST) { gaps.push(`${file}: too large to follow, so SQL, shell, HTML, link, eval and redirect sinks in it were not judged`); return; }
    if (!f) { unread.push(file); notes.push(`${file}: not read as JavaScript (${flow.unread.get(file) ?? 'it could not be read'}); SQL, shell, HTML, link, eval and redirect sinks not judged`); return; }
    judge(f, flow, kinds, push);
    inScript(f, flow, kinds, push);
  });
  if (carried.length) notes.push(`${carried.length} ${carried.length === 1 ? 'file' : 'files'} of packed or carried code not judged for injection: ${carried.slice(0, 5).join(', ')}${carried.length > 5 ? ' and others' : ''}`);
  // Not followed, so each kind of place in them is one report for them all.
  const many = [
    [[...new Set(carried)], 'A packed or carried file', 'packed or carried files', 'Where it is a library, keep it up to date from its own release; where it is built from your own code, look at the source it was made from.', 'by its path or its long lines it is a library or a build of something, and what it is given was not followed'],
    [unread, 'A file that could not be read as JavaScript', 'files that could not be read as JavaScript', 'Look at where the value comes from, or make the file parse and run this again.', 'the file does not parse, so nothing in it was followed'],
  ];
  for (const [list, a, some, note, why] of many) for (const [check, re, what] of ROUGH) {
    const at = list.flatMap((file) => { try { const lines = linesOf(decode(readFileSync(join(root, file))), re); return lines.length ? [{ file, line: lines[0], lines }] : []; } catch { return []; } });
    if (!at.length) continue;
    push(check, at[0].file, at[0].line, `${at.length === 1 ? `${a} ${what}` : `${at.length} ${some} ${what.replace(/^(\w+)s /, '$1 ')}`}: ${at.slice(0, 8).map((x) => `${x.file}:${x.line}`).join(', ')}${at.length > 8 ? ' and others' : ''}.`,
      note, { level: 'hand', why }, null, at.flatMap((x) => x.lines.map((line) => ({ file: x.file, line }))));
  }
  return { findings, run: { notes }, incomplete: gaps };
}

// The places the checks here look at, by their text alone.
const ROUGH = [
  ['html-sink', /\.(?:inner|outer)HTML\s*\+?=(?!=)|insertAdjacentHTML\(|document\.write\(|dangerouslySetInnerHTML|\bv-html=|\{@html\s/, 'writes markup into a page'],
  ['dynamic-eval', /(?<![\w$.])(?:eval|Function)\(|\brunIn(?:New|This)?Context\(|(?<![\w$.])set(?:Timeout|Interval)\(\s*(?:["'`]|\w+\s*\+)/, 'runs code built at run time'],
  ['sql-concat', /\.(?:query|execute|raw|unsafe|\$queryRawUnsafe|\$executeRawUnsafe)\(\s*(?:`[^`]*\$\{|(['"])[^'"\n]*\1\s*\+)/, 'builds SQL from values in the text itself'],
  ['shell-exec', /(?<![\w$.])exec(?:Sync)?\(\s*(?:`[^`]*\$\{|(['"])[^'"\n]*\1\s*\+)|shell:\s*true/, 'runs a shell command built from values'],
  ['unsafe-url-scheme', /\.href\s*=(?!=)\s*(?!['"`])[\w$]|\bhref=\{(?!\s*['"`])|(?<=\s):href="|window\.open\(\s*(?!['"`)])/, 'opens an address that it is given'],
];
const linesOf = (text, re) => { const starts = [...text.matchAll(new RegExp(re.source, 'g'))].map((m) => m.index); const out = new Set(); let line = 1; let at = 0; for (const i of starts) { for (; at < i; at++) if (text[at] === '\n') line++; out.add(line); } return [...out]; };

function judge(f, flow, kinds, push) {
  const { file, text } = f;
  const seen = new Set();
  const childProcess = /['"](?:node:)?child_process['"]/.test(text);
  const vm = /['"](?:node:)?vm['"]/.test(text);
  const supabase = /['"]@supabase\//.test(text);
  const mail = /['"]@react-email\/|['"]react-email['"]|['"]mjml/.test(text);
  const about = (check, n) => ({ check, file, line: n.loc?.start.line });
  const ask = (node, g, kind, line) => {
    const as = kind === 'away' ? 'link' : kind;
    const about = { check: CHECK_OF[kind], file, line: line ?? node.loc?.start.line };
    const starts = flow.starts(node, g, kinds[kind]);
    const v = weighed(flow, starts, as, file, text.slice(node.start, node.end), about, undefined, kind);
    if (!v) return v;
    const parts = openParts(flow, node, g, kinds[kind]);
    if (v.level !== 'hand') { const theirs = parts.filter((p) => weighed(flow, p.starts, as, file, text.slice(node.start, node.end))?.level === v.level); return { ...v, parts: theirs.length ? theirs : parts }; }
    if (!parts.length) return { ...v, parts };
    const best = parts.find((p) => p.starts.some((s) => s.checked)) ?? parts.find((p) => p.starts.some((s) => s.k === 'stored' || s.k === 'reply')) ?? parts.find((p) => p.starts.some((s) => s.k === 'unknown' && !VAGUE.test(s.what))) ?? parts[0];
    const said = quoted(best.node, best.f);
    const w = weighed(flow, best.starts, as, file, '', null, said.length > 32 ? 'it' : said, kind);
    return { ...(w?.level === 'hand' ? w : v), parts: [best, ...parts.filter((p) => p !== best)] };
  };
  // Only what comes from the request with nothing on the way is called a fault of SQL, a shell or eval.
  const plainly = (v, nodes, sink, at) => (v?.level === 'problem' && nodes.some((x) => straight(flow, x, f, sink, at)) ? { ...v, straight: true } : v);
  const into = (v, node) => {
    const all = [...new Set((v.parts?.length ? v.parts : [{ node, f }]).map((p) => quoted(p.node, p.f)))];
    return all.length > 3 ? `${all.slice(0, 2).join(', ')} and ${all.length - 2} more` : all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0];
  };
  const isLocal = (name, n) => !!flow.lookup(flow.scopeOf(f, n), name);
  const lineOf = (n) => n.loc.start.line;

  const runsNothing = (on) => {
    const o = bare(on);
    const from = (x) => (x?.type === 'Identifier' ? bare(flow.def(x, f)?.node ?? x) : x);
    if (isMember(o) && keyOf(o) === 'body') return called(from(bare(o.object))) === 'createHTMLDocument';
    const made = from(o);
    return isCall(made) && called(made) === 'createElement' && bare(made.arguments[0])?.value === 'template';
  };
  // What a name was given once and for all, or the expression itself.
  const madeBy = (on) => { const o = bare(on); const b = o?.type === 'Identifier' ? flow.lookup(flow.scopeOf(f, o), o.name) : null; return b ? b.kind === 'var' && !b.writes.length && !b.path.length ? bare(b.init) : null : o; };
  // const style = document.createElement('style'); style.innerHTML = css: a browser reads that as text, and no tag in it is one.
  const ofStyle = (on, key) => {
    const made = key === 'innerHTML' ? madeBy(on) : null;
    return isCall(made) && called(made) === 'createElement' && flow.builtin(bare(bare(made.callee).object ?? made.callee), f, /^document$/) && bare(made.arguments[0])?.value === 'style' ? made : null;
  };
  const html = (node, line, what, on, tag = null) => {
    const value = bare(node);
    if (value.type === 'StringLiteral' || value.type === 'TemplateLiteral' && !value.expressions.length) { proved({ check: 'html-sink', file, line }, 'the markup is written in the code', { file, line }); return; }
    let v = ask(node, f, 'html', line);
    if (!v) return;
    if (on && v.level === 'problem' && runsNothing(on)) v = { level: 'hand', why: 'it is read in a document that runs nothing, and whether it is cleaned before it is shown was not followed' };
    const shown = text.slice(node.start, node.end);
    const [advice, note] = SHOW[tag] ?? ["render it as text (textContent, or the framework's {value}), or pass it through a maintained sanitiser such as DOMPurify.sanitize first", 'Use textContent (or the framework\'s escaped interpolation) for text; where markup is required, wrap the value in DOMPurify.sanitize(...) at the sink.'];
    push('html-sink', file, line, {
      fault: `${file}:${line}: ${what} ${shown.length > 60 || /\n/.test(shown) ? 'a value built in code' : shown}, unsanitised. If any of it comes from a user (a review, a name, a comment) or a third party, ${tag === 'script' ? 'a </script> in it ends the script, and what follows runs' : 'a <script> or an onerror attribute in it runs'} in every visitor's session. Where it can, ${advice}.`,
      seen: `${file}:${line} puts ${tag ? `a text into a <${tag}> tag` : 'HTML into the page'} (${what.replace(/ (?:is set to|is called with|is given|renders)$/, '')}) with ${into(v, node)} in it.`,
      harm: `It is one if somebody else can write that and nothing escapes it on the way: ${tag === 'script' ? 'a </script> in it ends the script, and what follows runs' : 'markup in it runs script'} in the page of whoever opens it. Then ${advice}.`,
    }, note, v);
  };
  const named = [];
  const RECORD = 'the href of a record';
  const does = (what, tag) => (what === RECORD ? 'sets the href of a record to' : what === 'location' ? 'sends the browser to' : what === 'window.open' ? 'opens a window at' : tag && /^[A-Z]|[.-]/.test(tag) ? `gives <${tag}>, as an address to follow,` : tag === 'form' ? 'sends a form to' : 'sets the address of a link to');
  // What a component of the project does with the address before it makes a link of it: { name, line, by } or null.
  const handsTo = (tag, prop) => {
    const d = flow.def({ type: 'Identifier', name: tag, top: true }, f);
    const fn = /Function/.test(d?.node?.type ?? '') ? d.node : null;
    const p = fn && bare(fn.params[0]?.type === 'AssignmentPattern' ? fn.params[0].left : fn.params[0]);
    if (!p) return null;
    const own = p.type === 'ObjectPattern' ? p.properties.find((x) => x.type === 'ObjectProperty' && (x.key.name ?? x.key.value) === prop) : null;
    const local = own && bare(own.value.type === 'AssignmentPattern' ? own.value.left : own.value).name;
    const is = (x) => { const b = bare(x); return b?.type === 'Identifier' ? b.name === local : isMember(b) && p.type === 'Identifier' && bare(b.object).name === p.name && keyOf(b) === prop; };
    let by = null;
    const look = (n) => { if (by) return; if (isCall(n) && called(n) && n.arguments.some(is)) { by = n; return; } for (const c of children(n)) look(c); };
    look(fn.body);
    return by && { name: called(by), file: d.f.file, line: by.loc.start.line };
  };
  const link = (node, line, what, jsx = false, tag = null, prop = null) => {
    const value = bare(node);
    if (/Literal$/.test(value.type) && !value.expressions?.length) return;
    if (jsx && proved(about('unsafe-url-scheme', node), 'React 19 and later put an error in place of a javascript: address', reactRefuses(flow, file))) return;
    let v = ask(node, f, 'link', line);
    if (v?.level !== 'problem' && what === 'location') filtered(node, node, line);
    if (!v) return;
    if (what === RECORD) v = { ...v, level: 'hand', why: 'the record is no part of a page, and whether a link is made from it elsewhere was not followed' };
    const past = jsx && tag && /^[A-Z]/.test(tag) ? handsTo(tag, prop) : null;
    if (past) v = { ...v, level: 'hand', checked: true, why: `<${tag}> gives it to ${past.name}() first (${past.file}:${past.line}), and what that lets through was not judged` };
    const name = isMember(value) ? keyOf(value) : value.type === 'Identifier' ? value.name : null;
    // An address nobody could follow is said by itself where its name says it is one, and together with the others where not.
    if (v.level === 'hand' && !(name && URL_NAME.test(name))) { named.push({ line, why: v.why, shown: into(v, node), does: does(what, tag) }); return; }
    if (mail && v.level === 'problem') v = { level: 'hand', why: 'the file writes a message, and a mail program runs no script of a link; whether a page shows it too was not followed' };
    const shown = text.slice(node.start, node.end).replace(/\s+/g, ' ').slice(0, 60);
    push('unsafe-url-scheme', file, line, {
      fault: `${file}:${line}: ${what} is ${shown}, with no check of its scheme. A javascript: URL there runs script in the visitor's session when it is followed, and a data: URL can show a forged page. Allow https: (and http: or mailto: where needed) and nothing else.`,
      seen: `${file}:${line} ${does(what, tag)} ${into(v, node)}.`,
      harm: 'It is one if somebody else can write that address and nothing holds it to http: or https: on the way: a javascript: address runs script in the session of whoever follows it.',
    },
      `Parse the value with new URL() and use it only when its protocol is 'https:' or 'http:' (otherwise render no link), in one helper such as safeUrl(${name ?? 'value'}) used at every link.`, v);
  };

  // link.href = x, where link is a record that the code made, or the object of a class that is none of the page's.
  const noElement = (left) => {
    const o = bare(left.object);
    if (o.type === 'ThisExpression') { const c = flow.classAt(left, f); return c && !c.node.superClass ? c.node : null; }
    if (o.type !== 'Identifier') return null;
    const b = flow.lookup(flow.scopeOf(f, o), o.name);
    const made = b?.kind === 'var' && !b.writes.length && !b.path.length ? bare(b.init) : null;
    return made?.type === 'ObjectExpression' ? made : null;
  };

  // document.createElement('link'), document.querySelector('link[rel=icon]'), a name for one, one of those or else the other, or one that is put into the page as it is.
  const isLink = (n, depth = 0) => {
    const e = bare(n);
    if (!e || depth > 4) return false;
    if (e.type === 'LogicalExpression') return /^(?:\?\?|\|\|)$/.test(e.operator) && isLink(e.left, depth + 1) && isLink(e.right, depth + 1);
    if (e.type === 'Identifier') { const b = flow.lookup(flow.scopeOf(f, e), e.name); return b?.kind === 'var' && !b.writes.length && !b.path.length && isLink(b.init, depth + 1); }
    if (!isCall(e) || !isMember(bare(e.callee))) return false;
    if (called(e) === 'appendChild') return isLink(e.arguments[0], depth + 1);
    const on = bare(bare(e.callee).object);
    if (!flow.builtin(isMember(on) && /^(?:head|body)$/.test(keyOf(on)) ? bare(on.object) : on, f, /^document$/)) return false;
    return called(e) === 'createElement' && bare(e.arguments[0])?.value === 'link' || called(e) === 'querySelector' && /^link(?:\[[^\],]*\])*$/.test(bare(e.arguments[0])?.value ?? '');
  };
  const loadsOnly = (left) => {
    const o = bare(left.object);
    const b = o.type === 'Identifier' ? flow.lookup(flow.scopeOf(f, o), o.name) : null;
    const made = b?.kind === 'var' && !b.writes.length && !b.path.length ? bare(b.init) : null;
    return isLink(made) ? made : null;
  };

  // A text built with a value in it: here, or one name back.
  const joined = (n) => n.type === 'TemplateLiteral' && n.expressions.length > 0 || n.type === 'BinaryExpression' && n.operator === '+';
  const built = (node) => {
    const n = bare(node);
    if (n?.type === 'TemplateLiteral' && n.expressions.length || n?.type === 'BinaryExpression' && n.operator === '+') return { node: n, f, here: true };
    if (n?.type === 'ConditionalExpression') { const one = built(n.consequent) ?? built(n.alternate); return one && { ...one, node: n }; }
    if (n?.type === 'Identifier') { const b = flow.lookup(flow.scopeOf(f, n), n.name); let init = b?.kind === 'var' && !b.path.length ? bare(b.init) : null; while (init?.type === 'ConditionalExpression') init = joined(bare(init.consequent)) || bare(init.consequent).type === 'ConditionalExpression' ? bare(init.consequent) : bare(init.alternate); if (init && (joined(init) || init.type === 'BinaryExpression')) return { node: n, text: init, f }; }
    return null;
  };
  const words = (n) => (n.type === 'TemplateLiteral' ? n.quasis.map((q) => q.value.cooked ?? '').join(' ') : n.type === 'BinaryExpression' ? `${words(bare(n.left))} ${words(bare(n.right))}` : n.type === 'StringLiteral' ? n.value : ' ');

  const onCall = (n) => {
    const callee = bare(n.callee);
    const name = called(n);
    const args = n.arguments;
    if (!name || !args.length) return;
    const owner = isMember(callee) ? bare(callee.object) : null;
    const ownerName = owner?.type === 'Identifier' ? owner.name : isMember(owner) ? keyOf(owner) : null;
    const line = isMember(callee) ? callee.property.loc.start.line : lineOf(callee);
    if (owner && name === 'insertAdjacentHTML' && args[1]) return html(args[1], line, 'insertAdjacentHTML is called with');
    if (ownerName === 'document' && /^write(?:ln)?$/.test(name)) return html(args[0], line, 'document.write is called with');
    if (ownerName === 'window' && name === 'open') return link(args[0], line, 'window.open');
    if (ownerName === 'location' && /^(?:assign|replace)$/.test(name)) return link(args[0], line, 'location');
    if (name === 'redirect' || name === 'permanentRedirect') return away(n, line);
    if (owner && SQL_CALL.test(name)) {
      const b = built(args[0]);
      if (b && SQL_TEXT.test(words(b.text ?? b.node))) {
        const v = plainly(ask(b.node, f, 'sql', line), [b.node], kinds.sql, n);
        const call = `${ownerName ? `${ownerName}.` : ''}${name}()`;
        if (v) push('sql-concat', file, line, {
          fault: `${file}:${line} builds the SQL for ${call} from values in the text itself (${(b.text ?? b.node).type === 'TemplateLiteral' ? 'a template with ${...}' : 'strings joined with +'}). A value with a quote in it rewrites the query: it can read every table the connection can, or change rows. Pass values as parameters ($1, ?) in the driver's second argument, and take identifiers (a column, a sort order) from a fixed allow-list.`,
          seen: `${file}:${line} gives ${call} an SQL text with ${into(v, b.node)} put into it.`,
          harm: 'It is one if that can hold a value that a caller sends, since a quote in it rewrites the query. A placeholder, or a name that the code itself chooses, does no harm.',
        },
          "Replace each interpolated value with a placeholder ($1, $2 for node-postgres; ? for MySQL) and pass the values as the call's second argument; for a LIKE search, put the wildcards in the parameter ('%' || $1 || '%', or `%${q}%` as the value). Identifiers come from an allow-list object.", v);
        return undefined;
      }
    }
    if (supabase && owner && /^(?:or|filter|not|match)$/.test(name)) return filters(n, name, args, line);
    shell(n, name, owner, ownerName, args, line);
    return code(n, name, owner, ownerName, args, line);
  };

  const filters = (n, name, args, line) => {
    if (name === 'match') {
      const whole = text.slice(args[0].start, args[0].end).replace(/\s/g, '');
      if (args.length !== 1 || !WHOLE_REQUEST.test(whole)) return;
      push('postgrest-filter', file, line, `${file}:${line} filters a Supabase query with .match(${whole}): every key the caller sends becomes a column filter, so the caller chooses which columns the query matches on (another user's id, a status, a role) as well as their values. Name the columns: .eq('id', ${whole}.id), and take the caller's id from the session, never from the request.`,
        "Replace .match(<request object>) with one .eq(column, value) per column the action allows, each value read from the request by name and checked; take ownership columns (user_id) from the verified session.");
      return;
    }
    for (const a of name === 'or' ? args.slice(0, 1) : args.slice(1, 3)) {
      const b = built(a);
      const v = b && ask(b.node, f, 'sql', line);
      if (!v) continue;
      push('postgrest-filter', file, line, `${file}:${line} builds the filter for .${name}() from values in the code, and supabase-js passes ${name === 'or' ? 'that string' : 'its operator and value'} to PostgREST as written. PostgREST reads , . : ( ) in it as syntax, so a value with a comma adds conditions of its own (id.gt.0 matches every row) or a closing parenthesis ends the group. Use the specific filter methods (.eq, .ilike, .in), which send a value as a value; where .or() is needed, check each value against what it must be (a number, a pattern of letters and digits) before building the string.`,
        "Replace the built filter with chained filter methods (.eq(column, value), .ilike(column, `%${value}%`)); if the conditions must be ORed, validate each value against a strict pattern first, or wrap it in double quotes after removing any double quote and backslash from it.", v);
      return;
    }
  };

  // Whether an option can be anything but off.
  const canBeOn = (node) => {
    let on = false;
    const starts = flow.starts(node, f, { stop: (n) => { if (n.type === 'BooleanLiteral' && n.value || /^(?:StringLiteral|BinaryExpression|UnaryExpression|TemplateLiteral)$/.test(n.type)) on = true; return false; } });
    return on || starts.some((s) => s.k !== 'fixed');
  };
  const shell = (n, name, owner, ownerName, args, line) => {
    const runs = !owner && childProcess && /^exec(?:Sync)?$/.test(name) || owner && /^exec(?:Sync)?$/.test(name) && /^(?:child_process|cp|childProcess|proc)$/.test(ownerName ?? '') || !owner && /^execaCommand(?:Sync)?$/.test(name);
    const option = /^(?:spawn|spawnSync|execFile|execFileSync|execa|execaSync)$/.test(name) && args.map(bare).filter((a) => a.type === 'ObjectExpression').flatMap((a) => a.properties).find((p) => (p.key?.name ?? p.key?.value) === 'shell');
    // { shell: false, ...options }: what is spread after it may turn it on.
    const over = option && args.map(bare).some((a) => a.type === 'ObjectExpression' && a.properties.includes(option) && a.properties.slice(a.properties.indexOf(option)).some((p) => p.type === 'SpreadElement'));
    if (!runs && !option) return;
    if (!runs && !over && !canBeOn(option.value) && proved({ check: 'shell-exec', file, line }, 'every value that shell is given here is false', { file, line: lineOf(option) })) return;
    if (runs && !built(args[0])) return;
    const starts = (runs ? args.slice(0, 1) : args.slice(0, 2).filter((a) => bare(a).type !== 'ObjectExpression')).flatMap((a) => flow.starts(a, f, kinds.shell));
    const given = runs ? args.slice(0, 1) : args.slice(0, 2).filter((a) => bare(a).type !== 'ObjectExpression');
    const v = plainly(weighed(flow, starts, 'shell', file, '', { check: 'shell-exec', file, line }), given, kinds.shell, n);
    if (!v) return;
    const open = [...new Set(given.flatMap((a) => openParts(flow, a, f, kinds.shell)).map((p) => quoted(p.node, p.f)))];
    push('shell-exec', file, line, {
      seen: `${file}:${line} runs a shell command (${name}${runs ? '' : ' with shell: true'})${open.length ? ` with ${open.slice(0, 3).join(', ')} in it` : ' put together from values'}.`,
      harm: 'It is one if somebody else can have a say in that: a ;, a $() or a backtick in it runs commands of its own. execFile with an argument array and no shell takes each value as one argument.',
      fault: `${file}:${line} runs a shell command (${name}${runs ? '' : ' with shell: true'}) built from values in the code. A value with ;, $(), a backtick or a space in it runs commands of its own on the server, with the server's rights. Call the program directly with an argument array and no shell: execFile('zip', ['-j', out, input]).`,
    },
      "Use execFile (or spawn) with the program and an argument array, without shell: true; check each value against what it must be (a numeric id, a file name from an allow-list) and pass it as one argument, after '--' where the program supports it.", v);
  };

  const code = (n, name, owner, ownerName, args, line) => {
    const isFunction = name === 'Function' && (!owner || /^(?:window|globalThis)$/.test(ownerName ?? ''));
    // redis.eval(), where what redis is was seen. A name alone may be the window of a frame.
    const made = name === 'eval' && owner ? flow.def(owner, f) : null;
    if ((/^(?:ioredis|redis|@redis\/|@upstash\/redis|@vercel\/kv|iovalkey)/.test(made?.ext ?? '') || made?.node && /^(?:ObjectExpression|Class(?:Declaration|Expression))$/.test(made.node.type)) && proved({ check: 'dynamic-eval', file, line }, `eval() is a function of ${ownerName ?? 'an object'} here, and not the one that runs JavaScript`, { file, line })) return;
    const isTimer = !owner && /^set(?:Timeout|Interval)$/.test(name);
    const isVm = vm && owner && (/^(?:runInNewContext|runInThisContext|runInContext|compileFunction)$/.test(name) || name === 'Script' && ownerName === 'vm');
    if (name !== 'eval' && !isFunction && !isTimer && !isVm || !owner && isLocal(name, n)) return;
    if (isTimer && !built(args[0])?.here) return;
    // script.runInContext(context): what it runs was given to new vm.Script(), which is judged where it stands.
    const script = isVm && /^runIn/.test(name) && ownerName !== 'vm' ? madeBy(owner) : null;
    const compiled = script?.type === 'NewExpression' && called(script) === 'Script' && /^(?:node:)?vm$/.test(flow.def(script.callee, f)?.ext ?? '') ? script : null;
    // new vm.Script() is a place of its own; new Script() is not seen there.
    if (compiled && bare(bare(compiled.callee).object)?.name === 'vm' && proved({ check: 'dynamic-eval', file, line }, 'it runs the script that is made there, and is given only where to run it', { file, line: lineOf(compiled) })) return;
    const given = isFunction ? args : (compiled?.arguments ?? args).slice(0, 1);
    let v = plainly(weighed(flow, given.flatMap((a) => flow.starts(a, f, kinds.code)), 'code', file, '', { check: 'dynamic-eval', file, line }), given, kinds.code, n);
    if (!v) return;
    if (name === 'eval' && owner && !/^(?:window|globalThis|self|global)$/.test(ownerName ?? '')) v = { level: 'hand', why: `it is a function of ${ownerName ?? 'an object'}, and whether that is the one that runs JavaScript was not followed` };
    const open = [...new Set(given.flatMap((a) => openParts(flow, a, f, kinds.code)).map((p) => quoted(p.node, p.f)))];
    const runs = `${file}:${line} runs code built at run time (${isFunction ? 'new Function' : name}${isTimer ? ' with a string' : ''})`;
    push('dynamic-eval', file, line, {
      seen: `${runs}${open.length ? ` with ${open.slice(0, 3).join(', ')} in it` : ''}.`,
      harm: 'It is one if somebody else can have a say in that text: it runs as code of the app. Then replace it with a fixed table of functions keyed by name, or JSON.parse for data.',
      fault: `${runs}. Whoever has a say in any part of it runs JavaScript of their own there. Replace it with data the code interprets: a fixed table of functions keyed by name, or JSON.parse for data.`,
    },
      'Remove the dynamic evaluation: map each allowed rule or expression to a function in a fixed object and look it up by name; parse data with JSON.parse; pass functions, not strings, to setTimeout and setInterval.', v);
  };

  let routes = null;
  const routeAt = (n) => {
    if (!routes) { routes = []; try { const tokens = tokenize(text, { jsx: /\.[jt]sx$/.test(file) }); routes = routesIn(file, text, tokens).routes.filter((r) => r.handler).map((r) => ({ r, from: tokens[r.handler.from].start, to: tokens[r.handler.to].end })); } catch { routes = []; } }
    return routes.find((x) => x.from <= n.start && n.end <= x.to)?.r ?? null;
  };
  // Whether the Express of this package may be one that writes a backslash in an address as %5C.
  const escapesBackslash = (n) => {
    const owner = isMember(bare(n.callee)) ? bare(bare(n.callee).object) : null;
    if (owner?.type !== 'Identifier' || !/^(?:res|response|reply)$/.test(owner.name)) return false;
    const [, how, major, minor] = /^([~^]?)(\d+)(?:\.(\d+))?/.exec(dependencyOf(flow, file, 'express') ?? '') ?? [];
    return major !== undefined && how !== '^' && (Number(major) < 4 || Number(major) === 4 && Number(minor ?? 20) < 20);
  };
  const filtered = (n, to, line) => {
    const passed = [];
    let v = weighed(flow, flow.starts(to, f, kinds.path(passed)), 'link', file);
    if (v?.level !== 'problem' || !passed.length) return;
    if (PERSON_URL.test(v.from.split(',')[0])) v = { level: 'hand', why: 'by its name it is the address of somebody\'s own site, which is meant to lead away' };
    const lets = passed.includes('//') ? '//' : '/\\';
    // Without its first /, and still clean: what holds the host was followed.
    if (passed.every((x) => x === NEARBY) && !weighed(flow, flow.starts(to, f, kinds.path(null)), 'link', file) && proved({ check: 'redirect-filter', file, line }, 'the host of the address is held to one that the caller does not choose', { file, line })) return;
    if (passed.every((x) => x === NEARBY)) v = { level: 'hand', why: 'the code beside it looks at a backslash or at the host, and that a wrong address is refused there was not followed' };
    if (lets !== '//' && isCall(n) && escapesBackslash(n) && proved({ check: 'redirect-filter', file, line }, 'this version of Express writes a backslash as %5C in the address it sends', { file, line })) return;
    const r = routeAt(n);
    push('redirect-filter', file, line, `${r ? `${r.method} ${r.path}` : 'This code'} sends the visitor to a path taken from the request (${file}:${line}), and the filter in front lets ${lets}other.example through, which a browser reads as ${lets === '//' ? 'an address on that site' : '//other.example, an address on that site'}. A link to your site can send people on to a look-alike sign-in page.`,
      ownSite(servedBy(flow.root, file)), v, r ? [{ method: r.method === 'ALL' ? 'GET' : r.method, route: r.path }] : null);
  };
  const away = (n, line) => {
    // redirect(308, to), redirect(StatusCodes.FOUND, to): the first says how, and not where to.
    const status = (a) => a.type === 'NumericLiteral' || isMember(a) && /status|http/i.test(text.slice(bare(a.object).start, bare(a.object).end)) && /^[A-Z_]+$|^\$?\d+/.test(keyOf(a) ?? '');
    const given = n.arguments.map(bare).filter((a) => a.type !== 'ObjectExpression');
    const to = given.find((a) => !status(a)) ?? given.find((a) => a.type !== 'NumericLiteral');
    if (!to) return;
    let v = ask(to, f, 'away', line);
    if (v?.level !== 'problem') filtered(n, to, line);
    if (!v) return;
    if (v.level === 'problem' && PERSON_URL.test(v.from.split(',')[0])) v = { level: 'hand', why: `it leads to ${v.from}, and a visitor may mean to go there` };
    const r = routeAt(n);
    push('unsafe-url-scheme', file, line, {
      fault: `${r ? `${r.method} ${r.path}` : 'This code'} redirects to a URL ${/^(?:the request|the path of the request|the page's address)/.test(v.from ?? '') ? 'taken from the request' : 'that the app does not choose'} (${file}:${line}), and no check of where it goes was seen. A link to your site can send users on to a look-alike sign-in page. Redirect only to a path on this site, or to an allow-list of hosts.`,
      seen: `${r ? `${r.method} ${r.path} (${file}:${line})` : `${file}:${line}`} redirects to ${into(v, to)}.`,
      see: 'away',
      harm: 'It is one if whoever made the link can choose where it leads: a link to your site can then send people on to a look-alike sign-in page.',
    }, v.level === 'hand' ? `Where a caller can choose the address: ${ownSite(servedBy(flow.root, file))}` : ownSite(servedBy(flow.root, file)), v, r ? [{ method: r.method === 'ALL' ? 'GET' : r.method, route: r.path }] : null);
  };

  const visit = (n) => {
    if (seen.has(n)) return;
    seen.add(n);
    if (isCall(n) || n.type === 'NewExpression') onCall(n);
    else if (/^(?:ClassMethod|ObjectMethod|TSMethodSignature|TSDeclareMethod)$/.test(n.type) && !n.computed && n.key?.name === 'eval') proved({ check: 'dynamic-eval', file, line: lineOf(n) }, 'a method called eval is declared here, and nothing is run by it', { file, line: lineOf(n) });
    else if (n.type === 'AssignmentExpression' && /^\+?=$/.test(n.operator)) {
      const left = bare(n.left);
      const key = isMember(left) ? keyOf(left) : left.type === 'Identifier' && left.name === 'location' && !isLocal('location', n) ? 'location' : null;
      if (key && isMember(left) && ofStyle(left.object, key) && proved({ check: 'html-sink', file, line: lineOf(left.property) }, 'it is a <style> element, whose text holds no markup', { file, line: lineOf(ofStyle(left.object, key)) })) {}
      else if (key === 'innerHTML' || key === 'outerHTML') html(n.right, lineOf(isMember(left) ? left.property : left), `${key} is set to`, isMember(left) ? left.object : null);
      else if (n.operator === '=' && key === 'href' && isMember(left) && noElement(left)) link(n.right, lineOf(left), RECORD);
      else if (n.operator === '=' && key === 'href' && isMember(left) && loadsOnly(left) && proved({ check: 'unsafe-url-scheme', file, line: lineOf(left) }, 'it is a <link> element, which the page loads from and nobody follows', { file, line: lineOf(loadsOnly(left)) })) {}
      else if (n.operator === '=' && key === 'href') link(n.right, lineOf(left), isMember(left) && /(?:^|\.)location$/.test(text.slice(left.object.start, left.object.end)) ? 'location' : "a link's href");
      else if (n.operator === '=' && key === 'location' && (left.type === 'Identifier' || /^(?:window|document)$/.test(bare(left.object).name ?? ''))) link(n.right, lineOf(left), 'location');
    } else if (n.type === 'JSXAttribute' && n.value?.type === 'JSXExpressionContainer') {
      const name = n.name.type === 'JSXNamespacedName' ? `${n.name.namespace.name}:${n.name.name.name}` : n.name.name;
      if (name === 'dangerouslySetInnerHTML') { const o = bare(n.value); const p = o.type === 'ObjectExpression' && o.properties.find((x) => (x.key?.name ?? x.key?.value) === '__html'); if (p) html(p.value, lineOf(n), 'dangerouslySetInnerHTML is given', null, /^(?:script|style)$/.exec(elementAt(text, n.start) ?? '')?.[0] ?? null); } else if (/^(?:href|xlink:href|xlinkHref|formAction|action)$/.test(name) && followed(elementAt(text, n.start))) link(n.value, lineOf(n), "a link's href", true, elementAt(text, n.start), name);
    }
    for (const c of children(n)) visit(c);
  };
  visit(f.program);
  asText(f, push, seen);
  if (f.markup) template(f, flow, html, link, push);
  if (named.length) {
    const lines = [...new Set(named.map((x) => x.line))].sort((a, b) => a - b);
    const sorted = [...named].sort((a, b) => a.line - b.line);
    push('unsafe-url-scheme', file, lines[0], {
      seen: named.length === 1 ? `${file}:${lines[0]} ${named[0].does} ${named[0].shown}.` : `${file} has ${named.length} links whose address was not followed to its start: ${sorted.slice(0, 6).map((x) => `${x.shown} (line ${x.line})`).join(', ')}${named.length > 6 ? ' and others' : ''}.`,
      harm: 'It is one if somebody else can write such an address and nothing holds it to http: or https: on the way: a javascript: address runs script in the session of whoever follows it.',
    },
      "Parse the value with new URL() and use it only when its protocol is 'https:' or 'http:' (otherwise render no link), in one helper used at every link.", { level: 'hand', why: sorted[0].why }, null, lines.map((line) => ({ file, line })));
  }
}

// What to do with a value in a tag that holds no markup.
const SHOW = { script: ["write < as \\u003c, as in JSON.stringify(data).replace(/</g, '\\\\u003c'), so that no value can end the script", "Write JSON.stringify(data).replace(/</g, '\\\\u003c') in the script tag: data in a script is no place for a sanitiser of HTML."],
  style: ['keep < out of every value in it, so that none can end the style tag', 'Hold each value to what it must be (a colour, a length) before it goes into the style tag.'] };

// A page that the server writes as a text: a value that a request names and that
// lands between <script> and </script> in it. JSON.stringify() leaves a
// </script> as it is, so it keeps nobody in. Only where a request was seen to
// name the value, as most such texts are filled by the app itself.
function inScript(f, flow, kinds, push) {
  const { file, text } = f;
  if (!/<script/i.test(text)) return;
  // html`...` of a library writes its values out itself.
  const plainText = (n) => { const up = f.parent.get(n); return up?.type !== 'TaggedTemplateExpression' || isMember(up.tag) && keyOf(up.tag) === 'raw' && flow.builtin(bare(up.tag.object), f, /^String$/); };
  const visit = (n) => {
    if (n.type === 'TemplateLiteral' && n.expressions.length && plainText(n)) {
      let before = '';
      n.expressions.forEach((value, i) => {
        before += `${n.quasis[i].value.cooked ?? n.quasis[i].value.raw} `;
        if (!/<script\b[^>]*>(?:(?!<\/script)[\s\S])*$/i.test(before)) return;
        const starts = flow.starts(value, f, kinds.html);
        const theirs = starts.find((s) => s.k === 'request');
        if (!theirs) return;
        const parts = openParts(flow, value, f, kinds.html).filter((p) => p.starts.some((s) => s.k === 'request'));
        const said = parts.length ? quoted(parts[0].node, parts[0].f) : `\`${text.slice(value.start, value.end)}\``;
        const line = value.loc.start.line;
        push('html-sink', file, line, {
          fault: `${file}:${line}: a page that is written as a text puts ${said} into a <script> tag as it comes.`,
          seen: `${file}:${line} puts a text into a <script> tag of a page that the server writes, with ${said} in it.`,
          harm: `It is one if nothing escapes that on the way and the page is sent as HTML: a </script> in it ends the script, and what follows runs in the page of whoever opens such a link. Then ${SHOW.script[0]}.`,
        }, SHOW.script[1], { level: 'problem', from: `${theirs.what || 'the request'} (${theirs.line ? `${theirs.file}:${theirs.line}` : theirs.file})`, met: stands(starts.met) });
      });
    }
    for (const c of children(n)) visit(c);
  };
  visit(f.program);
}

// A page or a script that the file holds as text and hands to a browser: what
// is in it is no code of this file, so its values were not followed.
const IN_TEXT = [
  ['html-sink', /\.(?:inner|outer)HTML\s*\+?=(?!=|\s*(?:''|""|'[^'\n]*'|"[^"\n]*")[^\S\n]*(?:[;}]|\n(?!\s*\+)|\\?["'](?=[\s>/])))|insertAdjacentHTML\(|document\.write\((?!\s*(?:'[^'\n]*'|"[^"\n]*")\s*\))|\bv-html=/g, 'writes HTML into a page with a value in it'],
  ['dynamic-eval', /(?<![\w$.])(?:eval|Function)\(/g, 'runs code built at run time'],
  ['unsafe-url-scheme', /window\.open\((?!\s*(?:['"`)]))|\.href\s*=(?!=|\s*(?:['"`](?!\s*javascript:)|(?:window\.)?location\.(?:origin|pathname|href)\s*[;+}]))|\bhref=\{(?!\s*['"`])|(?<=\s):href="/g, 'opens or links to an address that it works out'],
];
// l = document.createElement('link'); l.href = file: a page loads from it, and nobody follows it.
function loadedIn(text, m, all) {
  const name = m[0].startsWith('.href') && /(?<![\w$.])([\w$]+)$/.exec(text.slice(Math.max(0, m.index - 80), m.index))?.[1]?.replace(/\$/g, '\\$');
  const times = (re) => (all.match(new RegExp(`(?<![\\w$.])${name}\\s*=(?!=)${re}`, 'g')) ?? []).length;
  const made = name ? times('\\s*document\\.createElement\\(\\\\?["\']link\\\\?["\']\\)') : 0;
  // The same name may stand for another element further on.
  return made > 0 && made === times('');
}
// ON a.href = b.href: a column of that name, in a query.
const SQL_WORDS = [[/\bSELECT\b/, /\bFROM\b/], [/\bINSERT\s+INTO\b/], [/\bUPDATE\b/, /\bSET\b/], [/\bDELETE\s+FROM\b/], [/\bMERGE\s+INTO\b/]];
const inSql = (text) => SQL_WORDS.some((all) => all.every((re) => re.test(text))) && !/<\/?\w|\bfunction\b|=>|\bdocument\.|\bwindow\./.test(text);
// What is written or opened there, as it stands.
const what = (text, m) => text.slice(m.index + m[0].length, m.index + m[0].length + 200).split(/[;\n]/)[0].replace(/\\(?=["'`])/g, '').replace(/`/g, "'").trim().replace(/^(.{50}).+$/, '$1...');
const CLEANER = /(?<![\w$.])((?:esc|sanitize|safe)[\w$]{0,30}|DOMPurify\.sanitize)\s?\(/i;
function asText(f, push, seen) {
  const at = new Map();
  const shown = new Map();
  const cleans = new Map();
  const whole = (n) => { const up = f.parent.get(n); return up?.type === 'TemplateLiteral' ? f.text.slice(up.start, up.end) : f.text.slice(n.start, n.end); };
  const added = (n) => { let top = n; for (let up = f.parent.get(top); up && (up.type === 'TemplateLiteral' || up.type === 'BinaryExpression' && up.operator === '+'); up = f.parent.get(top)) top = up; return f.text.slice(top.start, top.end); };
  for (const n of seen) {
    if (n.type !== 'TemplateElement' && n.type !== 'StringLiteral') continue;
    const text = f.text.slice(n.start, n.end);
    if (text.length < 40) continue;
    const column = /\bhref\s*=/.test(text) && inSql(whole(n));
    const inQuery = column && proved({ check: 'unsafe-url-scheme', file: f.file, line: n.loc.start.line }, 'href is the name of a column here, in a query', { file: f.file, line: n.loc.start.line });
    const all = added(n);
    for (const [check, re] of IN_TEXT) if (!inQuery || check !== 'unsafe-url-scheme') for (const m of text.matchAll(re)) if (!loadedIn(text, m, all)) {
      const line = n.loc.start.line + text.slice(0, m.index).split('\n').length - 1;
      at.set(check, [...(at.get(check) ?? []), line]);
      shown.set(`${check}|${line}`, what(text, m));
      const by = CLEANER.exec(all);
      if (by && !cleans.has(check)) cleans.set(check, { name: by[1], line: f.text.indexOf(by[0], n.start) < 0 ? line : f.text.slice(0, f.text.indexOf(by[0], n.start)).split('\n').length });
    }
  }
  for (const [check, , does] of IN_TEXT) {
    const lines = [...new Set(at.get(check) ?? [])].sort((a, b) => a - b);
    if (lines.length) push(check, f.file, lines[0], `${f.file} holds a page or a script as text, and what it holds ${does} (${lines.slice(0, 6).map((l) => `line ${l}${shown.get(`${check}|${l}`) ? `: \`${shown.get(`${check}|${l}`)}\`` : ''}`).join(', ')}${lines.length > 6 ? ` and ${lines.length - 6} more` : ''}).`,
      'Look at where the text is sent. Where a browser runs it, set text with textContent, and follow an address only when it starts with https: or http:.', { level: 'hand', why: cleans.has(check) ? `code that stands in a text is not followed here. It calls ${cleans.get(check).name}() (line ${cleans.get(check).line}), and whether every value goes through that was not judged` : lines.every((l) => shown.get(`${check}|${l}`)?.startsWith('URL.createObjectURL(')) ? 'such an address leads to data that the page has put together itself, and what is in that was not followed' : 'code that stands in a text is not followed here, so where the value comes from was not seen' }, null, lines.map((line) => ({ file: f.file, line })));
  }
}

// The expressions a Vue or Svelte page holds in its markup.
function template(f, flow, html, link, push) {
  const { text } = f;
  const lineAt = (i) => text.slice(0, i).split('\n').length;
  const expression = (code, at) => {
    let node;
    try { node = parseText('x.ts', `(${code})`).body[0]?.expression; } catch { return null; }
    if (!node) return null;
    const line = lineAt(at) - 1;
    const move = (n, up) => { f.parent.set(n, up); n.start += at - 1; n.end += at - 1; if (n.loc) n.loc = { start: { line: n.loc.start.line + line }, end: { line: n.loc.end.line + line } }; for (const c of children(n)) move(c, n); };
    move(node, null);
    return node;
  };
  const handled = /\.html?$/.test(f.file) ? filledIn(f, push, lineAt) : new Set();
  f.each ??= new Map();
  for (const m of text.matchAll(/\{#each\s+([^}]+?)\s+as\s+([A-Za-z_$][\w$]*)|v-for\s*=\s*"\s*\(?\s*([A-Za-z_$][\w$]*)[^"]*?\s(?:in|of)\s+([^"]+)"/g)) {
    const node = expression(m[1] ?? m[4], m.index);
    if (node) f.each.set(m[2] ?? m[3], { node, f });
  }
  // The code between a brace and the one that closes it, over any in a template or an object.
  const braced = (from) => { let depth = 0; for (let k = from; k < text.length && k < from + 4000; k++) if (text[k] === '{') depth++; else if (text[k] === '}' && !--depth) return text.slice(from + 1, k); return null; };
  const isLink = (at) => followed(elementAt(text, at));
  const uses = [
    ['html-sink', /\bv-html\s*=\s*"([^"]+)"/g, (n, line) => html(n, line, 'v-html renders'), () => true],
    ['html-sink', /\{@html\s/g, (n, line) => html(n, line, '{@html} renders'), () => true],
    ['unsafe-url-scheme', /(?:\bv-bind:|(?<=\s):)(?:href|action)\s*=\s*"([^"]+)"/g, (n, line) => link(n, line, "a link's href"), isLink],
    ['unsafe-url-scheme', /(?<=\s)(?:href|action)\s*=\s*"?\{/g, (n, line) => link(n, line, "a link's href"), isLink],
  ];
  for (const [check, re, use, here] of uses) for (const m of text.matchAll(re)) {
    if (/<!--(?:(?!-->)[\s\S])*$/.test(text.slice(Math.max(0, m.index - 2000), m.index)) || !here(m.index + 1)) continue;
    if (handled.has(m.index)) continue;
    const open = m[1] === undefined ? text.indexOf('{', m.index) : -1;
    const code = m[1] ?? braced(open)?.replace(/^@html\s/, '      ');
    const line = lineAt(m.index);
    // A single | in a Vue page hands the value to a filter, and is no sum of bits.
    const node = code && !(m[1] && /[^|]\|[^|]/.test(code)) && expression(code, open < 0 ? m.index + m[0].indexOf(code) : open + 1);
    if (node) use(node, line);
    else push(check, f.file, line, `${f.file}:${line} ${check === 'html-sink' ? 'renders a value as markup' : 'takes the address of a link from a value'}.`, check === 'html-sink' ? 'Clean the value with DOMPurify.sanitize(...) where it is rendered.' : 'Follow the address only when it starts with https: or http:.', { level: 'hand', why: 'what stands there was not read as code' });
  }
}

// <a href="{{ url }}"> in a page that a template engine fills in (Liquid, Jinja, Handlebars and their like).
function filledIn(f, push, lineAt) {
  const { text, file } = f;
  const open = [];
  const handled = new Set();
  for (const m of text.matchAll(/(?<=\s)(?:href|action)\s*=\s*["']?\{\{[{-]?/g)) {
    if (/<!--(?:(?!-->)[\s\S])*$/.test(text.slice(Math.max(0, m.index - 2000), m.index)) || !followed(elementAt(text, m.index + 1))) continue;
    handled.add(m.index);
    const line = lineAt(m.index);
    const from = m.index + m[0].length;
    const near = text.slice(from, from + 300);
    const end = near.indexOf('}}');
    const inside = near.slice(0, end < 0 ? 60 : end).replace(/-$/, '').trim();
    if (/^(['"])(?:https?:\/\/|\/|#)[^'"]*\1\s*(?:\|\s*\w+\s*)*$/i.test(inside) && end >= 0 && proved({ check: 'unsafe-url-scheme', file, line }, 'the address is written in the template', { file, line })) continue;
    open.push({ line, shown: `\`{{ ${inside.slice(0, 50).replace(/\s+/g, ' ')}${end < 0 || inside.length > 50 ? '...' : ''} }}\`` });
  }
  if (!open.length) return handled;
  const lines = [...new Set(open.map((x) => x.line))];
  push('unsafe-url-scheme', file, lines[0], {
    seen: `${file} is a template, and the address of ${open.length === 1 ? 'a link' : `${open.length} links`} in it is filled in when it is rendered: ${open.slice(0, 6).map((x) => `${x.shown} (line ${x.line})`).join(', ')}${open.length > 6 ? ' and others' : ''}.`,
    harm: 'It is one if somebody else can write that address: in a page that a browser shows, a javascript: address runs script in the session of whoever follows it.',
  }, "Let only an address that starts with https: or http: into the template.", { level: 'hand', why: 'what renders the template, and what it gives it, were not followed' }, null, lines.map((line) => ({ file, line })));
  return handled;
}
