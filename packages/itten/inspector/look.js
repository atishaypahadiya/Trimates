#!/usr/bin/env node
// What an app's pages measure, each read twice, for a caller that lays the
// pages without an edit beside the pages with it. It judges neither: what is
// worse is the caller's to say, and what the two looks do not share is the
// page's own unrest. Nothing on a page is clicked or typed, and only reading
// goes through.
//
// Usage: node inspector/look.js <url> --out <dir> [--src <project folder> [--files <list>]] [--also <path>]...
// Reads the paths given with --also, or the page at <url> when there are none.
// Writes report.json (report/1, without findings), with `looks`.
// ITTEN_SEND="name: value" goes with every request, for a server that asks for it: as a header, and as a cookie where the
// browser takes no header. It is kept out of the arguments, which every program on the computer can read.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app, filesIn, unreadSaid } from './app.js';
import { collect } from './collect.js';
import { brief, fieldPlace, placeOf } from './ready.js';
import { patience } from './patience.js';
import { readArgs, inputFolder, outputPath, startedAsCommand, failureText, exitCode, bad, EXIT } from './usage.js';

const SMALL = 24, EDGE = 3, MOST = 2000;
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

// Runs inside the page: how each element is known, and what measures.js and collect.js do not say of it.
function inPage(sels) {
  const say = (t) => { const s = (t || '').replace(/\s+/g, ' ').trim(); return s.length > 60 ? `${s.slice(0, 59)}…` : s; };
  const who = (el) => ({ tag: el.localName, classes: (el.getAttribute('class') || '').replace(/\s+/g, ' ').trim(), words: say(el.getAttribute('aria-label') || el.innerText || el.labels?.[0]?.innerText || el.getAttribute('placeholder') || el.getAttribute('name') || el.getAttribute('alt')) });
  // Two in one page may send the same: they are paired one by one.
  const field = (el) => { const name = el.matches('input, select, textarea') && el.getAttribute('name'); return name ? { field: say(`${el.type}|${name}`) } : {}; };
  const known = {};
  for (const s of sels) { const el = document.querySelector(s); if (el) known[s] = { who: { ...who(el), ...field(el), place: `${s}|${say(el.innerText).toLowerCase()}`, ...(el.getAttribute('aria-label') ? { named: true } : {}) }, focus: el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') }; }

  const blocks = new Map(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.data.trim() || n.parentElement.closest('script, style, noscript, svg, select, textarea, [aria-hidden=true]') || !n.parentElement.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    let b = n.parentElement;
    while (b !== document.body && /^(inline|contents)$/.test(getComputedStyle(b).display)) b = b.parentElement;
    if (!blocks.has(b)) blocks.set(b, []);
    blocks.get(b).push(n);
  }
  const lines = [];
  for (const [b, nodes] of blocks) {
    // Shorter than this it can neither be over the most nor fall under the least.
    if (nodes.reduce((t, n) => t + n.data.trim().length, 0) < 30 || lines.length >= 1500) continue;
    const rows = [];
    for (const n of nodes) for (const m of n.data.matchAll(/\S+/g)) {
      range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
      const q = range.getClientRects()[0];
      if (!q || q.width < 1) continue;
      const at = q.top + q.height / 2, last = rows.at(-1);
      if (last && Math.abs(last.at - at) < q.height / 2) last.chars += 1 + m[0].length;
      else rows.push({ at, chars: m[0].length });
    }
    if (!rows.length) continue;
    // The last line ends where the words do, not where the column does.
    const full = rows.length > 1 ? rows.slice(0, -1) : rows;
    lines.push({ who: who(b), chars: Math.round(full.reduce((t, l) => t + l.chars, 0) / full.length) });
  }
  // Every text a reader can see, by its own words, and how it is set: an edit may not settle a point by hiding what it is about.
  const faint = new Map(), hides = new Map();
  const through = (el) => { if (!el) return 1; if (!faint.has(el)) faint.set(el, parseFloat(getComputedStyle(el).opacity) * through(el.parentElement)); return faint.get(el); };
  const hider = (el) => { if (!hides.has(el)) { const s = getComputedStyle(el); hides.set(el, { x: /hidden|clip/.test(s.overflowX), y: /hidden|clip/.test(s.overflowY), gone: /^inset\((?:[5-9]\d|100)(?:\.\d+)?%/.test(s.clipPath) || (s.position === 'absolute' && /^rect\((?:0|1)px,? (?:0|1)px,? (?:0|1)px/.test(s.clip)) }); } return hides.get(el); };
  const shown = (el, q) => {
    let { left, top, right, bottom } = q;
    for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
      const h = hider(a);
      if (h.gone) return false;
      if (a === document.body || !(h.x || h.y)) continue;
      const r = a.getBoundingClientRect();
      if (h.x) { left = Math.max(left, r.left); right = Math.min(right, r.right); }
      if (h.y) { top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom); }
    }
    return right - left > 2 && bottom - top > 2 && right + scrollX > 0 && bottom + scrollY > 0;
  };
  // Only a fourth number is how much of a colour shows: the last of "rgb(0, 0, 0)" is its blue.
  const clear = (c) => parseFloat(/^rgba\(.*, ([\d.e-]+)\)$|\/ ([\d.e-]+)\)$/.exec(c)?.slice(1).find(Boolean) ?? 1) <= 0.02;
  const texts = [];
  for (const nodes of blocks.values()) for (const n of nodes) {
    if (!/[\p{L}\p{N}]/u.test(n.data)) continue;
    const el = n.parentElement, s = getComputedStyle(el);
    range.selectNodeContents(n);
    if (through(el) <= 0.02 || clear(s.webkitTextFillColor) && s.backgroundClip !== 'text' || ![...range.getClientRects()].some((q) => shown(el, q))) continue;
    texts.push({ who: { ...who(el), words: say(n.data) }, look: `${s.color}|${s.fontSize}|${s.fontFamily.slice(0, 80)}` });
  }
  return { known, lines, texts, sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth };
}

async function more(page, facts) {
  const { issues } = await page.evaluate(collect, { checks: ['overflow', 'clipping', 'overlap'], dpr: 1 });
  const marked = issues.filter((i) => i.key !== 'page' && i.elements[0]).map((i) => ({ check: { overflow: 'sticks-out', clipping: 'cut', overlap: 'overlap' }[i.check], sel: i.elements[0].sel, by: Number(/ (\d+(?:\.\d+)?) px /.exec(i.message)?.[1] ?? 0) }));
  const faint = facts.texts.filter((t) => t.contrast && t.contrast < (t.large ? 3 : 4.5)).map((t) => ({ check: 'faint', sel: t.sel, by: r2((t.large ? 3 : 4.5) - t.contrast) }));
  const edges = facts.controls.filter((c) => c.edge && c.edge < EDGE).map((c) => ({ check: 'edge', sel: c.sel, by: r2(EDGE - c.edge) }));
  const small = facts.controls.filter((c) => Math.min(c.w, c.h) < SMALL).map((c) => ({ check: 'small', sel: c.sel, by: r1(SMALL - Math.min(c.w, c.h)) }));
  const all = [...marked, ...faint, ...edges, ...small];
  const { known, lines, texts, sideways } = await page.evaluate(inPage, [...new Set([...all, ...facts.controls].map((x) => x.sel))]);
  const named = (list) => list.filter((x) => known[x.sel]);
  const measured = {
    faults: [...(sideways > 0.5 ? [{ check: 'scroll', who: { tag: 'html', classes: '', words: '' }, by: r1(sideways) }] : []), ...named(all).map(({ check, sel, by }) => ({ check, who: known[sel].who, by }))],
    controls: named(facts.controls).map((c) => ({ who: known[c.sel].who, w: c.w, h: c.h, focus: known[c.sel].focus, boxed: c.boxed, look: `${c.fill.join()}|${c.font}|${Math.round(c.h)}` })),
    rows: facts.rows.map((r) => [facts.controls[r.a], facts.controls[r.b]]).filter((ab) => named(ab).length === 2).map(([a, b]) => ({ a: known[a.sel].who, b: known[b.sel].who, by: r1(Math.abs(a.h - b.h)) })),
    lines,
  };
  // What an offer has to make better: how far each text, and each edge of a field, stands out. least: what it needs.
  const ratios = [...facts.texts.filter((t) => t.contrast).map((t) => ({ of: 'text', words: brief(t.text), has: t.contrast, least: t.large ? 3 : 4.5 })), ...facts.controls.filter((c) => c.edge && c.kind !== 'button').map((c) => ({ of: 'edge', ...(({ page: _, ...named }) => named)(placeOf(fieldPlace(c))), has: c.edge, least: EDGE }))];
  // Measured in part, a page with more faults than these could call an edit harmless.
  const over = Object.entries(measured).find(([, list]) => list.length > MOST);
  if (over) throw new Error(`it has more than ${MOST} ${over[0]}`);
  // Without them only an edit that has to be held against them is not judged on this page.
  return { ...measured, ...(texts.length <= MOST ? { texts } : {}), ...(ratios.length <= MOST ? { ratios } : {}) };
}

export async function looks(url, { paths = [], src = null, only = null, quiet = false, send = null } = {}) {
  const urls = paths.length ? paths.map((p) => new URL(p, url).href) : [url];
  // What is waited for is counted over both looks. What the app sends is not shared between them: app() keeps that to itself.
  const got = [], care = patience(), missed = [];
  let report;
  for (let n = 0; n < 2; n++) {
    let seen = [];
    report = await app(urls, { src, only, quiet, send, held: () => {}, patience: care, more, keep: (pages) => { seen = pages.filter((p) => p.facts).map((p) => ({ page: p.asked, width: p.width, landed: p.path, status: p.status, ...p.more })); } });
    const turnedAway = report.turnedAway ? { turnedAway: report.turnedAway } : {};
    if (report.status === 'refused' && !report.turnedAway) return { ...report, looks: [] };
    missed.push(...(report.missed ?? [report.reason].filter(Boolean)));
    got.push({ seen, ...turnedAway, found: report.findings.map((f) => ({ check: f.check, cause: f.itten.cause ? `${f.itten.cause.kind}|${f.itten.cause.name}` : '', ...(f.itten.cause?.file ? { file: f.itten.cause.file } : {}), head: f.itten.head, ...(f.on?.length <= MOST ? { on: f.on.map(placeOf) } : {}), ...(f.places?.length <= MOST ? { places: f.places.map(brief), stays: f.stays.map(brief) } : {}), ...(f.itten.spots ? { own: f.itten.spots.flatMap((x) => [x.words, x.beside?.words ?? '']).filter(Boolean).map(brief) } : {}), pages: f.itten.pages })) });
  }
  const { blocked, reason, ...rest } = report, away = [...new Set(got.flatMap((l) => l.turnedAway ?? []))];
  const why = [...new Set(missed), ...(report.unread ? [unreadSaid(report.unread)] : [])];
  return { ...rest, ...(why.length ? { status: 'partial', reason: why.join('; ') } : {}), ...(away.length ? { turnedAway: away } : {}), findings: [], looks: got };
}

const CLI = {
  name: 'look.js',
  usage: 'node itten/inspector/look.js <url> --out <dir> [--src <project folder> [--files <list>]] [--also <path>]...',
  positional: [1, 1],
  flags: { out: 'value', src: 'value', files: 'value', also: 'list' },
};
if (startedAsCommand(import.meta.url)) {
  const args = readArgs(process.argv.slice(2), CLI), [url] = args._;
  if (!/^https?:\/\//.test(url) || !URL.canParse(url)) bad(CLI, `"${url}" is not an http or https address`);
  const wrong = (args.also ?? []).find((p) => !/^\/(?!\/)[\x21-\x7e]*$/.test(p));
  if (wrong !== undefined) bad(CLI, `--also ${wrong} is not a path of the app`);
  const out = resolve(args.out ?? 'itten-look');
  outputPath(CLI, '--out', out);
  if (args.src) inputFolder(CLI, '--src', args.src);
  mkdirSync(out, { recursive: true });
  const given = /^([a-z0-9-]{1,60}): ([\x21-\x7e]{1,500})$/.exec(process.env.ITTEN_SEND ?? '');
  delete process.env.ITTEN_SEND;
  const report = await looks(url, { paths: args.also, src: args.src, only: filesIn(CLI, args.files), send: given && { [given[1]]: given[2] } }).catch((e) => { console.error(failureText(CLI, e)); process.exit(EXIT.internal); });
  writeFileSync(join(out, 'report.json'), JSON.stringify(report) + '\n');
  if (report.status === 'refused') { console.error(`Nothing was measured: ${report.reason}.`); process.exit(EXIT.blocked); }
  console.log(`${new Set(report.looks[0].seen.map((p) => p.page)).size} pages measured twice. Report: ${join(out, 'report.json')}`);
  process.exit(exitCode(report.status, 0));
}
