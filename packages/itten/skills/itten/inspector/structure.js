// Runs inside the page through page.evaluate. It must stay self-contained:
// no imports and no references to anything outside this function.
//
// Structure against what the page and the project's system file declare:
// heading-order (the levels the page gives its headings), group-ratio
// (spacing.groupRatioMin), grid (grid.breakpoints), undeclared-colour and
// accent-share (colour.roles). Each check without its declaration in the
// system file reports nothing: the values are the project's, never Itten's.

export async function structure(opts) {
  const want = new Set(opts.checks || []);
  const system = opts.system || null;
  const sx = window.scrollX, sy = window.scrollY;
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const issues = [];
  const r1 = (v) => Math.round(v * 10) / 10;
  const r2 = (v) => Math.round(v * 100) / 100;
  const pct = (v) => Math.round(v * 100);

  // Selectors, labels and openings, as collect.js makes them, so findings merge.
  const selCache = new Map();
  const sel = (el) => {
    if (selCache.has(el)) return selCache.get(el);
    let s;
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && document.querySelectorAll('#' + el.id).length === 1) s = '#' + el.id;
    else if (el === document.documentElement) s = 'html';
    else if (el === document.body) s = 'body';
    else {
      const p = el.parentElement, tag = el.localName;
      let part = tag;
      if (p) {
        const same = [...p.children].filter((c) => c.localName === tag);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(el) + 1})`;
      }
      s = (p ? sel(p) + ' > ' : '') + part;
    }
    selCache.set(el, s);
    return s;
  };
  const label = (el) => el.localName + (el.classList && el.classList[0] ? '.' + el.classList[0] : '');
  const opening = (el) => {
    let t = (el.getAttribute?.('aria-label') || el.getAttribute?.('alt') || '').trim();
    if (!t) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (/^(script|style|noscript|template)$/i.test(n.parentNode?.localName ?? '') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
      for (let n; (n = w.nextNode()) && t.length < 80;) t += ' ' + n.data;
    }
    t = t.replace(/\s+/g, ' ').trim();
    return t.length > 60 ? t.slice(0, 59) + '…' : t;
  };
  const P = (q) => [r2(q.left + sx), r2(q.top + sy), r2(q.width), r2(q.height)];
  const El = (el) => ({ sel: sel(el), label: label(el), ...(opening(el) ? { text: opening(el) } : {}), rect: P(el.getBoundingClientRect()) });
  // data-itten-ignore, as in collect.js and typography.js.
  const live = (el, check) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (!e.hasAttribute('data-itten-ignore') || (e !== el && !e.hasAttribute('data-itten-ignore-subtree'))) continue;
      const v = e.getAttribute('data-itten-ignore').split(/\s+/);
      if (v.includes(check) || v.includes('all')) return false;
    }
    return true;
  };
  const report = (check, severity, key, els, message, count = 1) => issues.push({
    check, severity, key, message, count, elements: els.slice(0, 8).map(El), marks: [], crop: 'union',
  });

  // The insides of drawn content are opaque, as in collect.js.
  const GRAPHIC = 'svg, canvas, img, video, picture, iframe, object, embed, math, audio, [role="img"]';
  const styles = new Map();
  const style = (el) => { let s = styles.get(el); if (!s) styles.set(el, (s = getComputedStyle(el))); return s; };
  const shown = (el) => {
    const s = style(el);
    return s.display !== 'none' && s.visibility === 'visible' && parseFloat(s.opacity) > 0 && el.getClientRects().length > 0 && !el.closest('[aria-hidden="true"]');
  };
  const all = [...document.body.querySelectorAll('*')].filter((el) => !/^(script|style|template|noscript|head|meta|link)$/.test(el.localName));

  // ---------------------------------------------------------- heading-order
  // A heading drawn larger than the nearest heading of a higher level before
  // it, or as large and heavier: its level and its look disagree on where it
  // ranks (ACC-02, TYP-06).
  if (want.has('heading-order')) {
    const level = (el) => (el.getAttribute('role') === 'heading' ? Number(el.getAttribute('aria-level')) || 2 : Number(el.localName[1]));
    const seen = [];
    for (const el of document.body.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')) {
      if (!shown(el) || !(el.innerText || '').trim() || el.closest(GRAPHIC)) continue;
      const s = style(el);
      const h = { el, level: level(el), size: parseFloat(s.fontSize), weight: parseFloat(s.fontWeight) || 400 };
      const above = [...seen].reverse().find((p) => p.level < h.level);
      seen.push(h);
      if (!above || !live(el, 'heading-order')) continue;
      const tag = (x) => (x.el.getAttribute('role') === 'heading' ? `level-${x.level} heading` : x.el.localName);
      if (h.size > above.size + 0.5) {
        report('heading-order', 'warning', sel(el), [el, above.el], `This ${tag(h)} is set at ${r1(h.size)} px, larger than the ${tag(above)} before it at ${r1(above.size)} px. Its level ranks it below that heading: set it from a smaller step, or give it the level its size shows.`);
      } else if (Math.abs(h.size - above.size) <= 0.5 && h.weight > above.weight) {
        report('heading-order', 'warning', sel(el), [el, above.el], `This ${tag(h)} is as large as the ${tag(above)} before it (${r1(h.size)} px) and heavier (${h.weight} against ${above.weight}). Its level ranks it below that heading: set it lighter or smaller, or give it the level its weight shows.`);
      }
    }
  }

  // ------------------------------------------------------------ group-ratio
  // Siblings of one kind (the same tag and first class), stacked one under
  // the other, each a group of two or more blocks stacked inside it: the gap
  // between two of them is at least groupRatioMin times the largest gap
  // between the blocks inside either (LAY-06, CRF-02). Groups side by side are
  // not judged here. One finding per parent, on its worst pair.
  const ratio = system?.spacing?.groupRatioMin;
  if (want.has('group-ratio') && typeof ratio === 'number') {
    const BLOCK = /^(block|flex|grid|table|list-item|flow-root)$/;
    const flow = (el) => [...el.children].filter((c) => shown(c) && BLOCK.test(style(c).display) && !/^(absolute|fixed)$/.test(style(c).position) && style(c).float === 'none');
    const inside = (el) => {
      const ks = flow(el).map((c) => c.getBoundingClientRect());
      if (ks.length < 2) return null;
      let max = 0;
      for (let i = 1; i < ks.length; i++) {
        if (ks[i].top < ks[i - 1].bottom - 0.5) return null;
        max = Math.max(max, ks[i].top - ks[i - 1].bottom);
      }
      return max;
    };
    const kind = (el) => el.localName + '.' + (el.classList[0] ?? '');
    for (const parent of [document.body, ...all]) {
      if (parent.closest(GRAPHIC) || !shown(parent)) continue;
      const kids = flow(parent);
      if (kids.length < 2) continue;
      let worst = null, n = 0;
      for (let i = 1; i < kids.length; i++) {
        const a = kids[i - 1], b = kids[i];
        if (kind(a) !== kind(b) || !live(a, 'group-ratio') || !live(b, 'group-ratio')) continue;
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        if (rb.top < ra.bottom - 0.5) continue;
        const ia = inside(a), ib = inside(b);
        if (ia === null || ib === null) continue;
        const within = Math.max(ia, ib);
        // Under 4 px inside, the blocks read as one: there is no inner gap to compare with.
        if (within < 4) continue;
        const between = rb.top - ra.bottom;
        if (between + 0.5 >= ratio * within) continue;
        n++;
        const x = between / within;
        if (!worst || x < worst.x) worst = { a, b, between, within, x, i };
      }
      if (!worst) continue;
      const k = kids.filter((c) => kind(c) === kind(worst.a)).length;
      report('group-ratio', 'warning', sel(parent), [worst.a, worst.b], `${n === 1 && k === 2 ? 'Its two' : n === 1 ? `Two of its ${k}` : `${n + 1} or more of its ${k}`} ${kind(worst.a).replace(/\.$/, '')} groups sit ${r1(worst.between)} px apart, and the largest gap inside them is ${r1(worst.within)} px: ${r1(worst.x)}×, under the system's ${ratio}× (spacing.groupRatioMin). Space between groups must exceed the space within them.`, n);
    }
  }

  // ------------------------------------------------------------------- grid
  // The breakpoint of grid.breakpoints that holds at this width (the largest
  // minWidth at or under it). Text and controls keep its margin from the
  // screen's sides; a line of text is no wider than its maxWidth; blocks set
  // side by side as columns (each at least 120 px and 15% of their row) are
  // no more than its columns, and sit its gutter apart (LAY-07, LAY-09).
  const bps = system?.grid?.breakpoints;
  if (want.has('grid') && Array.isArray(bps) && bps.length) {
    const bp = bps.filter((b) => (b.minWidth ?? 0) <= vw).sort((a, b) => (b.minWidth ?? 0) - (a.minWidth ?? 0))[0];
    if (bp) {
      const from = `grid.breakpoints, from ${bp.minWidth ?? 0} px`;
      const range = document.createRange();
      // The box of an element's own text: its lines, not its padding.
      const ink = (el) => {
        range.selectNodeContents(el);
        const qs = [...range.getClientRects()].filter((q) => q.width > 0 && q.height > 0);
        if (!qs.length) return null;
        return { left: Math.min(...qs.map((q) => q.left)), right: Math.max(...qs.map((q) => q.right)), top: Math.min(...qs.map((q) => q.top)), bottom: Math.max(...qs.map((q) => q.bottom)) };
      };
      // Text blocks (every child inline, some text), as in typography.js, and
      // controls that are not inline: a link inside a paragraph is the paragraph's.
      const CONTROL = 'a, button, input, select, textarea, [role="button"], [role="link"]';
      const inlineOnly = (el) => [...el.children].every((c) => /^(inline|contents|none)$/.test(style(c).display) || c.localName === 'br');
      const leaves = all.filter((el) => {
        if (el.closest(GRAPHIC) || /^(inline|contents)$/.test(style(el).display) || !shown(el)) return false;
        return el.matches(CONTROL) || (inlineOnly(el) && !!(el.textContent || '').trim());
      });
      if (typeof bp.margin === 'number') {
        for (const el of leaves) {
          if (!live(el, 'grid')) continue;
          // The content box, not the ink: hanging punctuation (CRF-24) and an
          // optical margin (CRF-25) put ink outside the edge on purpose.
          const r = el.getBoundingClientRect(), cs = style(el);
          const q = { left: r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft), right: r.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight), bottom: r.bottom };
          // Off the screen (a drawer), or past its right edge (overflow's), is not judged here.
          if (q.right <= 0 || q.left >= vw || q.right > vw + 0.5 || q.bottom <= 0) continue;
          const left = q.left, right = vw - q.right;
          if (left + 0.5 < bp.margin && left >= 0) report('grid', 'warning', 'margin|' + sel(el), [el], `Its text box starts ${r1(left)} px from the screen's left edge; the grid's margin at this width is ${bp.margin} px (${from}).`);
          else if (right + 0.5 < bp.margin && right >= 0) report('grid', 'warning', 'margin|' + sel(el), [el], `Its text box ends ${r1(right)} px from the screen's right edge; the grid's margin at this width is ${bp.margin} px (${from}).`);
        }
      }
      if (typeof bp.maxWidth === 'number') {
        for (const el of leaves) {
          if (el.matches(CONTROL) || !live(el, 'grid')) continue;
          const q = ink(el);
          if (q && q.right - q.left > bp.maxWidth + 0.5) report('grid', 'warning', 'maxWidth|' + sel(el), [el], `Its lines run ${r1(q.right - q.left)} px wide; the grid's column is at most ${bp.maxWidth} px at this width (${from}).`);
        }
      }
      if (typeof bp.columns === 'number' || typeof bp.gutter === 'number') {
        for (const box of all) {
          if (box.closest(GRAPHIC) || !shown(box) || !/(flex|grid)$/.test(style(box).display) || !live(box, 'grid')) continue;
          const bw = box.getBoundingClientRect().width;
          const cols = [...box.children].filter((c) => shown(c) && !/^(absolute|fixed)$/.test(style(c).position)).map((c) => ({ c, q: c.getBoundingClientRect() }))
            .filter(({ q }) => q.width >= Math.max(120, bw * 0.15));
          if (cols.length < 2) continue;
          const top = Math.min(...cols.map(({ q }) => q.top));
          const row = cols.filter(({ q }) => Math.abs(q.top - top) <= 1).sort((a, b) => a.q.left - b.q.left);
          if (row.length < 2) continue;
          if (typeof bp.columns === 'number' && row.length > bp.columns) {
            report('grid', 'warning', 'columns|' + sel(box), row.map(({ c }) => c), `${row.length} columns side by side at this width; the grid has ${bp.columns} here (${from}).`);
          } else if (typeof bp.gutter === 'number') {
            const gaps = row.slice(1).map(({ q }, i) => q.left - row[i].q.right);
            const off = gaps.filter((g) => Math.abs(g - bp.gutter) > 0.5);
            if (off.length) report('grid', 'warning', 'gutter|' + sel(box), row.map(({ c }) => c), `Its columns sit ${[...new Set(off.map(r1))].join(' and ')} px apart; the grid's gutter at this width is ${bp.gutter} px (${from}).`);
          }
        }
      }
    }
  }

  // Colours, parsed through a 1 x 1 canvas so any CSS colour syntax works, as in collect.js.
  const roles = system?.colour?.roles;
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const colCache = new Map();
  const col = (c) => {
    if (!c || c === 'transparent') return null;
    if (colCache.has(c)) return colCache.get(c);
    cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    const v = d[3] === 0 ? null : [d[0], d[1], d[2]];
    colCache.set(c, v); return v;
  };
  const alpha = (c) => { const m = /rgba?\([^)]*[,/]\s*([\d.]+%?)\s*\)/.exec(c); return m ? (m[1].endsWith('%') ? parseFloat(m[1]) / 100 : parseFloat(m[1])) : 1; };
  const hex = (v) => '#' + v.map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  // A role's value in light mode, and its increased-contrast value; within 2 of 255 a channel, as a rounding.
  const declared = roles ? Object.entries(roles).flatMap(([name, r]) => ['light', 'lightMore'].filter((k) => r[k]).map((k) => ({ name, v: col(r[k]) })).filter((d) => d.v)) : [];
  const roleOf = (v) => declared.find((d) => d.v.every((x, i) => Math.abs(x - v[i]) <= 2))?.name ?? null;

  // ------------------------------------------------------ undeclared-colour
  // Every colour the page paints that is none of the system's roles: text,
  // backgrounds, borders and the stops of gradients (COL-06). Judged in light
  // mode. A translucent colour is matched on its red, green and blue. A
  // colour that changes between two frames (a script or an animation moving
  // it) is left out: its value is a moment's, and a finding keyed by it would
  // differ on every run.
  if (want.has('undeclared-colour') && declared.length) {
    const found = new Map();
    const paints = (el) => {
      const s = getComputedStyle(el);
      return [s.color, s.backgroundColor, s.backgroundImage, s.borderTopColor, s.borderRightColor, s.borderBottomColor, s.borderLeftColor].join('|');
    };
    const before = new Map();
    const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    for (const el of [document.documentElement, document.body, ...all]) {
      if (el.closest(GRAPHIC) || !shown(el) || !live(el, 'undeclared-colour')) continue;
      const s = style(el);
      const add = (c, use) => {
        if (alpha(c) === 0) return;
        const v = col(c);
        if (!v || roleOf(v)) return;
        const k = hex(v);
        let f = found.get(k);
        if (!f) found.set(k, (f = { uses: new Map(), els: [] }));
        f.uses.set(use, (f.uses.get(use) ?? 0) + 1);
        if (!f.els.includes(el)) f.els.push(el);
        if (!before.has(el)) before.set(el, paints(el));
      };
      if (ownText(el)) add(s.color, 'text');
      add(s.backgroundColor, 'background');
      for (const side of ['Top', 'Right', 'Bottom', 'Left']) if (parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none') add(s[`border${side}Color`], 'border');
      if (/gradient\(/.test(s.backgroundImage)) for (const m of s.backgroundImage.matchAll(/(rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]*\)|#[0-9a-f]{3,8}\b/gi)) add(m[0], 'gradient');
    }
    if (before.size) {
      const raf = window.__ittenFrames?.raf ?? window.requestAnimationFrame.bind(window);
      // Two frames, or half a second where the page draws no frames at all.
      await new Promise((done) => { raf(() => raf(done)); setTimeout(done, 500); });
      for (const [k, f] of found) {
        f.els = f.els.filter((el) => el.isConnected && paints(el) === before.get(el));
        if (!f.els.length) found.delete(k);
      }
    }
    for (const [k, f] of found) {
      const uses = [...f.uses].map(([u, n]) => `${u === 'gradient' ? 'a gradient stop' : u} on ${n} element${n === 1 ? '' : 's'}`).join(', ');
      report('undeclared-colour', 'warning', k, f.els, `${k} is none of the system's colour roles; it is painted as ${uses}. Use a role, or add this colour to colour.roles with the reference it was measured from.`, f.els.length);
    }
  }

  // ----------------------------------------------------------- accent-share
  // Each role that declares its share of the coloured area: the share of the
  // page its backgrounds paint, read at points on a grid one screen at a
  // time (up to 30 screens), against that share with 5 points of tolerance
  // (COL-09, COL-05). The topmost element with a background at a point
  // paints it. The page is scrolled back to where it was.
  if (want.has('accent-share') && roles && Object.values(roles).some((r) => typeof r?.share === 'number')) {
    const step = Math.max(16, Math.round(vw / 40));
    const bgCache = new Map();
    const bgOf = (el) => {
      if (bgCache.has(el)) return bgCache.get(el);
      const v = alpha(style(el).backgroundColor) > 0 ? col(style(el).backgroundColor) : null;
      bgCache.set(el, v); return v;
    };
    const tally = new Map(), byEl = new Map();
    let points = 0;
    const height = document.documentElement.scrollHeight;
    try {
      for (let top = 0; top < height && top < vh * 30; top += vh) {
        window.scrollTo(sx, top);
        const off = window.scrollY;
        for (let y = top - off + step / 2; y < Math.min(vh, height - off); y += step) {
          for (let x = step / 2; x < vw; x += step) {
            points++;
            const at = document.elementsFromPoint(x, y).find((e) => bgOf(e));
            const role = at ? roleOf(bgOf(at)) : null;
            if (!role) continue;
            tally.set(role, (tally.get(role) ?? 0) + 1);
            const m = byEl.get(role) ?? new Map(); byEl.set(role, m); m.set(at, (m.get(at) ?? 0) + 1);
          }
        }
        if (off < top) break;
      }
    } finally { window.scrollTo(sx, sy); }
    for (const [name, r] of Object.entries(roles)) {
      if (typeof r?.share !== 'number' || !points) continue;
      const share = (tally.get(name) ?? 0) / points;
      if (share <= r.share + 0.05) continue;
      const els = [...(byEl.get(name) ?? new Map())].sort((a, b) => b[1] - a[1]).map(([e]) => e).filter((e) => live(e, 'accent-share'));
      if (!els.length) continue;
      report('accent-share', 'warning', name, els, `The role ${name} paints ${pct(share)}% of the page at this width; the system gives it ${pct(r.share)}% (colour.roles.${name}.share). Keep it for what it marks, or declare the share the work calls for.`);
    }
  }

  return { issues };
}
