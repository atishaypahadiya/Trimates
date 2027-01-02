#!/usr/bin/env node
// An app's own measures, learned from its running pages and told once for the
// whole app: which sizes it uses, which it uses most, and what strays from
// them, one finding a cause. Nothing on a page is clicked or typed.
//
// Usage: node inspector/app.js <url> [<url> ...] --out <dir> [--src <project folder> [--files <list>]]
// --files: a JSON list of the files of --src that may be read; without it, all but what git ignores.
// Writes app.json (report/1) and app.md.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { load, loaded, readOnly, wear, shed, ratio, blend, hex, within, refusedReport, NO_WORKER, HIDE_TEXT_CSS, TIMEOUTS, VERSION, PHONE_WIDTH } from './inspect.js';
import { measures } from './measures.js';
import { patience, turnedAwaySaid, TurnedAway, watch } from './patience.js';
import { shared } from './shared.js';
import { openSource } from './source.js';
import { fieldPlace, fieldText, edgeStep, heights, widths as widthEdits, labels as labelEdits, outlines, centred, headRow, level, accentColour, colours, joins } from './ready.js';
import { attach } from './locate.js';
import { EVERYWHERE, everywhere } from './everywhere.js';
import { decodePng } from './png.js';
import { toFinding, REPORT } from './finding.js';
import { positionOf } from './edits.js';
import { badInput, inputJSON, readArgs, inputFolder, outputPath, startedAsCommand, failureText, exitCode, EXIT } from './usage.js';

const PHONE = 390;
export const DESK = 1280;
const MOST = 10;
// An offer names all its places or none.
const MOST_NAMED = 200;
// Two sizes this near do not read as two steps: a reader sees a miss, not a choice.
const NEAR = 2;
// Up to here a size used seldom is taken for the one beside it.
const STEP = 4;
const IOS_ZOOMS_UNDER = 16;
// Of one finding, more than any one edit is read against.
const SPOTS = 60;

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : w.endsWith('x') ? 'es' : 's'}`;
const and = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs.join(''));
const quoted = (xs, n = 3) => and([...new Set(xs.filter(Boolean))].slice(0, n).map((x) => `"${x}"`));
const upper = (s) => s[0].toUpperCase() + s.slice(1);
const by = (xs, key) => { const m = new Map(); for (const x of xs) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
const uniq = (xs, key) => [...new Map(xs.map((x) => [key(x), x])).values()];
const most = (xs, key) => [...by(xs, key)].sort((a, b) => b[1].length - a[1].length)[0]?.[0];
const pagesOf = (xs) => [...new Set(xs.flatMap((x) => x.on ?? [x.page]))].sort();
// An id says nothing to a reader, so it is left out of a sentence. The report's fields keep it.
export const short = (text) => text.replace(/([/=])(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{16,}|\d{7,}|(?=\w*\d)(?=\w*[a-z])\w{18,})(?![\w-])/gi, '$1…');
// An app that draws its pages itself may keep their address after a #: /#/edit is a page, #top is a place on one.
export const pathOf = (url) => { const u = new URL(url), route = /^#!?\/./.test(u.hash) ? u.hash : ''; return u.pathname + u.search + route; };
const shortly = (paths) => and([...new Set(paths.map(short))]);
const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

// ------------------------------------------------------- what sets a value
const LONG = { 'border-top-color': ['border-color', 'border-top', 'border'], 'font-size': ['font'], 'padding-top': ['padding', 'padding-block', 'padding-block-start'], height: ['block-size'], 'min-height': ['min-block-size'], 'align-items': ['place-items'], 'background-color': ['background'] };
const INHERITED = new Set(['font-size', 'color']);
export const setters = (prop) => [prop, ...(LONG[prop] ?? [])];

function winner(rules, inline, props) {
  const all = [...rules.filter((m) => m.rule.origin === 'regular').map((m) => ({ selector: m.rule.selectorList.text, style: m.rule.style })), ...(inline ? [{ selector: null, style: inline }] : [])];
  let best = null;
  for (const { selector, style } of all) {
    for (const p of style.cssProperties) {
      if (!p.range || p.disabled || p.parsedOk === false || !props.includes(p.name)) continue;
      const important = !!p.important;
      if (!best || important >= best.important) best = { selector, value: p.value, important };
    }
  }
  return best;
}

// The declaration that gives an element a value: { selector, value, inherited }, or null for the browser's own.
async function whyOf(src, sel, prop, cache, whoUp) {
  const { root } = await src.cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await src.cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: sel }).catch(() => ({ nodeId: 0 }));
  if (!nodeId) return null;
  if (!cache.has(sel)) cache.set(sel, await src.cdp.send('CSS.getMatchedStylesForNode', { nodeId }).catch(() => null));
  const m = cache.get(sel);
  if (!m) return null;
  const own = winner(m.matchedCSSRules ?? [], m.inlineStyle, setters(prop));
  const passes = (w) => /^(inherit|unset|revert|revert-layer|currentcolor|1em|100%)$/i.test(w.value.trim());
  if (own && !(INHERITED.has(prop) && passes(own))) return { ...own, prop, el: await whoUp(0) };
  // The browser's own rule, as it has for a field's font or a link's colour, comes before what the parents have.
  if (!INHERITED.has(prop) || (!own && (m.matchedCSSRules ?? []).some((r) => r.rule.origin === 'user-agent' && r.rule.style.cssProperties.some((p) => setters(prop).includes(p.name))))) return null;
  for (const [i, up] of (m.inherited ?? []).entries()) {
    const w = winner(up.matchedCSSRules ?? [], up.inlineStyle, setters(prop));
    if (w && !passes(w)) { const el = await whoUp(i + 1); return { ...w, prop, inherited: true, by: own?.selector ?? null, classes: el?.classes ?? '', el }; }
  }
  return null;
}

// The class a selector ends in, as the page's class attribute has it.
const classIn = (selector) => {
  const m = /\.((?:\\.|[\w-]|[^\x00-\x7f])+)(?::[\w-]+(?:\([^)]*\))?)*$/.exec(selector ?? '');
  return m ? m[1].replace(/\\([0-9a-f]{1,6}) ?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\\(.)/g, '$1') : null;
};

// Where a class list is written, when that is certain: the one text in the project that can hold it, or the one
// element on that page that it can be. Without that no place is named.
function certain(code, held, el, page) {
  if (!held || held.sure) return held;
  const { tag } = code.markup.place(el, page), a = tag?.attrs.find((x) => x.name === 'class');
  return a ? { ...code.at(tag, a.at), places: 1 } : null;
}

// The cause of a value: the token, the rule or the class list to change, and where it is written.
export function causeOf(code, why, prop, classes = '', page = undefined, el = null) {
  prop = why?.prop ?? prop;
  if (!why) { const at = classes && code ? certain(code, code.classes(classes, null, page), el, page) : null; return { kind: 'none', name: `the browser's own ${prop}`, ...at }; }
  if (why.selector === null) return { kind: 'style', name: 'a style attribute' };
  const token = /^(background-)?color$/.test(prop) ? /var\(\s*(--[\w-]+)/.exec(why.value)?.[1] : null;
  if (token && !/^--tw-/.test(token)) {
    const at = code?.token(token);
    if (at || !code) return { kind: 'token', name: at?.name ?? token, ...at };
  }
  const at = code?.rule(why.selector, setters(prop));
  if (at) return { kind: 'rule', name: why.selector, ...at };
  const cls = classIn(why.selector);
  const held = cls && code ? certain(code, code.classes(why.inherited ? why.classes ?? '' : classes, cls, page), why.el ?? el, page) : null;
  return cls ? { kind: 'class', name: cls, ...held } : { kind: 'rule', name: why.selector };
}
const placeText = (c) => (c?.file ? `${c.file}:${c.line}` : '');
// Where to change it, for a reader. What sets it, and how often it is written out, is the report's to keep.
const placeSaid = (c) => (!c?.file ? '' : `${c.kind === 'none' ? 'Written' : 'Set'} in ${placeText(c)}${c.others ? (c.share * 2 > c.total ? ', most of them' : ', the largest part') : ''}.`);

// ------------------------------------------------------------- one page
const CHROMA = 40;
const FAINT_EDGE = 1.5;
const chroma = (c) => Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3));
const hue = ([r, g, b]) => { const x = Math.max(r, g, b), n = Math.min(r, g, b), d = x - n || 1; const h = x === r ? ((g - b) / d) % 6 : x === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };

// Contrast against the pixels under the text, so a picture or a tint under it counts as what it is.
async function shade(page, facts) {
  // Text with a transition on its colour would fade back in, and what reads the page next would find it missing.
  await wear(page, 'itten-no-fade', '*, *::before, *::after, *::marker, *::placeholder { transition: none !important; }');
  await wear(page, 'itten-hide-text', HIDE_TEXT_CSS);
  await page.waitForTimeout(100);
  const img = decodePng(await page.screenshot({ fullPage: true, animations: 'disabled' }));
  await shed(page, 'itten-hide-text');
  // The colour has to be back before transitions are allowed again, or that change starts one.
  await page.evaluate(() => { for (const e of document.querySelectorAll('*')) void getComputedStyle(e).color; });
  await shed(page, 'itten-no-fade');
  const at = (x, y) => { const X = Math.round(x), Y = Math.round(y); if (X < 0 || Y < 0 || X >= img.width || Y >= img.height) return null; const o = (Y * img.width + X) * img.channels; return [img.data[o], img.data[o + 1], img.data[o + 2]]; };
  for (const t of facts.texts) {
    if (!t.at) continue;
    const [x, y, w, h] = t.at, px = [];
    for (let i = 1; i < 12; i++) for (let j = 1; j < 4; j++) { const p = at(x + (w * i) / 12, y + (h * j) / 4); if (p) px.push(p); }
    if (px.length < 20) continue;
    const under = [0, 1, 2].map((c) => median(px.map((p) => p[c])));
    // Text over a picture has no one ground to judge it on.
    if (px.filter((p) => ratio(p, under) > 1.15).length > px.length / 5) continue;
    t.under = under;
    t.contrast = Math.round(ratio(blend(t.colour, t.colour[3], under), under) * 100) / 100;
  }
  for (const c of facts.controls) {
    if (!c.at || c.at[2] < c.w - 1 || c.at[3] < c.h - 1 || !c.boxed || c.disabled) continue;
    const y = c.y + c.h / 2, out = at(c.x - 4, y), inn = at(c.x + c.border[3] + 3, y);
    if (!out || !inn) continue;
    const edge = c.outline && c.border[3] ? ratio(blend(c.outline, c.outline[3], out), out) : 1;
    c.edge = Math.round(Math.max(edge, ratio(inn, out)) * 100) / 100;
    c.out = out;
  }
}

async function readPage(browser, url, width, { held, more, send, share }) {
  const phone = width < PHONE_WIDTH;
  const ctx = await browser.newContext({ ...NO_WORKER, viewport: { width, height: phone ? 844 : 900 }, colorScheme: 'light', acceptDownloads: false, ...(send ? { extraHTTPHeaders: send } : {}), ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  watch(ctx);
  try {
    // The browser fetches a style sheet again for the tools that read it, and sends only its cookies then.
    if (send) await ctx.addCookies(Object.entries(send).map(([name, value]) => ({ name, value, url, httpOnly: true, sameSite: 'Strict' })));
    if (held) await readOnly(ctx, held);
    share.take(ctx);
    await share.give(ctx);
    const page = await ctx.newPage();
    let answer = null;
    page.on('response', (r) => { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) answer = r; });
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    await within(TIMEOUTS.load * 1000, `loading ${url}`, () => load(page, url));
    return await readOpen(page, url, width, answer, { share, more });
  } finally { await ctx.close().catch(() => {}); }
}
// The page as it stands open at that width; fresh: it was only just opened, and nothing waited for it yet. answer: what the app sent for it.
export async function readOpen(page, url, width, answer, { share, more = null, fresh = false }) {
  if (fresh) await within(TIMEOUTS.load * 1000, `loading ${url}`, () => loaded(page));
  const got = { asked: url, width, status: answer?.status() ?? null, type: answer?.headers()['content-type'] ?? '', path: pathOf(page.url()) };
  if (/[/+]json\b/.test(got.type)) return { ...got, raw: true };
  const facts = await within(TIMEOUTS.check * 1000, `measuring ${url}`, () => page.evaluate(measures));
  const src = await attach(page, share), cache = new Map();
  const above = (sel) => (n) => page.evaluate(([s, k]) => {
    let e = document.querySelector(s);
    while (e && k-- > 0) e = e.parentElement;
    if (!e) return null;
    const own = (x) => ({ tag: x.localName, classes: (x.getAttribute('class') || '').replace(/\s+/g, ' ').trim() }), up = [];
    for (let a = e.parentElement; a && a !== document.body && up.length < 5; a = a.parentElement) up.push(own(a));
    return { ...own(e), attrs: Object.fromEntries(['id', 'name', 'type'].map((x) => [x, e.getAttribute(x) ?? ''])), up };
  }, [sel, n]);
  const why = (sel, prop) => whyOf(src, sel, prop, cache, above(sel));
  await within(TIMEOUTS.check * 1000, `reading the rules of ${url}`, async () => {
    for (const c of facts.controls) {
      if (c.kind === 'checkbox') { if (!c.own && !c.accent) c.why = { color: await why(c.sel, 'color') }; continue; }
      c.why = {};
      if (c.kind !== 'button') c.why.font = await why(c.sel, 'font-size');
      if (!c.boxed) continue;
      for (const prop of ['height', ...(c.fixed.min ? ['min-height'] : []), 'padding-top']) {
        const w = await why(c.sel, prop);
        if (w && !/^(auto|fit-content|initial|inherit|unset)$/.test(w.value)) { c.why.height = w; break; }
      }
      if (c.cap) c.cap.why = await why(c.cap.sel, 'max-width');
    }
    for (const o of facts.offsets) if (o.by > NEAR) o.why = await why(o.sel, 'align-items');
    for (const l of facts.labels) l.why = await why(l.words, 'font-size');
  });
  await within(TIMEOUTS.check * 1000, `reading the colours of ${url}`, () => shade(page, facts));
  for (const c of facts.controls) if (c.why && c.kind !== 'button' && c.outline && c.edge < FAINT_EDGE) c.why.outline = await why(c.sel, 'border-top-color');
  for (const t of facts.texts) if (t.contrast && t.contrast < (t.large ? 3 : 4.5)) {
    t.why = await why(t.sel, 'color');
    // One after the other: each look-up asks for the document anew, which ends the node ids of the one before.
    for (const [i, g] of (t.grounds ?? []).entries()) t.grounds[i] = { ...g, why: await why(g.sel, 'background-color') };
  }
  return { ...got, facts, ...(more ? { more: await within(TIMEOUTS.check * 1000, `measuring ${url} further`, () => more(page, facts)) } : {}) };
}

// ------------------------------------------------------------ the whole app
// The sizes used, most used first, and which of them are a system: used often, and far enough from a size used more.
export function sizes(list) {
  const got = [...by(list, (x) => x.size)].map(([value, xs]) => ({ value, count: xs.length, items: xs })).sort((a, b) => b.count - a.count || b.value - a.value);
  const house = [];
  for (const g of got) {
    const beside = house.filter((h) => Math.abs(h.value - g.value) <= STEP).sort((a, b) => Math.abs(a.value - g.value) - Math.abs(b.value - g.value))[0];
    const seldom = g.count < 3 || g.count * 10 < (beside?.count ?? 0);
    if (beside && (Math.abs(beside.value - g.value) <= NEAR || seldom)) { g.stray = beside.value; continue; }
    g.house = !seldom || !house.length;
    house.push(g);
  }
  return got;
}
const listed = (got) => and([...got].sort((a, b) => a.value - b.value).map((g) => `${g.value} (${g.count})`));

export function judge(pages, code = null) {
  // By what a person using the app feels first: what stops them, what they cannot read, what looks missed.
  const found = [];
  const say = (check, rank, f) => found.push({ check, rank, severity: 'warning', ...f, message: [f.head, f.message.trim(), placeSaid(f.cause)].filter(Boolean).join(' ') });
  const all = (key, width = null) => pages.filter((p) => p.facts && (!width || p.width === width)).flatMap((p) => p.facts[key].map((x) => ({ ...x, page: p.path, width: p.width, facts: p.facts })));
  const where = (xs) => { const n = pagesOf(xs).length; return n === 1 ? `on ${short(pagesOf(xs)[0])}` : `on ${n} pages`; };
  if (code) for (const p of pages) if (p.facts) code.see(p.path, p.facts.lists, p.facts.ids);
  const tools = { code, classIn, setters, causeOf };
  const ids = new Set(pages.flatMap((p) => p.facts?.ids ?? []));
  // The same button in every row of a list, or in the header of every page, is one button.
  const one = (c) => [c.kind, c.region, c.classes, c.text.replace(/\d+/g, '#') || c.name].join('|');
  // What is in the header, the footer or the menu is there once for the app; in the page itself, once a page.
  const place = (x) => (/^(header|footer|nav|aside)$/.test(x.region) ? x.region : x.page);
  // Each once, by its key, with every page it is on.
  const once = (xs, key) => [...by(xs, (x) => `${place(x)}|${key(x)}`).values()].map((same) => ({ ...same[0], on: pagesOf(same) }));
  // The cause that covers most of them. One class is one cause, however many places write it out.
  const mainCause = (xs, prop, why) => {
    const groups = [...by(xs.map((x) => causeOf(code, why(x), prop, x.classes, x.page, x)), (c) => `${c.kind}|${c.name}`).values()].sort((a, b) => b.length - a.length);
    const main = groups[0] ?? [], sites = [...by(main.filter((c) => c.kind === 'class' && c.file).map(({ file, line }) => ({ file, line })), placeText)].sort((a, b) => b[1].length - a[1].length);
    return { cause: main[0] && { ...main[0], ...(groups.length > 1 ? { share: main.length, total: xs.length, others: groups.length - 1 } : {}), ...(sites.length ? { ...sites[0][1][0], places: sites.length } : {}) } };
  };
  // A few of the words on it, so a head stays one short sentence. Without words, what it is.
  const called = (text, or, n = 2) => { const w = (text || '').replace(/["…]/g, '').trim().split(/\s+/).filter(Boolean); return w.length ? `"${w.slice(0, n).join(' ').slice(0, 28)}${w.length > n || w.join(' ').length > 28 ? '…' : ''}"` : or; };
  // Where the element itself is written, when that is sure.
  const placeOf = (from, x) => { const { tag } = from.markup.place(x, x.page); return tag ? [{ file: tag.file, line: positionOf(tag.text, tag.at).line }] : []; };
  // The elements an open point is about, for whoever writes its edit: what each is, what it measures and the one line that
  // surely writes it. The words are the page's, so they are apart from everything else.
  const spot = (x, beside = null) => {
    const at = code ? certain(code, code.classes(x.classes ?? '', null, x.page), x, x.page) : null, size = x.font ?? x.size;
    return { words: x.text || x.name || '', kind: x.kind ?? x.tag ?? 'element', page: x.page, ...(x.h ? { h: x.h } : {}), ...(size ? { size } : {}), ...(at ? { file: at.file, line: at.line } : {}), ...(beside ? { beside: { words: beside.text || beside.name || '', kind: beside.kind, h: beside.h } } : {}) };
  };
  const elements = (xs) => uniq(xs, (x) => x.page + x.sel).slice(0, 8).map((x) => ({ sel: x.sel, label: `${x.tag ?? 'element'}${x.classes ? '.' + x.classes.split(' ')[0] : ''}`, ...(x.text ? { text: x.text } : {}) }));

  // --- a link of the app that answers data
  const links = all('links');
  for (const p of uniq(pages.filter((x) => x.raw), (x) => x.path)) {
    const from = links.filter((l) => l.to === p.path && !l.download && !/\.json($|\?)/.test(l.to));
    if (!from.length) continue;
    say('raw-answer', 100, { head: `The link ${called(from[0].text, 'in your menu')} opens raw data, not a page.`, severity: 'error', count: 1, pages: pagesOf(from), key: p.path, elements: [], at: p.path,
      message: `The address ${short(p.path)} answers with raw JSON${p.status >= 400 ? ` and status ${p.status}` : ''}. A person who follows it, or reloads that page, sees code on a white page.`,
      change: `Let ${short(p.path)} answer with the page.`, fix: code && { none: 'which page belongs there is the server\'s to say', open: 'choice' } });
  }

  // --- fields the phone zooms into
  const fields = once(all('controls', PHONE).filter((c) => /field|select|text area/.test(c.kind) && !c.disabled), (c) => one(c) + c.name);
  const small = fields.filter((c) => c.font < IOS_ZOOMS_UNDER && !c.facts.zoomHeld);
  if (small.length) {
    const m = mainCause(small, 'font-size', (c) => c.why?.font), got = [...by(small, (c) => c.font)].sort((a, b) => b[1].length - a[1].length);
    say('field-text-phone', 90, { head: `Tapping ${small.length === fields.length ? 'any field' : `a field like ${called(small[0].name, 'the first')}`} on an iPhone zooms the page in.`, count: small.length, pages: pagesOf(small), elements: elements(small), cause: m.cause, shown: { kind: 'page', what: 'font-size', value: got[0][0], scale: [IOS_ZOOMS_UNDER] },
      message: `${small.length === fields.length ? `All ${plural(fields.length, 'field')}` : `${small.length} of ${plural(fields.length, 'field')}`} on the phone ${small.length === 1 ? 'has' : 'have'} text of ${and(got.map(([v]) => `${v}`))} px, ${where(small)}. An iPhone does it for every field under 16 px.`,
      change: 'Set the text of fields to 16 px on touch screens.', spots: small.map((c) => spot(c)), seen: code && small.flatMap((c) => placeOf(code, c)), fix: code && fieldText(code, small, IOS_ZOOMS_UNDER, classIn) });
  }

  // --- labels joined to nothing
  const loose = once(all('labels').filter((l) => !l.joined && l.field !== null), (l) => l.text);
  if (loose.length) {
    say('label-loose', 80, { head: loose.length === 1 ? `Tapping the label ${called(loose[0].text, '', 3)} does nothing.` : `Tapping labels like ${called(loose[0].text, '', 3)} does nothing.`, count: loose.length, places: loose.map((l) => l.text), pages: pagesOf(loose), elements: elements(loose),
      message: `${plural(loose.length, 'label')} ${loose.length === 1 ? 'is' : 'are'} joined to no field, ${where(loose)}: ${quoted(loose.map((l) => l.text))}. A screen reader has no name for ${loose.length === 1 ? 'the field' : 'those fields'} either.`,
      change: 'Give each field an id and its label a for with the same id.', spots: loose.map((l) => spot(l)), ids, fix: code && joins(tools, loose, ids) });
  }

  // --- a control inside a control
  const nested = once(all('nested'), (n) => n.outer + n.text);
  if (nested.length) {
    const kinds = by(nested, (n) => `a ${n.inner === 'a' ? 'link' : n.inner} inside a ${n.outer === 'a' ? 'link' : n.outer}`), [kind] = [...kinds].sort((a, b) => b[1].length - a[1].length)[0];
    say('nested-control', 60, { head: `${called(nested[0].text, 'One control')} is one control inside another.`, count: nested.length, pages: pagesOf(nested), elements: elements(nested),
      message: `${upper(kind)}, ${plural(nested.length, 'time')} ${where(nested)}: ${quoted(nested.map((n) => n.text))}. The Tab key stops twice for one action, and a screen reader reads two controls.`,
      change: 'Keep the outer one and give it the look of the inner one.', fix: code && { none: 'which of the two stays is a choice', open: 'choice' } });
  }

  // --- faint text: every gray in one line, the most used first; words on a colour, or in one, in another
  const texts = once(all('texts').filter((t) => t.contrast), (t) => t.classes + t.text + t.colour);
  const passing = [...by(texts.filter((t) => t.contrast >= 4.5), (t) => t.colour.join()).values()].filter((xs) => xs.length > 1);
  const named = (c) => `${hex(c)}${c[3] < 1 ? ` at ${Math.round(c[3] * 100)}%` : ''}`;
  const faint = texts.filter((t) => t.why !== undefined && t.contrast < (t.large ? 3 : 4.45));
  const everyText = all('texts').filter((t) => t.contrast), settled = new Map();
  const tinted = (t) => chroma(t.colour) > CHROMA || chroma(t.under) > CHROMA;
  for (const [check, lot] of [['faint-text', faint.filter((t) => !tinted(t))], ['faint-colour', faint.filter(tinted)]]) {
    if (!lot.length) continue;
    const told = [...by(lot, (t) => t.colour.join() + (check === 'faint-colour' ? t.under.join() : '')).values()].map((xs) => ({ xs, worst: Math.min(...xs.map((t) => t.contrast)), ground: most(xs, (t) => t.under.join()).split(',').map(Number), main: mainCause(xs, 'color', (t) => t.why), widget: xs.every((t) => t.widget) })).sort((a, b) => a.widget - b.widget || b.xs.length - a.xs.length || a.worst - b.worst);
    const [first, ...rest] = told, { xs, worst, ground, main } = first, colour = xs[0].colour;
    const sizesOf = [...new Set(xs.map((t) => t.size))].sort((a, b) => a - b);
    const next = passing.map((ys) => ({ c: ys[0].colour, n: ys.length, r: ratio(blend(ys[0].colour, ys[0].colour[3], ground), ground) })).filter((y) => y.r >= 4.5 && chroma(y.c) <= CHROMA + 20).sort((a, b) => a.r - b.r)[0];
    const pair = (t) => (check === 'faint-colour' ? `${named(t.xs[0].colour)} on ${hex(t.ground)}` : named(t.xs[0].colour));
    const others = rest.slice(0, 4).map((t) => `${pair(t)} (${t.xs.length}, ${where(t.xs)}, ${t.worst}:1)`);
    const fix = code && colours(tools, lot, { faint, fine: texts.filter((t) => !faint.includes(t)), every: everyText }, settled), turned = fix?.turned?.find((x) => x.texts.includes(xs[0]));
    say(check, first.widget ? 40 : check === 'faint-text' ? 85 : 84, { head: check === 'faint-text' ? `The gray of ${called(xs[0].text, '', 3)} is too faint to read.` : `The words ${called(xs[0].text, '', 3)} are too faint on their colour.`, count: lot.length, places: lot.map((t) => t.text), on: lot, pages: pagesOf(lot), elements: elements(told.flatMap((t) => t.xs.slice(0, 3))), cause: turned?.cause ?? main.cause, shown: { kind: 'page', what: 'contrast', value: worst, scale: [4.5] },
      message: `${check === 'faint-text' ? `The gray ${named(colour)}` : `${pair(first)}`} is in ${plural(xs.length, 'text')} ${where(xs)}, ${sizesOf[0]}${sizesOf.length > 1 ? ` to ${sizesOf.at(-1)}` : ''} px: ${worst}:1${check === 'faint-text' ? ` on ${hex(ground)}` : ''}, where text needs 4.5:1.${others.length ? ` Also too faint: ${and(others)}${rest.length > 4 ? `, and ${rest.length - 4} more` : ''}.` : ''}`,
      change: turned ? 'Change the ground until the words on it have 4.5:1.' : next ? `Your ${named(next.c)}, used in ${plural(next.n, 'text')}, has ${Math.round(next.r * 10) / 10}:1 on the same ground.` : 'Darken the text or its ground until it has 4.5:1.', fix });
  }

  // --- button heights
  const plain = all('controls', DESK).filter((c) => c.kind === 'button' && c.boxed && !c.listed && !c.card && !c.icon && !c.cell && c.lines === 1 && c.h <= 64);
  const buttons = uniq(plain, one);
  const edges = (c) => c.border[0] + c.border[2], bare = (c) => Math.round((c.h - edges(c)) * 10) / 10;
  // The same button with and without a line round it: the line's width is the whole difference.
  const pairs = [...by(buttons, bare)].map(([b, xs]) => ({ bare: b, hs: [...by(xs, (c) => c.h)].sort((x, y) => y[1].length - x[1].length) })).filter((p) => p.hs.length > 1);
  const same = (h) => { const p = pairs.find((x) => x.hs.some(([v]) => v === h)); return p ? p.hs[0][0] : h; };
  const bordered = (a, b) => a !== b && same(a) === same(b);
  if (pairs.length) {
    const ordered = pairs.sort((a, b) => a.bare - b.bare), high = ordered.flatMap((p) => p.hs.filter(([h]) => h > p.bare).flatMap(([, xs]) => xs)), low = ordered.flatMap((p) => p.hs.filter(([h]) => h === p.bare).flatMap(([, xs]) => xs));
    // The edit goes to those without an outline, so each of them is named, and named first.
    const m = mainCause(low.length ? low : high, 'height', (c) => c.why?.height);
    const gaps = [...new Set(ordered.flatMap((p) => p.hs.filter(([h]) => h > p.bare).map(([h]) => Math.round((h - p.bare) * 10) / 10)))];
    say('button-border', 62, { head: `Your outlined buttons stand ${gaps.length === 1 ? `${gaps[0]} px` : 'a little'} taller than the rest.`, count: high.length, pages: pagesOf(plain.filter((c) => high.some((h) => one(h) === one(c)))), elements: elements(high), cause: m.cause, shown: { kind: 'page', what: 'height', value: ordered[0].hs.at(-1)[0], scale: [ordered[0].hs[0][0]] },
      message: `Buttons with an outline are higher than the same buttons without one: ${and(ordered.map((p) => p.hs.map(([h]) => h).sort((x, y) => x - y).join(' and ')))} px. Their padding is the same and the outline comes on top, so ${plural(ordered.length, 'size')} ${ordered.length === 1 ? 'shows' : 'show'} as ${ordered.reduce((n, p) => n + p.hs.length, 0)}. For example ${quoted(low.map((c) => c.text), 1)} beside ${quoted(high.map((c) => c.text), 1)}.`,
      change: 'Give the buttons without an outline a transparent one of the same width.', spots: [...uniq(plain.filter((c) => low.some((l) => one(l) === one(c))), (c) => `${place(c)}|${c.sel}`), ...high].map((c) => spot(c)), fix: code && (gaps.length === 1 ? outlines(tools, low, high, gaps[0] / 2) : { none: 'their outlines are not of one width', open: 'work' }) });
  }
  const rowsOf = (width) => pages.filter((p) => p.facts && (!width || p.width === width)).flatMap((p) => p.facts.rows.map((r) => ({ page: p.path, a: p.facts.controls[r.a], b: p.facts.controls[r.b] })));
  const measured = sizes(buttons.map((c) => ({ size: same(c.h), c })));
  // A size that is an option of the component the main size comes from was chosen: a system, and no stray.
  const chosen = (c, mains, why) => !!code && mains.some((m) => code.option(...[c, m].map((x) => ({ classes: x.classes, token: classIn(why(x)?.selector), page: x.page }))));
  const height = (c) => c.why?.height;
  const reasoned = (c, prop, why) => !!causeOf(code, why, prop, c.classes, c.page, c).reason;
  // As high as most of the bar or menu it stands in: it was made to fit there. One page is enough, since a menu that
  // unfolds its smaller rows on another page has not changed what the button was made for.
  const homes = new Set(plain.filter((c) => c.group?.same >= 2 && c.group.same * 2 >= c.group.of).map(one));
  const atHome = (c) => homes.has(one(c));
  const strayed = measured.filter((g) => g.stray).map((g) => ({ ...g, items: g.items.map((i) => i.c).filter((c) => !atHome(c) && !reasoned(c, 'height', height(c)) && !chosen(c, measured.find((m) => m.value === g.stray).items.map((i) => i.c), height)) })).filter((g) => g.items.length);
  const options = new Set(measured.filter((g) => g.stray && g.items.every(({ c }) => chosen(c, measured.find((m) => m.value === g.stray).items.map((i) => i.c), height))).flatMap((g) => g.items.map((i) => i.c.h)));
  const strayHeights = new Set([...strayed.map((g) => g.value), ...[...options].map(same)]);
  if (strayed.length) {
    const own = (g) => [...by(g.items, (c) => c.h)].sort((a, b) => a[0] - b[0]), lone = strayed.reduce((n, g) => n + own(g).length, 0);
    const xs = strayed.flatMap((g) => g.items), m = mainCause(xs, 'height', (c) => c.why?.height), raw = sizes(buttons.map((c) => ({ size: c.h }))), top = measured[0];
    say('button-height', 61, { head: `Your buttons come in ${plural(raw.length, 'height')}, mostly ${top.value} px.`, count: xs.length, pages: pagesOf(plain.filter((c) => xs.some((x) => one(x) === one(c)))), elements: elements(xs), cause: m.cause, shown: { kind: 'page', what: 'height', value: strayed[0].value, scale: measured.filter((g) => !g.stray).map((g) => g.value).sort((a, b) => a - b) },
      message: `Your buttons are ${listed(raw)} px high; ${top.value} is the one you use most. ${upper(plural(lone, 'stray'))}: ${and(strayed.map((g) => `${and(own(g).map(([h, cs]) => `${h} ${quoted(cs.map((c) => c.text || c.name), 2)}`))}, next to your ${g.stray}`))}.`,
      change: `Bring ${lone === 1 ? 'it' : 'them'} to ${and([...new Set(strayed.map((g) => g.stray))].map(String))} px.`, spots: xs.map((c) => spot(c)), fix: code && heights(tools, strayed.flatMap((g) => g.items.map((el) => ({ el, to: Math.round((el.h + g.stray - g.value) * 10) / 10 }))), all('controls', DESK), { rows: rowsOf(DESK) }) });
  }

  // --- the same words, another size on another page
  const twins = [];
  for (const [text, xs] of by(plain.filter((c) => c.text.length > 1), (c) => `${c.region}|${c.text}`)) {
    const per = [...by(xs, (c) => c.page)].map(([page, cs]) => ({ page, hs: [...new Set(cs.map((c) => same(c.h)))], c: cs[0] })).filter((p) => p.hs.length === 1);
    const hs = by(per, (p) => p.hs[0]);
    if (hs.size > 1 && ![...hs.keys()].some((h) => strayHeights.has(h))) twins.push({ text: text.split('|').slice(1).join('|'), hs: [...hs].sort((a, b) => b[1].length - a[1].length) });
  }
  if (twins.length) {
    const xs = twins.flatMap((t) => t.hs.slice(1).flatMap(([, ps]) => ps.map((p) => p.c)));
    say('button-twins', 50, { head: `${called(twins[0].text)} is not the same size on every page.`, count: twins.length, pages: pagesOf(twins.flatMap((t) => t.hs.flatMap(([, ps]) => ps))), elements: elements(xs), cause: mainCause(xs, 'height', (c) => c.why?.height).cause, shown: { kind: 'page', what: 'height', value: twins[0].hs[1][0], scale: [twins[0].hs[0][0]] },
      message: `The same button has another size on another page: ${and(twins.slice(0, 3).map((t) => `"${t.text}" is ${and(t.hs.map(([h, ps]) => `${h} px on ${short(ps[0].page)}`))}`))}.`,
      change: 'Use one size for one action.', fix: code && { none: 'which of its sizes is the right one is a choice', open: 'choice' } });
  }

  // --- two controls in one row that miss each other by a hair
  const beside = pages.filter((p) => p.facts).flatMap((p) => p.facts.rows.map((r) => ({ ...r, page: p.path, width: p.width, a: { ...p.facts.controls[r.a], page: p.path }, b: { ...p.facts.controls[r.b], page: p.path } })))
    .filter((r) => { const d = Math.abs(r.a.h - r.b.h); return d >= 0.75 && d <= STEP; })
    .filter((r) => r.a.kind !== 'button' || r.b.kind !== 'button' || !(bordered(r.a.h, r.b.h) || strayHeights.has(same(r.a.h)) || strayHeights.has(same(r.b.h))));
  const used = by(uniq(all('controls').filter((c) => c.boxed && c.kind !== 'checkbox'), one), (c) => `${c.kind}|${c.h}`);
  const uses = (c) => used.get(`${c.kind}|${c.h}`)?.length ?? 0;
  const pairOf = (r) => [r.a.kind, r.a.classes, r.a.text || r.a.name, r.b.kind, r.b.classes, r.b.text || r.b.name].join('|');
  const misses = once(beside.map((r) => ({ ...r, region: r.a.region })), pairOf).map((r) => { const [off, kept] = uses(r.a) < uses(r.b) ? [r.a, r.b] : [r.b, r.a]; return { ...r, off, kept, cause: causeOf(code, off.why?.height, 'height', off.classes, r.page, off) }; })
    .filter((r) => !r.cause.reason);
  if (misses.length) {
    const kinds = [...by(misses, (r) => `${r.off.kind}|${r.off.h}|${r.kept.kind}|${r.kept.h}`).values()].map((xs) => ({ xs })).sort((a, b) => pagesOf(b.xs).length - pagesOf(a.xs).length || b.xs.length - a.xs.length);
    const [{ xs }] = kinds, main = mainCause(xs.map((r) => ({ ...r.off, page: r.page })), 'height', (c) => c.why?.height);
    say('row-height', 68, { head: `${called(xs[0].off.text || xs[0].off.name, `One ${xs[0].off.kind}`)} is ${Math.round(Math.abs(xs[0].off.h - xs[0].kept.h) * 10) / 10} px ${xs[0].off.h < xs[0].kept.h ? 'shorter' : 'taller'} than ${called(xs[0].kept.text || xs[0].kept.name, `the ${xs[0].kept.kind}`)} beside it.`, count: misses.length, places: misses.map((r) => r.off.text || r.off.name), pages: pagesOf(misses), elements: elements(misses.flatMap((r) => [{ ...r.off, text: r.off.text || r.off.name }, { ...r.kept, text: r.kept.text || r.kept.name }])), cause: main.cause, shown: { kind: 'page', what: 'height', value: xs[0].off.h, scale: [xs[0].kept.h] },
      message: `${upper(and(kinds.slice(0, 4).map((k) => `a ${k.xs[0].off.kind} of ${k.xs[0].off.h} px beside a ${k.xs[0].kept.kind} of ${k.xs[0].kept.h}, ${where(k.xs)}${k.xs.length > 1 ? ` in ${k.xs.length} rows` : ''}`)))}${kinds.length > 4 ? `, and ${kinds.length - 4} more pairs` : ''}. Side by side, their edges miss each other.`,
      change: 'Give both of a pair one height.', spots: misses.map((r) => spot({ ...r.off, page: r.page }, r.kept)), fix: code && heights(tools, misses.map((r) => ({ el: { ...r.off, page: r.page }, to: r.kept.h })), all('controls'), { rows: rowsOf(), apart: true }) });
  }

  // --- two fields in one row, one lower than the other
  const steps = uniq(pages.filter((p) => p.facts).flatMap((p) => p.facts.offsets.map((o) => ({ ...o, facts: p.facts, page: p.path, width: p.width, names: [o.a, o.b].map((i) => p.facts.controls[i].name) }))).filter((o) => o.by > NEAR), (o) => o.page + o.names.join('|'));
  if (steps.length) {
    const m = mainCause(steps, 'align-items', (o) => o.why);
    say('row-offset', 70, { head: `${called(steps[0].names[0], 'One field')} and ${called(steps[0].names[1], 'the next')} share a row but not a line.`, count: steps.length, pages: pagesOf(steps), elements: elements(steps), cause: m.cause,
      message: `Two fields side by side stand ${and([...new Set(steps.map((o) => o.by))].slice(0, 3).map(String))} px apart in height, in ${plural(steps.length, 'row')} ${where(steps)}: ${quoted(steps[0].names, 2)}. What stands above or under one of them pushes it off the line.`,
      change: /end|center/.test(steps[0].align) ? 'Line the row up at the top, and let the hint hang under its field.' : 'Give both the same number of lines above the field.', spots: steps.map((o) => { const [a, b] = [o.a, o.b].map((i) => o.facts.controls[i]); return { ...spot({ ...a, page: o.page }, b), by: o.by }; }), fix: code && level(tools, steps, all('offsets')) });
  }

  // --- wide buttons: words at the edge here, in the middle there
  const wide = uniq(all('controls').filter((c) => c.kind === 'button' && c.boxed && !c.cell && c.room && !c.listed && !c.card && !c.icon && !c.opens && !c.spread && c.room.left + c.room.right > 24), (c) => c.page + one(c));
  const middle = wide.filter((c) => Math.abs(c.room.left - c.room.right) <= 4), edge = wide.filter((c) => c.room.left <= 4 && c.room.right > 24);
  if (middle.length && edge.length) {
    const m = mainCause(edge, 'justify-content', () => null);
    say('button-words', 66, { head: edge.length === 1 ? `The wide button ${called(edge[0].text)} does not centre its words.` : `Some wide buttons, like ${called(edge[0].text)}, do not centre their words.`, count: edge.length, pages: pagesOf(edge), elements: elements(edge), cause: m.cause?.file ? m.cause : undefined,
      message: `${plural(edge.length, 'wide button')} ${edge.length === 1 ? 'has its' : 'have their'} words at the left edge, ${where(edge)}: ${quoted(edge.map((c) => c.text))}. ${plural(middle.length, 'other')} ${middle.length === 1 ? 'centres its' : 'centre theirs'}, as ${quoted(middle.map((c) => c.text), 1)} on ${short(middle[0].page)}.`,
      change: 'Centre the words where the button itself is made, so every page has it.', spots: edge.map((c) => spot(c)), fix: code && centred(tools, edge, middle, all('controls')) });
  }

  // --- checkboxes in the browser's blue
  const checks = uniq(all('controls').filter((c) => c.kind === 'checkbox' && !c.own), (c) => c.page + c.sel);
  const blue = checks.filter((c) => !c.accent);
  const accents = [...checks.filter((c) => c.accent).map((c) => c.accent), ...buttons.filter((c) => !c.disabled && c.fill[3] > 0.9 && chroma(c.fill) > CHROMA).map((c) => c.fill)];
  const accent = accents.length ? most(accents, (c) => c.join()).split(',').map(Number) : null;
  const BROWSER_BLUE = 212;
  if (blue.length && accent && Math.abs(hue(accent) - BROWSER_BLUE) > 15) {
    const dead = blue.map((c) => c.why?.color).find((w) => w?.selector && !w.inherited && classIn(w.selector));
    const cause = causeOf(code, dead, dead ? 'accent-color' : 'accent colour', blue[0].classes, blue[0].page, blue[0]), fix = code && accentColour(tools, accent, hex(accent), checks.some((c) => c.held));
    say('checkbox-blue', 58, { head: 'Your checkboxes turn browser blue, not your own colour.', count: blue.length, pages: pagesOf(blue), elements: elements(blue), cause: cause.file ? cause : undefined,
      message: `${blue.length === checks.length ? (checks.length === 1 ? 'The one checkbox' : `All ${checks.length} checkboxes`) : `${blue.length} of ${checks.length} checkboxes`} turn${blue.length === 1 ? 's' : ''} the browser's blue when checked, ${where(blue)}, while the app's colour is ${hex(accent)}.`,
      change: `Set accent-color to ${hex(accent)} once, ${fix?.narrow ? 'for checkboxes and radio buttons' : 'on the page\'s root'}.`, fix });
  }

  // --- the head of a card: its button beside the title, or fallen under it
  for (const [cls, xs] of by(uniq(all('heads', DESK), (h) => h.page + h.title), (h) => h.classes)) {
    const under = xs.filter((h) => h.under), level = xs.filter((h) => !h.under);
    if (!under.length || !level.length) continue;
    const wraps = code && cls.split(' ').map((c) => code.rule(`.${c}`, ['flex-wrap', 'flex-flow'])).find((r) => r && /\bwrap\b/.test(r.decl.value));
    const held = code?.classes(cls), at = wraps ?? (held && certain(code, held, { ...under[0], text: '' }, under[0].page));
    say('head-wrap', 64, { head: `${called(under[0].text, 'One button')} drops under its title; elsewhere it stands beside.`, count: under.length, pages: pagesOf(under), elements: elements(under), cause: at ? { kind: 'class', name: cls, ...at } : undefined, key: cls,
      message: `The same card head puts its button at the right ${plural(level.length, 'time')} and lets it fall under the text ${plural(under.length, 'time')}: ${quoted(under.map((h) => h.text), 2)} under ${quoted(under.map((h) => h.title), 2)}, ${where(under)}. A longer text pushes the button down.`,
      change: 'Let the text wrap in the room that is left, and keep the button from wrapping.', spots: under.map((h) => spot({ ...h, kind: 'button' })), fix: code && headRow(tools, cls, xs) });
  }

  // --- the field that narrows a list, wider on some pages
  const caps = uniq(all('controls', DESK).filter((c) => c.cap), (c) => c.page);
  const widths = [...by(caps, (c) => c.cap.w)].sort((a, b) => b[1].length - a[1].length);
  if (caps.length >= 3 && widths.length > 1 && widths[0][1].length > widths[1][1].length) {
    const off = widths.slice(1).flatMap(([, xs]) => xs), cause = causeOf(code, off[0].cap.why, 'max-width', off[0].cap.classes, off[0].page, off[0].cap);
    say('filter-width', 48, { head: `Your search field is ${off[0].cap.w > widths[0][0] ? 'wider' : 'narrower'} on ${short(off[0].page)} than elsewhere.`, count: off.length, pages: pagesOf(off), elements: elements(off), cause, shown: { kind: 'page', what: 'width', value: off[0].cap.w, scale: [widths[0][0]] },
      message: `The search field over a list is ${widths[0][0]} px wide on ${plural(widths[0][1].length, 'page')} and ${and(widths.slice(1).map(([w, xs]) => `${w} px on ${shortly(pagesOf(xs))}`))}.`,
      change: `Make it ${widths[0][0]} px there too.`, spots: off.map((c) => spot(c)), fix: code && widthEdits(tools, off, widths[0][1]) });
  }

  // --- one label in another style
  const labels = uniq(all('labels', DESK).filter((l) => /field|select|text area/.test(l.kind ?? '')), (l) => l.page + l.text);
  const styles = [...by(labels, (l) => `${l.size}|${l.family}|${l.caps}`).values()].sort((a, b) => b.length - a.length);
  if (styles.length > 1 && styles[0].length >= 4) {
    const own = styles[0][0], off = styles.slice(1).flat().filter((l) => !causeOf(code, l.why, 'font-size', l.classes, l.page, l.worded).reason && !chosen(l, styles[0], (x) => x.why));
    if (off.length && off.length * 4 <= styles[0].length) {
      const m = mainCause(off.map((l) => ({ ...l, ...l.worded })), 'font-size', (l) => l.why), told = (l) => `${l.size} px ${l.family}${l.caps ? ' in capitals' : ''}`;
      say('label-style', 46, { head: `The label ${called(off[0].text)} does not look like your others.`, count: off.length, pages: pagesOf(off), elements: elements(off), cause: m.cause, shown: { kind: 'page', what: 'font-size', value: off[0].size, scale: [own.size] },
        message: `${plural(off.length, 'field label')} ${off.length === 1 ? 'is' : 'are'} out of your style, ${where(off)}: ${quoted(off.map((l) => l.text))} in ${told(off[0])}, while ${styles[0].length} others are ${told(own)}.`,
        change: 'Use the label the other fields use.', spots: off.map((l) => spot({ ...l, kind: 'label' })), fix: code && labelEdits(tools, off, styles[0]) });
    }
  }

  // --- a table that starts further in than its heading, with no box to explain it
  const inset = uniq(all('tables', DESK).filter((t) => !t.box && t.by > NEAR && t.by <= 32), (t) => t.page + t.heading);
  if (inset.length) say('table-inset', 42, { head: `The table under ${called(inset[0].heading)} starts ${inset[0].by} px off its heading.`, count: inset.length, pages: pagesOf(inset), elements: elements(inset),
    message: `The words of a table begin ${and([...new Set(inset.map((t) => t.by))].map(String))} px further in than the heading over it, ${where(inset)}: ${quoted(inset.map((t) => t.heading))}. No box is drawn round the table, so the edge looks missed.`,
    change: 'Take the left padding off the first column.', fix: code && { none: 'the padding may be there for the tables that have a box or a lit row', open: 'choice' } });

  // --- fields nobody can see the edge of
  const outlined = uniq(all('controls').filter((c) => c.edge && c.kind !== 'button'), (c) => c.page + c.sel), dim = outlined.filter((c) => c.edge < FAINT_EDGE);
  if (dim.length) say('field-outline', 38, { severity: 'info', head: `The edge of ${called(dim[0].name, 'a field')} is hardly visible.`, count: dim.length, on: dim.map(fieldPlace), pages: pagesOf(dim), elements: elements(dim),
    message: `The edge of ${plural(dim.length, 'field')} has ${Math.min(...dim.map((c) => c.edge))}:1 against the page, ${where(dim)}, where 3:1 is asked for. An empty field is hard to find.`,
    change: 'Darken the outline of fields.', fix: code && edgeStep(tools, dim) });

  found.sort((a, b) => b.rank - a.rank || b.count - a.count || a.check.localeCompare(b.check));
  const table = (xs) => sizes(xs).map(({ value, count, house, stray }) => ({ value, count, ...(house ? { house } : {}), ...(stray ? { near: stray } : {}) }));
  const tally = (xs, key) => [...by(xs, key)].map(([value, ys]) => ({ value, count: ys.length })).sort((a, b) => b.count - a.count);
  return {
    found,
    measures: {
      buttonHeights: table(buttons.map((c) => ({ size: c.h }))).map(({ near, ...x }) => (options.has(x.value) ? { ...x, option: true } : { ...x, ...(near ? { near } : {}) })),
      fieldHeights: table(uniq(all('controls', DESK).filter((c) => /^(field|select)$/.test(c.kind) && c.boxed), (c) => c.page + one(c) + c.name).map((c) => ({ size: c.h }))),
      fieldText: tally(fields, (c) => c.font),
      textSizes: tally(uniq(all('texts', DESK), (t) => t.page + t.classes + t.text), (t) => t.size),
      corners: tally(buttons, (c) => c.corner),
      textColours: tally(texts, (t) => hex(t.colour) + (t.colour[3] < 1 ? ` at ${Math.round(t.colour[3] * 100)}%` : '')).slice(0, 12),
    },
  };
}

// Past this the command line takes none of them (cli/src/inspectors/ready.ts).
export const MOST_EDITS = 400;
export const TITLES = {
  'raw-answer': 'A link that answers raw data', 'field-text-phone': 'Fields the phone zooms into', 'label-loose': 'Labels joined to no field', 'nested-control': 'A control inside a control',
  'faint-text': 'Text too faint to read', 'faint-colour': 'Words too close to their colour', 'button-border': 'Outlined buttons are higher', 'button-height': 'Button heights that stray', 'button-twins': 'One button, two sizes', 'row-height': 'Neighbours that miss in height',
  'row-offset': 'Fields in one row, not on one line', 'button-words': 'Words at the edge of wide buttons', 'checkbox-blue': 'Checkboxes in the browser\'s blue', 'head-wrap': 'Card heads that differ',
  'filter-width': 'Search fields that differ', 'label-style': 'Labels out of your style', 'table-inset': 'Tables off their heading', 'field-outline': 'Fields with a faint edge',
};

export function written(f, n) {
  const { check, severity, key, head, message, count, pages, elements, cause, change, shown, at, fix } = f;
  const out = toFinding({
    id: `i${String(n + 1).padStart(3, '0')}`, fingerprint: `${check}|app${key ? `|${key}` : ''}`, check, severity, message, elements, count,
    seen: { light: `${PHONE}, ${DESK}` }, first: 'app', title: TITLES[check], rule: 'The app\'s own measures', crops: [], head, pages, change,
    ...(cause ? { cause: Object.fromEntries(['kind', 'name', 'file', 'line', 'places', 'share', 'others'].filter((k) => cause[k] !== undefined).map((k) => [k, cause[k]])) } : {}),
    ...(shown ? { shown } : {}), ...(n >= MOST ? { below: true } : {}),
    ...(fix?.edits ? { fix: { kind: 'auto', edits: fix.edits } } : {}), ...(fix?.offer ? { offer: { edits: fix.offer, note: fix.note, ...(fix.mends?.length && fix.mends.length + fix.leaves.length <= MOST_NAMED ? { mends: fix.mends, leaves: fix.leaves } : {}) } } : {}), ...(fix?.rest ? { rest: fix.rest } : {}), ...(fix?.places ? { everywhere: { places: fix.places.length, seen: fix.places.filter((p) => p.seen).length, forms: fix.places.filter((p) => p.forms).length, left: fix.left.slice(0, 50) } } : {}), ...(fix?.none ? { unready: fix.none, open: fix.open, ...(fix.open === 'work' && f.spots?.length ? { spots: f.spots.slice(0, SPOTS) } : {}) } : {}),
  }, at ?? pages[0]);
  if (cause?.file) out.where = { locations: [{ file: cause.file, line: cause.line }], ...out.where };
  return out;
}

const readySaid = ({ fix, offer, rest, unready }) => {
  const at = (edits) => and([...new Set(edits.map((e) => `${e.file}:${e.line}`))]);
  return [fix && ` An edit is ready in ${at(fix.edits)}.`, offer && ` On offer in ${at(offer.edits)}: ${offer.note}.`, rest && ` Left without an edit: ${rest}.`, unready && ` No edit is ready: ${unready}.`].filter(Boolean).join('');
};
const told = (report) => report.findings.filter((f) => !f.itten.below);
function page(report) {
  const smaller = report.findings.filter((f) => f.itten.below);
  const m = report.measures, line = (name, xs, unit = ' px') => (xs?.length ? [`- ${name}: ${xs.slice(0, 10).map((x) => `${x.value}${unit} (${x.count})`).join(', ')}`] : []);
  return [
    '# The app\'s own measures', '',
    `${plural(report.read.length, 'page')} read at ${PHONE} and ${DESK} px.${report.reason ? ` ${upper(short(report.reason))}.` : ''}`, '',
    ...(report.findings.length ? told(report).flatMap((f, i) => [`${i + 1}. **${f.itten.head}**${f.message.slice(f.itten.head.length)} ${f.itten.change}${readySaid(f.itten)}`]) : ['Nothing strays.']), '',
    ...(smaller.length ? ['## Smaller things, in full in app.json', '', ...smaller.map((f) => `- ${f.itten.head}`), ''] : []),
    '## What it uses', '',
    ...line('Button heights', m.buttonHeights), ...line('Field heights', m.fieldHeights), ...line('Text in fields on the phone', m.fieldText), ...line('Text sizes', m.textSizes), ...line('Button corners', m.corners), ...line('Text colours', m.textColours, ''), '',
  ].join('\n');
}

export const unreadSaid = (n) => `${n} ${n === 1 ? 'file or folder' : 'files or folders'} of the project could not be read, so an edit may miss a place`;
// The list a caller gives of the files that may be read.
export function filesIn(spec, path) {
  if (!path) return null;
  const list = inputJSON(spec, '--files', path);
  if (!Array.isArray(list) || !list.every((f) => typeof f === 'string' && !f.split('/').includes('..'))) badInput(spec, `--files ${path} is not a list of files`);
  return list;
}

// send: headers that go with every request, wherever it goes, and as cookies with those that take no header.
// more: what else to measure on each page while it is open, and then each finding says the words of its places too; keep: given the pages as they were measured.
export async function app(urls, o = {}) {
  const started = new Date().toISOString(), out = o.out ? resolve(o.out) : null;
  const say = o.quiet ? () => {} : (m) => process.stderr.write(`${m}\n`);
  if (out) mkdirSync(out, { recursive: true });
  const { chromium } = await import('playwright');
  // Without Chromium's own sandbox, as Playwright starts it: inside the fence Trimates puts around this, a page under both
  // crashes as it opens, since macOS lets no program in one sandbox make another. The fence is what holds then.
  const browser = await chromium.launch({ channel: 'chromium' }).catch(() => chromium.launch());
  const pages = [], missed = [], turned = [...(o.turned ?? [])], care = o.patience ?? patience({ say }), share = o.share ?? shared(urls[0]);
  try {
    for (const url of [...new Set(urls)]) {
      for (const width of [PHONE, DESK]) {
        const shown = pathOf(url);
        try {
          const p = (width === DESK && o.opened?.get(url)) || await care.whole(url, () => readPage(browser, url, width, { ...o, share }));
          p.asked = shown;
          if (!p.raw && p.status >= 400) { missed.push(`${shown} answered ${p.status}`); break; }
          if (pages.some((q) => q.path === p.path && q.width === width)) { missed.push(`${shown} opened ${p.path}, which was read already`); break; }
          pages.push(p);
          say(`${p.path} at ${width} px`);
        } catch (e) {
          if (e instanceof TurnedAway) { turned.push({ at: width === PHONE ? shown : `${shown} at ${width} px`, page: shown, status: e.status }); break; }
          missed.push(`${shown} at ${width} px could not be read (${String(e.message).split('\n')[0].slice(0, 160)})`);
        }
      }
    }
  } finally { await browser.close().catch(() => {}); }
  o.keep?.(pages);
  missed.push(...turnedAwaySaid(turned));
  const turnedAway = turned.length ? { turnedAway: [...new Set(turned.map((t) => t.page))] } : {};
  const subject = new URL(urls[0]).origin;
  let report;
  if (!pages.length) report = { ...refusedReport(subject, `no page could be read: ${missed.join('; ')}`, started), blocked: true, ...turnedAway };
  else {
    const code = o.src ? openSource(resolve(o.src), { only: o.only }) : null, { found, measures: own } = judge(pages, code), unread = code?.unread ?? 0;
    // A second look measures what an edit did, and makes none.
    if (code && !o.more) for (const f of found) if (EVERYWHERE.includes(f.check) && f.fix?.edits) {
      const all = everywhere(resolve(o.src), o.only, f.check, { seen: f.seen ?? f.fix.done, ready: { ...f.fix, ids: f.ids } });
      if (!all.none && all.edits.length <= MOST_EDITS) f.fix = { ...f.fix, edits: all.edits, places: all.places, left: all.left };
    }
    const why = [...missed, ...(unread ? [unreadSaid(unread)] : [])];
    report = {
      schema: REPORT, specialist: 'itten', version: VERSION, status: why.length ? 'partial' : 'complete', ...(why.length ? { reason: why.join('; ') } : {}), ...(missed.length ? { missed } : {}), ...turnedAway, ...(unread ? { unread } : {}),
      subject, started, read: [...new Set(pages.map((p) => p.path))], findings: found.map((f, n) => { const w = written(f, n); return o.more ? { ...w, ...(f.places ? { places: f.places, stays: f.fix?.stays ?? [] } : {}), ...(f.on ? { on: f.on } : {}) } : w; }), measures: own,
    };
  }
  Object.assign(report, care.allowance());
  if (out) {
    writeFileSync(join(out, 'app.json'), JSON.stringify(report, null, 2) + '\n');
    writeFileSync(join(out, 'app.md'), report.status === 'refused' ? `# The app's own measures\n\nNothing was judged: ${report.reason}.\n` : page(report));
  }
  return report;
}

const CLI = {
  name: 'app.js',
  usage: 'node itten/inspector/app.js <url> [<url> ...] --out <dir> [--src <project folder> [--files <list>]]',
  positional: [1, 200],
  flags: { out: 'value', src: 'value', files: 'value' },
};
if (startedAsCommand(import.meta.url)) {
  const args = readArgs(process.argv.slice(2), CLI);
  const wrong = args._.find((u) => !/^https?:\/\//.test(u) || !URL.canParse(u));
  if (wrong) { console.error(`${CLI.name}: "${wrong}" is not an http or https address`); process.exit(EXIT.usage); }
  const dir = args.out ?? 'itten-app';
  outputPath(CLI, '--out', dir);
  if (args.src) inputFolder(CLI, '--src', args.src);
  const report = await app(args._, { out: dir, src: args.src, only: filesIn(CLI, args.files) }).catch((e) => { console.error(failureText(CLI, e)); process.exit(EXIT.internal); });
  if (report.status === 'refused') { console.error(`Nothing was judged: ${report.reason}.`); process.exit(EXIT.blocked); }
  for (const f of told(report)) console.log(f.message);
  if (report.reason) console.log(`Partial run: ${short(report.reason)}.`);
  console.log(`${plural(told(report).length, 'finding')} of ${report.findings.length}. Report: ${join(dir, 'app.md')}`);
  process.exit(exitCode(report.status, report.findings.filter((f) => f.severity !== 'info').length));
}
