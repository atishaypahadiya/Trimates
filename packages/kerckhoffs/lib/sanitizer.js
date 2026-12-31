// Whether a sanitizer still keeps scripts out with the settings it is given.
// It does with none. With settings it does only when they are read whole, and
// every one of them is on a list known to be harmless: a new or unknown one
// is not taken for safe.

import { bare } from './flow.js';

const TAGS = new Set('a abbr address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del details dfn dir div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd label li main map mark menu nav ol p picture pre q rp rt ruby s samp section small source span strike strong sub summary sup table tbody td tfoot th thead time tr tt u ul var video audio track wbr'.split(' '));
const ATTRS = /^(?:abbr|align|alt|border|cellpadding|cellspacing|checked|cite|class|classname|color|cols|colspan|controls|coords|crossorigin|datetime|decoding|dir|disabled|download|height|href|hreflang|id|kind|label|lang|loading|loop|media|muted|name|open|playsinline|poster|preload|rel|reversed|role|rows|rowspan|scope|size|sizes|span|spellcheck|src|srclang|srcset|start|style|summary|tabindex|target|title|translate|type|valign|value|width|data-[\w-]+|aria-[\w-]+|data-\*|aria-\*)$/i;
const SCHEMES = /^(?:https?|mailto|tel|sms|ftp|ftps)$/i;

const text = (n) => (n?.type === 'StringLiteral' ? n.value : null);
const words = (ok) => (n, own) => list(n, own, (x) => text(x) !== null && ok(text(x)));
const flag = (n) => n.type === 'BooleanLiteral';
const any = () => true;
const TAG = words((x) => TAGS.has(x.toLowerCase()));
const ATTR = words((x) => ATTRS.test(x));
const nothing = (n) => n.type === 'ArrayExpression' && !n.elements.length;
const last = (n) => (/MemberExpression$/.test(n?.type ?? '') && !n.computed ? n.property.name : null);

// A list written out, or the library's own with more put after it.
function list(node, own, ok) {
  const n = bare(node);
  if (n?.type === 'ArrayExpression') return n.elements.every((x) => (x?.type === 'SpreadElement' ? list(x.argument, own, ok) : !!x && ok(bare(x))));
  if (/CallExpression$/.test(n?.type ?? '') && last(bare(n.callee)) === 'concat') return list(bare(n.callee).object, own, ok) && n.arguments.every((x) => (text(bare(x)) !== null ? ok(bare(x)) : list(x, own, ok)));
  return own(n);
}
const byTag = (each, tag = (x) => x === '*' || TAGS.has(x.toLowerCase())) => (n, own) => own(n) || n.type === 'ObjectExpression' && n.properties.every((p) => (p.type === 'SpreadElement' ? own(bare(p.argument)) : p.type === 'ObjectProperty' && !p.computed && tag(p.key.name ?? p.key.value ?? '') && each(bare(p.value), own, p.key.name ?? p.key.value)));

const PURIFY = {
  ALLOWED_TAGS: TAG, ADD_TAGS: TAG, ALLOWED_ATTR: ATTR, ADD_ATTR: ATTR, FORBID_TAGS: any, FORBID_ATTR: any, FORBID_CONTENTS: any,
  USE_PROFILES: byTag(flag, (x) => /^(?:html|svg|svgFilters|mathMl)$/.test(x)),
  ALLOW_DATA_ATTR: flag, ALLOW_ARIA_ATTR: flag, KEEP_CONTENT: flag, FORCE_BODY: flag, SAFE_FOR_TEMPLATES: flag, SANITIZE_NAMED_PROPS: flag, RETURN_DOM: flag, RETURN_DOM_FRAGMENT: flag, RETURN_TRUSTED_TYPE: flag,
  SANITIZE_DOM: (n) => n.value === true,
};
const SANITIZE = {
  allowedTags: TAG, allowedAttributes: byTag(ATTR), allowedSchemes: words((x) => SCHEMES.test(x)), allowedSchemesAppliedToAttributes: () => false,
  // An image does not run what a data: address holds.
  allowedSchemesByTag: byTag((n, own, tag) => words((x) => SCHEMES.test(x) || tag === 'img' && x === 'data')(n, own)),
  allowedClasses: any, allowedStyles: any, allowProtocolRelative: flag, disallowedTagsMode: (n) => text(n) !== null, enforceHtmlBoundary: flag, exclusiveFilter: any, selfClosing: any, allowedIframeHostnames: any, allowedIframeDomains: any,
};
const RULES = byTag(ATTR, (x) => TAGS.has(x.toLowerCase()));
const XSS = { whiteList: RULES, allowList: RULES, stripIgnoreTag: flag, stripIgnoreTagBody: (n) => flag(n) || n.type === 'ArrayExpression', stripBlankChar: flag, allowCommentTag: (n) => n.value === false, css: any };
const KATEX = { displayMode: flag, throwOnError: flag, output: (n) => text(n) !== null, errorColor: (n) => text(n) !== null, strict: any, trust: (n) => n.value === false, macros: (n) => n.type === 'ObjectExpression' && !n.properties.length, fleqn: flag, leqno: flag };

const defaults = (n, from) => last(n) === 'defaults' && from(n.object);
// sanitizeHtml.defaults.allowedTags = false, anywhere in the project, changes every call, the one
// with no settings too. Under a name of its own, what is done to it later was not followed.
const REFILLED = /(?<!\b(?:const|let|var)\s+)\b(?:defaults|whiteList)\b(?:\s*\.\s*\w+|\s*\[[^\]]*\])*\s*(?:=(?![=>])|\.\s*(?:push|unshift|splice|add)\s*\()|\bassign\(\s*[\w.]*\b(?:defaults|whiteList)\b|\b(?:const|let|var)\s+[\w$]+\s*=\s*[\w$]+\.(?:defaults|whiteList)\b(?:\.\w+)?\s*(?:[;,\n]|$)|\bdelete\s+[\w.]*\b(?:defaults|whiteList)\b/;
const LIBRARY = /['"](?:sanitize-html|xss)['"]|\bsanitize\w*\s*\.\s*defaults\b|\b(?:filter)?xss\s*\.\s*whiteList\b/i;

const KNOWN = [
  [/dompurify$/, PURIFY, () => false],
  [/^sanitize-html$/, SANITIZE, (n, from) => /^(?:allowedTags|allowedAttributes|allowedSchemes)$/.test(last(n) ?? '') && defaults(bare(n.object), from)],
  [/^xss$/, XSS, (n, from) => last(n) === 'whiteList' && from(n.object) || /CallExpression$/.test(n?.type ?? '') && /^getDefault(?:White|Allow)List$/.test(last(bare(n.callee)) ?? bare(n.callee).name ?? '') && from(bare(n.callee).object ?? n.callee)],
  [/^katex$/, KATEX, () => false],
];

// The settings as they are written out, { none } when none are given, or null when they were not read whole.
function settingsOf(node, f, flow, ctx, left = 6) {
  const n = bare(node);
  if (!n || n.type === 'Identifier' && n.name === 'undefined') return { none: true };
  if (!left) return null;
  if (n.type === 'ObjectExpression') return { node: n, f };
  if (last(n) === 'defaults') return { node: { type: 'ObjectExpression', properties: [{ type: 'SpreadElement', argument: n }] }, f };
  if (n.type !== 'Identifier') return null;
  const b = flow.lookup(flow.scopeOf(f, n), n.name);
  if (b?.kind === 'param') {
    if (b.path.length || b.other || b.writes.length || b.puts.length || !flow.onlyRead(b, f)) return null;
    for (let c = ctx; c; c = c.up) if (c.fn === b.fn) { const a = c.args[b.index]; return a ? settingsOf(a.node, a.f, flow, a.ctx, left - 1) : { none: true }; }
    return null;
  }
  const d = flow.def(n, f);
  return d?.node?.type === 'ObjectExpression' && d.f && flow.untouched(n, f) ? { node: d.node, f: d.f } : null;
}

// true, or false where what it lets through was not read or is not known to be harmless.
export function keepsOut(call, library, f, flow, ctx) {
  const known = KNOWN.find(([pkg]) => pkg.test(library));
  if (!known) return true;
  const [pkg, keys, own] = known;
  if (pkg.test('dompurify') && !(flow.hooked ??= [flow.files.some((x) => { const t = flow.text(x); return !!t && /purify/i.test(t) && /\.\s*(?:setConfig|addHook)\s*\(/.test(t); })])[0] === false) return false;
  if (call.arguments.some((a) => a.type === 'SpreadElement')) return false;
  if (/sanitize|xss/.test(pkg.source) && (flow.refilled ??= [flow.files.some((x) => { const t = flow.text(x); return !!t && LIBRARY.test(t) && REFILLED.test(t); })])[0]) return false;
  const given = settingsOf(call.arguments[1], f, flow, ctx);
  if (!given) return false;
  if (given.none) return true;
  const from = (n) => pkg.test(flow.def(bare(n), given.f)?.ext ?? '');
  const its = (n) => own(n, from);
  return given.node.properties.every((p) => (p.type === 'SpreadElement' ? pkg.test('sanitize-html') && defaults(bare(p.argument), from) : p.type === 'ObjectProperty' && !p.computed && Object.hasOwn(keys, p.key.name ?? p.key.value) && !!keys[p.key.name ?? p.key.value](bare(p.value), its)));
}
