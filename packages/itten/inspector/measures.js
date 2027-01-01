// Runs inside the page through page.evaluate, so it is self-contained like
// collect.js. It returns what the page's controls, text and rows measure and
// judges nothing: app.js joins the facts of every page of an app.

export function measures() {
  const doc = document.documentElement;
  const vw = doc.clientWidth;
  const r1 = (v) => Math.round(v * 10) / 10;
  const px = (v) => parseFloat(v) || 0;
  const say = (t, n = 60) => { const s = (t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const classes = (el) => (el.getAttribute('class') || '').replace(/\s+/g, ' ').trim();

  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const colours = new Map();
  const col = (c) => {
    if (!colours.has(c)) {
      cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      colours.set(c, [d[0], d[1], d[2], Math.round(d[3] / 2.55) / 100]);
    }
    return colours.get(c);
  };

  const paths = new Map();
  const sel = (el) => {
    if (paths.has(el)) return paths.get(el);
    let s;
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && document.querySelectorAll('#' + el.id).length === 1) s = '#' + el.id;
    else if (el === doc) s = 'html';
    else if (el === document.body) s = 'body';
    else {
      const p = el.parentElement;
      const same = p ? [...p.children].filter((c) => c.localName === el.localName) : [];
      s = (p ? sel(p) + ' > ' : '') + CSS.escape(el.localName) + (same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : '');
    }
    paths.set(el, s);
    return s;
  };

  const opacities = new Map();
  const opacity = (el) => {
    if (!el) return 1;
    if (!opacities.has(el)) opacities.set(el, px(getComputedStyle(el).opacity) * opacity(el.parentElement));
    return opacities.get(el);
  };
  const seen = (el, r = el.getBoundingClientRect()) => r.width > 1 && r.height > 1 && r.right > 0 && r.left < vw && r.bottom + scrollY > 0
    && opacity(el) > 0.02 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r1(r.left), y: r1(r.top + scrollY), w: r1(r.width), h: r1(r.height) }; };
  // The part of a box that no scrolling or clipping ancestor hides, which is all a screenshot shows of it.
  const shows = (el, q) => {
    let { left, top, right, bottom } = q;
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const r = a.getBoundingClientRect();
      left = Math.max(left, r.left); right = Math.min(right, r.right); top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom);
    }
    return right - left > 2 && bottom - top > 2 ? [r1(left), r1(top + scrollY), r1(right - left), r1(bottom - top)] : null;
  };

  const sides = ['Top', 'Right', 'Bottom', 'Left'];
  const borders = (s) => sides.map((k) => (/none|hidden/.test(s[`border${k}Style`]) ? 0 : r1(px(s[`border${k}Width`]))));
  const drawn = (s) => sides.map((k, i) => (borders(s)[i] > 0 && col(s[`border${k}Color`])[3] > 0.02));
  const filled = (s) => col(s.backgroundColor)[3] > 0.02 || s.backgroundImage !== 'none';
  const boxed = (s) => filled(s) || drawn(s).filter(Boolean).length >= 3;

  // What an element is known by in the source: its tag, its classes, its own names, and what it stands in.
  const who = (el) => ({ tag: el.localName, classes: classes(el), attrs: Object.fromEntries(['id', 'name', 'type'].map((k) => [k, el.getAttribute(k) ?? ''])), up: near(el, 5).map((a) => ({ tag: a.localName, classes: classes(a) })) });

  const FIELD = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]):not([type=range]):not([type=color]):not([type=file]), textarea, select';
  const BUTTON = 'button, [role=button], input[type=button], input[type=submit], input[type=reset], a[href]';
  const LISTED = 'nav, [role=menu], [role=menubar], [role=listbox], [role=tablist], [role=tree], [role=grid], [role=radiogroup], [role=navigation]';
  const kindOf = (el) => (el.matches('textarea') ? 'text area' : el.matches('select') ? 'select' : el.matches(FIELD) ? 'field' : el.matches('input[type=checkbox], input[type=radio]') ? 'checkbox' : 'button');
  // The part of the page an element is in. A header inside the main part heads a card, not the app.
  const regionOf = (el) => el.closest('dialog, [role=dialog], main, article, section, [role=main]')?.localName ?? el.closest('header, footer, nav, aside, [role=banner]')?.localName ?? 'body';

  const range = document.createRange();
  // The lines of text in a control, and the box its text and icons fill together.
  const inside = (el) => {
    const tops = [];
    let left = Infinity, right = -Infinity, text = false;
    const take = (q) => { left = Math.min(left, q.left); right = Math.max(right, q.right); };
    const w = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 1) { if (/^(svg|img|i)$/i.test(n.localName) && seen(n)) take(n.getBoundingClientRect()); continue; }
      if (!n.data.trim() || !seen(n.parentElement)) continue;
      range.selectNodeContents(n);
      for (const q of range.getClientRects()) if (q.width >= 1) { text = true; take(q); if (!tops.some((t) => Math.abs(t - q.bottom) < q.height * 0.6)) tops.push(q.bottom); }
    }
    return { lines: tops.length, text, left, right };
  };

  // Equal boxes in rows of three or more, as the days of a calendar or the keys of a pad are.
  const grids = new Map();
  const cell = (el) => {
    const p = el.closest('td') && el.closest('table') || el.parentElement;
    if (!grids.has(p)) {
      const own = [...p.querySelectorAll(BUTTON)].filter((b) => seen(b)).map((b) => ({ b, r: b.getBoundingClientRect() }));
      const alike = new Map();
      for (const x of own) { const k = `${Math.round(x.r.width)}|${Math.round(x.r.height)}`; if (!alike.has(k)) alike.set(k, []); alike.get(k).push(x); }
      const cells = new Set();
      for (const xs of alike.values()) {
        const tops = new Map();
        for (const x of xs) { const t = Math.round(x.r.top); tops.set(t, (tops.get(t) ?? 0) + 1); }
        if ([...tops.values()].filter((n) => n >= 3).length >= 2) for (const x of xs) cells.add(x.b);
      }
      grids.set(p, cells);
    }
    return grids.get(p).has(el);
  };
  const near = (el, depth) => { const out = []; for (let a = el.parentElement; a && a !== document.body && out.length < depth; a = a.parentElement) out.push(a); return out; };
  const items = [];
  const index = new Map();
  for (const el of document.querySelectorAll(`${FIELD}, ${BUTTON}, input[type=checkbox], input[type=radio]`)) {
    if (!seen(el)) continue;
    const s = getComputedStyle(el), kind = kindOf(el);
    const listed = !!el.closest(LISTED) || el.hasAttribute('aria-pressed') || /^(menuitem|option|tab|switch|radio|checkbox)/.test(el.getAttribute('role') || '');
    const at = box(el);
    const c = {
      kind, ...who(el), type: el.getAttribute('type') || '', sel: sel(el), region: regionOf(el), listed,
      text: say(el.localName === 'input' ? (kind === 'button' ? el.value : '') : kind === 'button' ? el.innerText : ''),
      name: say(el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.getAttribute('placeholder') || el.getAttribute('name')),
      ...at, font: r1(px(s.fontSize)), line: r1(px(s.lineHeight)), corner: r1(Math.min(px(s.borderTopLeftRadius), at.h / 2)),
      padding: sides.map((k) => r1(px(s[`padding${k}`]))), border: borders(s), boxed: boxed(s),
      fill: col(s.backgroundColor), outline: drawn(s).some(Boolean) ? col(s[`border${sides[drawn(s).indexOf(true)]}Color`]) : null,
      fixed: { min: px(s.minHeight) >= at.h - 0.6 }, disabled: el.matches(':disabled, [aria-disabled=true]'),
    };
    if (kind === 'button' && el.localName !== 'input') {
      const q = inside(el), r = el.getBoundingClientRect();
      const blocks = [...el.querySelectorAll('*')].filter((e) => /^(p|h[1-6]|li|div|section|article|img|input)$/.test(e.localName) && seen(e)).length;
      Object.assign(c, { lines: q.lines, card: blocks > 1 || q.lines > 1, icon: !q.text });
      if (q.text) {
        const l = q.left - r.left - c.padding[3] - c.border[3], e = r.right - q.right - c.padding[1] - c.border[1];
        c.room = { left: r1(l), right: r1(e) };
      }
      c.cell = cell(el);
      c.opens = el.hasAttribute('aria-haspopup') || el.hasAttribute('aria-expanded') || el.localName === 'summary';
      c.spread = /space-|stretch/.test(s.justifyContent) && el.children.length > 1;
    } else if (kind === 'button') Object.assign(c, { lines: 1, card: false, icon: false });
    if (kind === 'checkbox') Object.assign(c, { own: s.appearance === 'none', accent: s.accentColor === 'auto' ? null : col(s.accentColor), held: getComputedStyle(el.parentElement).accentColor !== 'auto' });
    if (/field|select|text area/.test(kind)) c.at = document.activeElement === el ? null : shows(el, el.getBoundingClientRect());
    // What narrows a list has no label of its own and sends no form.
    if (kind === 'field' && /^(search|text)$/.test(el.type) && (el.type === 'search' || !el.labels?.length && !el.closest('form'))) {
      const capped = [el, ...near(el, 3)].find((e) => Math.abs(px(getComputedStyle(e).maxWidth) - e.getBoundingClientRect().width) < 1 && !getComputedStyle(e).maxWidth.endsWith('%'));
      if (capped) c.cap = { sel: sel(capped), ...who(capped), w: r1(capped.getBoundingClientRect().width) };
    }
    index.set(el, items.length);
    items.push(c);
  }

  // How many of the other controls in its own bar, menu or header are as high as it is.
  const BARS = 'nav, aside, header, footer, [role=navigation], [role=toolbar], [role=complementary], [role=banner], [role=contentinfo]';
  for (const [el, i] of index) {
    if (items[i].kind !== 'button') continue;
    for (let bar = el.parentElement?.closest(BARS); bar; bar = bar.parentElement?.closest(BARS)) {
      const others = [...index].filter(([e, j]) => j !== i && bar.contains(e) && !el.contains(e));
      if (others.length < 2) continue;
      items[i].group = { same: others.filter(([, j]) => Math.abs(items[j].h - items[i].h) < 0.6).length, of: others.length };
      break;
    }
  }

  // The two that stand side by side with nothing between, in one short container.
  const rows = [];
  const inRow = [...index].filter(([, i]) => items[i].boxed && /button|field|select/.test(items[i].kind) && !items[i].listed && !items[i].card && !items[i].cell);
  for (const [el, i] of inRow) {
    const a = items[i];
    let best = null;
    for (const [other, j] of inRow) {
      const b = items[j], gap = b.x - (a.x + a.w);
      if (i === j || gap < -0.5 || gap > 48) continue;
      if (Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) < Math.min(a.h, b.h) / 2) continue;
      if (!best || gap < best.gap) best = { gap, j, other };
    }
    if (!best) continue;
    const up = near(el, 4), shared = up.find((p) => p.contains(best.other));
    if (!shared || shared.getBoundingClientRect().height > 3 * Math.max(a.h, items[best.j].h)) continue;
    rows.push({ a: i, b: best.j, sel: sel(shared), classes: classes(shared) });
  }

  // Fields that a row container sets side by side, each in a child of its own.
  const offsets = [];
  for (const p of new Set([...index].filter(([, i]) => /field|select/.test(items[i].kind)).flatMap(([el]) => near(el, 3)))) {
    const s = getComputedStyle(p);
    if (!/flex|grid/.test(s.display) || (/flex/.test(s.display) && s.flexDirection.startsWith('column'))) continue;
    const kids = [...p.children].map((k) => {
      const held = [...index].filter(([el, i]) => /field|select/.test(items[i].kind) && k.contains(el));
      return held.length === 1 ? { r: k.getBoundingClientRect(), i: held[0][1] } : null;
    }).filter(Boolean).sort((a, b) => a.r.left - b.r.left);
    for (let k = 0; k + 1 < kids.length; k++) {
      const [a, b] = [kids[k], kids[k + 1]];
      const level = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) >= Math.min(a.r.height, b.r.height) / 2;
      if (level && b.r.left >= a.r.right - 1) offsets.push({ a: a.i, b: b.i, by: r1(Math.abs(items[a.i].y - items[b.i].y)), sel: sel(p), classes: classes(p), align: s.alignItems, alone: p.children.length === kids.length, tops: Math.abs(items[a.i].y - a.r.top - (items[b.i].y - b.r.top)) < 0.6 });
    }
  }

  const labelStyle = (el) => { const s = getComputedStyle(el); return { size: r1(px(s.fontSize)), family: s.fontFamily.split(',')[0].replace(/["']/g, '').trim(), weight: s.fontWeight, caps: s.textTransform === 'uppercase', colour: s.color }; };
  // The element that draws the label's first words: a label often wraps its field and a span with the words.
  const worded = (el) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.trim() && seen(n.parentElement) && !n.parentElement.closest('select, textarea, button')) return n.parentElement; return null; };
  const named = (el) => el.labels?.length || ['aria-label', 'aria-labelledby', 'title'].some((a) => el.getAttribute(a)?.trim());
  const labels = [];
  for (const el of document.querySelectorAll('label')) {
    const words = worded(el);
    if (!seen(el) || !words) continue;
    const control = el.control;
    let loose = null;
    if (!control) {
      for (const p of near(el, 2)) {
        const held = [...index].filter(([f]) => p.contains(f) && f.matches('input, select, textarea')).map(([f]) => f);
        if (!held.length) continue;
        if (held.length === 1 && !named(held[0])) loose = index.get(held[0]);
        break;
      }
    }
    const field = control ? index.get(control) : loose;
    const sole = [...el.querySelectorAll('*'), el].every((e) => words.contains(e) || e.closest('select, textarea, button') || ![...e.childNodes].some((c) => c.nodeType === 3 && c.data.trim()));
    labels.push({ sel: sel(el), region: regionOf(el), words: sel(words), text: say(words.textContent, 40), classes: classes(words), points: el.getAttribute('for'), joined: !!control, field: field ?? null, kind: field == null ? null : items[field].kind, label: { ...who(el), text: say(el.textContent, 40) }, worded: { ...who(words), text: say(words.textContent, 40) }, sole, ...labelStyle(words) });
  }

  const ACTS = 'a[href], button, input:not([type=hidden]), select, textarea';
  const nested = [...document.querySelectorAll('a[href] *, button *')].filter((el) => el.matches(ACTS) && el.tabIndex >= 0 && seen(el)).map((el) => {
    const out = el.parentElement.closest('a[href], button');
    return out.tabIndex >= 0 ? { sel: sel(el), region: regionOf(el), inner: el.localName, outer: out.localName, text: say(out.innerText, 40), classes: classes(el) } : null;
  }).filter(Boolean);

  // A heading and one control in a row that may wrap: beside it, or fallen under it.
  const heads = [];
  for (const el of document.querySelectorAll('div, header, section')) {
    if (el.children.length !== 2 || !classes(el) || !seen(el)) continue;
    const s = getComputedStyle(el);
    if (!/flex/.test(s.display) || s.flexDirection.startsWith('column') || s.flexWrap === 'nowrap') continue;
    const [t, c] = el.children;
    const control = c.matches('a[href], button') ? c : c.querySelectorAll('a[href], button').length === 1 ? c.querySelector('a[href], button') : null;
    const title = t.matches('h1, h2, h3, h4') ? t : t.querySelector('h1, h2, h3, h4');
    if (!title || !control || !index.has(control) || !items[index.get(control)].boxed) continue;
    const a = t.getBoundingClientRect(), b = c.getBoundingClientRect();
    heads.push({ ...who(el), sel: sel(el), title: say(title.textContent, 40), text: say(control.innerText || control.getAttribute('aria-label'), 40), under: b.top >= a.bottom - 1, firm: getComputedStyle(control).whiteSpace === 'nowrap' || !/\s/.test(control.innerText.trim()), w: r1(el.getBoundingClientRect().width) });
  }

  // Where a table's words begin against the heading above it, when nothing draws a box round the table.
  const tables = [];
  for (const el of document.querySelectorAll('table')) {
    if (!seen(el)) continue;
    const cell = [...el.querySelectorAll('th, td')].find((c) => seen(c) && c.textContent.trim());
    const words = cell && worded(cell);
    if (!words) continue;
    let head = null, holder = el;
    const inBox = [el];
    while (!head && holder.parentElement && holder !== document.body && inBox.length < 6) {
      for (let p = holder.previousElementSibling; p && !head; p = p.previousElementSibling) {
        const h = p.matches('h1, h2, h3, h4') ? p : p.querySelector('h1, h2, h3, h4');
        if (h && seen(h)) head = h;
      }
      if (!head) { holder = holder.parentElement; inBox.push(holder); }
    }
    if (!head) continue;
    const own = (e) => { const s = getComputedStyle(e); return filled(s) || drawn(s)[3] || s.boxShadow !== 'none'; };
    range.selectNodeContents(words);
    const by = r1(range.getBoundingClientRect().left - (() => { range.selectNodeContents(head); return range.getBoundingClientRect().left; })());
    tables.push({ sel: sel(cell), by, box: [cell, cell.parentElement, cell.parentElement.parentElement, ...inBox].some(own), heading: say(head.textContent, 40) });
  }

  // One of seven or more equal boxes with a word or a number each: a mark in a widget, as the days and hours of a
  // calendar are, and not a text that the page is read for.
  const runs = new Map();
  const mark = (el) => [el, ...near(el, 4)].some((e) => {
    const p = e.parentElement;
    if (!p || p === document.body) return false;
    if (!runs.has(p)) {
      const alike = new Map();
      for (const k of p.children) if (k.textContent.trim().length <= 12) { const r = k.getBoundingClientRect(), d = `${k.localName}|${Math.round(r.width)}|${Math.round(r.height)}`; if (r.width > 1) alike.set(d, [...(alike.get(d) ?? []), k]); }
      runs.set(p, new Set([...alike.values()].filter((ks) => ks.length >= 7).flat()));
    }
    return runs.get(p).has(e);
  });
  // What is painted behind a text by what it stands in, from the nearest to the first that hides the rest. Null with a picture.
  const behind = new Map();
  const grounds = (el) => {
    if (!el) return [];
    if (!behind.has(el)) {
      const s = getComputedStyle(el), c = col(s.backgroundColor);
      const below = c[3] > 0.99 && s.backgroundImage === 'none' ? [] : grounds(el.parentElement);
      behind.set(el, s.backgroundImage !== 'none' || !below ? null : c[3] > 0.01 ? [{ sel: sel(el), colour: c, classes: classes(el) }, ...below] : below);
    }
    return behind.get(el);
  };
  // Coming or going, as a message that fades in: how faint it is at this moment says nothing of how it is read.
  const fades = new Map();
  const fading = (el) => {
    if (!el) return false;
    if (!fades.has(el)) fades.set(el, el.getAnimations().some((a) => a.playState === 'running' && a.effect?.getKeyframes().some((k) => 'opacity' in k)) || fading(el.parentElement));
    return fades.get(el);
  };
  const LARGE = (size, weight) => size >= 24 || (size >= 18.66 && weight >= 700);
  const texts = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n && texts.length < 4000; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!/[\p{L}\p{N}]/u.test(n.data) || !seen(el) || el.closest('svg, select, textarea, script, style, noscript, [aria-hidden=true], :disabled, [aria-disabled=true]')) continue;
    if (el.closest('label')?.control?.disabled || fading(el)) continue;
    const s = getComputedStyle(el);
    if (s.backgroundClip === 'text' || s.webkitBackgroundClip === 'text') continue;
    range.selectNodeContents(n);
    const q = [...range.getClientRects()].find((r) => r.width >= 2 && r.height >= 2);
    if (!q) continue;
    const size = r1(px(s.fontSize)), weight = px(s.fontWeight), moving = el.getAnimations({ subtree: false }).some((a) => a.playState === 'running');
    const [r, g, b, a] = col(s.webkitTextFillColor);
    texts.push({ sel: sel(el), region: regionOf(el), widget: mark(el), classes: classes(el), text: say(n.data, 40), size, weight, large: LARGE(size, weight), colour: [r, g, b, Math.round(a * opacity(el) * 100) / 100], at: moving ? null : shows(el, q), grounds: grounds(el) });
  }

  return {
    url: location.href, title: say(document.title, 80), width: vw,
    zoomHeld: /maximum-scale\s*=\s*1(\.0+)?\s*(,|$)|user-scalable\s*=\s*(no|0)/.test(document.querySelector('meta[name=viewport]')?.content || ''),
    lists: [...new Set([...document.querySelectorAll('[class]')].slice(0, 6000).map(classes).filter(Boolean))], ids: [...document.querySelectorAll('[id]')].map((e) => e.id).filter(Boolean),
    controls: items, rows, offsets, labels, nested, heads, tables, texts,
    links: [...document.querySelectorAll('a[href]')].filter((a) => a.origin === location.origin).map((a) => ({ to: a.pathname + a.search, text: say(a.innerText || a.getAttribute('aria-label'), 40), download: a.hasAttribute('download') })),
  };
}
