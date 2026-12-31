// Runs inside the page through page.evaluate. It must stay self-contained:
// no imports and no references to anything outside this function.
//
// The page's text and images, read once:
// - section-density: words per section, words on the first screen, lines per
//   paragraph, against the system file's density targets (warning). Without
//   targets it reports nothing: no source gives a number of its own.
// - repeated-copy: the same or nearly the same sentence in two sections or more.
// - placeholder-text, writing-pattern: the patterns passed in opts, each
//   with its source; writing patterns from the project's voice list too.
// - image-broken, image-scale, image-aspect.
// Text is read whole here, but no text enters a fingerprint: keys hold the
// check, a pattern's id and selectors only.

export async function content(opts) {
  const want = new Set(opts.checks || []);
  const system = opts.system || null;
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const sy = window.scrollY;
  const dpr = window.devicePixelRatio || 1;
  const issues = [];
  const r2 = (v) => Math.round(v * 100) / 100;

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
  const P = (q) => [r2(q.left + window.scrollX), r2(q.top + sy), r2(q.width), r2(q.height)];
  const El = (el) => ({ sel: sel(el), label: label(el), ...(opening(el) ? { text: opening(el) } : {}), rect: P(el.getBoundingClientRect()) });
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
  const styles = new Map();
  const style = (el) => { let s = styles.get(el); if (!s) styles.set(el, (s = getComputedStyle(el))); return s; };
  const shown = (el) => {
    const s = style(el);
    return s.display !== 'none' && s.visibility === 'visible' && parseFloat(s.opacity) > 0 && el.getClientRects().length > 0 && !el.closest('[aria-hidden="true"]');
  };
  const quote = (t, n = 60) => { t = t.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const plural = (n, w, ws = w + 's') => `${n} ${n === 1 ? w : ws}`;

  // Blocks: the nearest ancestor of each text node that is not inline. The
  // insides of drawn content, and hidden text, are left out.
  const GRAPHIC = 'svg, canvas, video, picture, iframe, object, embed, math, audio, [role="img"]';
  const blocks = new Map();   // block element -> { text, words, fold }
  const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (/^(script|style|noscript|template|textarea|option)$/i.test(n.parentNode?.localName ?? '') || !n.data.trim() ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n; (n = walker.nextNode());) {
    const parent = n.parentElement;
    if (!parent || parent.closest(GRAPHIC) || !shown(parent)) continue;
    let b = parent;
    while (b !== document.body && /^(inline|contents)$/.test(style(b).display)) b = b.parentElement;
    let rec = blocks.get(b);
    if (!rec) blocks.set(b, (rec = { text: '', words: 0, fold: 0 }));
    rec.text += n.data;
    const words = (n.data.match(WORD) || []).length;
    rec.words += words;
    if (words) {
      const range = document.createRange();
      range.selectNodeContents(n);
      const box = range.getBoundingClientRect();
      if (box.height && box.top + sy < vh) rec.fold += words;
    }
  }

  // Sections: cut at landmarks, and at headings inside a landmark. A
  // section is named by its heading, or by its landmark where no heading
  // comes before the text.
  const LANDMARK = 'main, section, article, aside, nav, header, footer, form, [role="region"], [role="main"], [role="complementary"], [role="navigation"], [role="banner"], [role="contentinfo"]';
  const HEADING = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
  const order = new Map();
  let k = 0;
  for (const el of document.body.querySelectorAll('*')) order.set(el, k++);
  const headings = [...document.body.querySelectorAll(HEADING)].filter(shown);
  const sectionOf = (b) => {
    const land = b.closest(LANDMARK) || document.body;
    let anchor = land;
    for (const h of headings) {
      if (order.get(h) > order.get(b)) break;
      if ((h.closest(LANDMARK) || document.body) === land) anchor = h;
    }
    return anchor;
  };
  const sections = new Map();   // anchor -> { blocks, words, fold }
  for (const [b, rec] of blocks) {
    const a = sectionOf(b);
    let s = sections.get(a);
    if (!s) sections.set(a, (s = { blocks: [], words: 0, fold: 0 }));
    s.blocks.push(b); s.words += rec.words; s.fold += rec.fold;
  }
  const lines = (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const tops = new Set();
    for (const q of range.getClientRects()) if (q.width > 1 && q.height > 1) tops.add(Math.round(q.top));
    return tops.size;
  };

  if (want.has('section-density') && system?.density) {
    const t = system.density;
    const paras = [...blocks.keys()].filter((b) => b.localName === 'p' && live(b, 'section-density'));
    const longest = paras.map((p) => ({ p, n: lines(p) })).sort((a, b) => b.n - a.n);
    const all = [...sections].filter(([a]) => live(a, 'section-density'));
    for (const [a, s] of all) if (t.wordsPerSection && s.words > t.wordsPerSection) {
      report('section-density', 'warning', `words|${sel(a)}`, [a], `This section holds ${s.words} words; the system's density target is at most ${t.wordsPerSection} a section (WRT-02, NAV-05).`);
    }
    if (t.linesPerParagraph) for (const { p, n } of longest) if (n > t.linesPerParagraph) {
      report('section-density', 'warning', `lines|${sel(p)}`, [p], `This paragraph runs to ${n} lines at this width; the system's density target is at most ${t.linesPerParagraph}.`);
    }
    const fold = all.reduce((v, [, s]) => v + s.fold, 0);
    if (t.wordsAboveFold && fold > t.wordsAboveFold && live(document.body, 'section-density')) {
      const top = all.filter(([, s]) => s.fold).sort((x, y) => y[1].fold - x[1].fold).map(([a]) => a);
      report('section-density', 'warning', 'fold', top, `The first screen holds ${fold} words at ${vw} px; the system's density target is at most ${t.wordsAboveFold}.`);
    }
  }

  // The same sentence said in two sections or more (WRT-02: say each thing
  // once). Sentences of 8 words or more, compared as their words; nearly the
  // same when 80% of their three-word runs are shared.
  if (want.has('repeated-copy')) {
    const sents = [];
    for (const [b, rec] of blocks) {
      if (!live(b, 'repeated-copy')) continue;
      for (const raw of rec.text.split(/(?<=[.!?])\s+/)) {
        const words = (raw.toLowerCase().match(WORD) || []);
        if (words.length < 8) continue;
        const runs = new Set();
        for (let i = 0; i + 2 < words.length; i++) runs.add(words.slice(i, i + 3).join(' '));
        sents.push({ b, sec: sectionOf(b), key: words.join(' '), runs, raw });
        if (sents.length >= 2000) break;
      }
    }
    const near = (x, y) => {
      if (x.key === y.key) return true;
      let shared = 0;
      for (const r of x.runs) if (y.runs.has(r)) shared++;
      return shared / (x.runs.size + y.runs.size - shared) >= 0.8;
    };
    const done = new Set();
    for (let i = 0; i < sents.length; i++) {
      if (done.has(i)) continue;
      const group = [i];
      for (let j = i + 1; j < sents.length; j++) if (!done.has(j) && near(sents[i], sents[j])) group.push(j);
      const secs = new Set(group.map((g) => sents[g].sec));
      if (secs.size < 2) continue;
      for (const g of group) done.add(g);
      const els = [...new Set(group.map((g) => sents[g].b))];
      report('repeated-copy', 'warning', [...new Set(els.map(sel))].sort().join(','), els,
        `${secs.size} sections say ${group.every((g) => sents[g].key === sents[i].key) ? 'the same sentence' : 'nearly the same sentence'}: "${quote(sents[i].raw)}" (WRT-02: say each thing once).`, group.length);
    }
  }

  // Each pattern carries its source; the page only matches. A pattern's
  // finding names the blocks it is found in and counts its sentences.
  const match = (check, list, severityOf) => {
    for (const p of list) {
      const els = [];
      let n = 0, first = '';
      // Capitals across more than one line: set as capitals, or written so.
      if (p.caps) {
        for (const [b, rec] of blocks) {
          // A script with one case has no capitals: a few Latin letters in a Chinese sentence are not a text in them.
          const letters = (rec.text.match(/\p{L}/gu) || []).length, cased = (rec.text.match(/[\p{Lu}\p{Ll}]/gu) || []).length;
          if (cased < 12 || cased < letters / 2 || !live(b, check)) continue;
          if (style(b).textTransform !== 'uppercase' && /\p{Ll}/u.test(rec.text)) continue;
          if (lines(b) < 2) continue;
          els.push(b); n++; first ||= rec.text;
        }
        if (els.length) report(check, severityOf(p), p.id, els, `${p.what}: ${plural(n, 'block')}, first "${quote(first)}". ${p.why}`, n);
        continue;
      }
      const re = new RegExp(p.re, p.flags || 'iu');
      // A whole-element pattern (a label that is all placeholder) is matched
      // against each element of its kind; the others, sentence by sentence.
      if (p.whole) for (const el of document.body.querySelectorAll(p.whole)) {
        const t = (el.getAttribute('aria-label') || el.textContent || el.value || '').replace(/\s+/g, ' ').trim();
        if (!t || !shown(el) || !live(el, check) || !re.test(t)) continue;
        els.push(el); n++; first ||= t;
      }
      else for (const [b, rec] of blocks) {
        if (!live(b, check)) continue;
        const hits = rec.text.split(/(?<=[.!?])\s+/).filter((x) => re.test(x));
        if (!hits.length) continue;
        els.push(b); n += hits.length; first ||= hits[0];
      }
      if (els.length) report(check, severityOf(p), p.id, els, `${p.what}: ${plural(n, p.whole ? 'element' : 'sentence')}, first "${quote(first)}". ${p.why}`, n);
    }
  };
  if (want.has('placeholder-text')) match('placeholder-text', opts.placeholders || [], () => 'warning');
  if (want.has('writing-pattern')) {
    match('writing-pattern', opts.patterns || [], () => 'info');
    const voice = (system?.voice?.avoid || []).map((v, i) => ({ id: `voice|${typeof v === 'string' ? v : v.pattern}`, re: typeof v === 'string' ? v : v.pattern, flags: 'iu', what: `The system's voice list avoids "${typeof v === 'string' ? v : v.pattern}"`, why: (typeof v === 'object' && v.why) || 'The project declared it (WRT-01).' }));
    match('writing-pattern', voice, () => 'warning');
  }

  // image-broken: loaded and drew nothing. image-aspect: drawn out of its
  // own proportions (SHP-11). image-scale: drawn at more device pixels than
  // it has, so it is enlarged and soft. Vector images are left out.
  const imgs = [...document.images].filter((im) => shown(im) && (im.currentSrc || im.getAttribute('src')));
  const vector = (src) => /^data:image\/svg|\.svg(\?|#|$)/i.test(src);
  const pixels = async (src) => {
    const probe = new Image();
    probe.src = src;
    try { await probe.decode(); } catch { return null; }
    return { w: probe.naturalWidth, h: probe.naturalHeight };
  };
  // The box around a turned picture has other proportions than the picture, so
  // its own two sides are measured through the transforms that turn it. Null
  // when nothing turns it, or when a 3D transform leaves no single scale.
  const turned = (el) => {
    let m = new DOMMatrix();
    for (let e = el; e; e = e.parentElement) {
      const s = style(e), own = new DOMMatrix();
      if (s.rotate && s.rotate !== 'none') { const a = s.rotate.split(' '); if (a.length > 1) return null; own.rotateSelf(parseFloat(a[0])); }
      if (s.scale && s.scale !== 'none') own.scaleSelf(...s.scale.split(' ').map(Number));
      if (s.transform !== 'none') own.multiplySelf(new DOMMatrix(s.transform));
      m = own.multiply(m);
    }
    if (!m.is2D || (Math.abs(m.b) < 1e-3 && Math.abs(m.c) < 1e-3)) return null;
    return [Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)];
  };
  for (const im of imgs) {
    const src = im.currentSrc || im.src;
    if (!im.complete) continue;   // not loaded yet (lazy, below the screen): nothing to judge
    if (im.naturalWidth === 0) {
      if (want.has('image-broken') && live(im, 'image-broken')) report('image-broken', 'error', sel(im), [im], `This image drew nothing: ${quote(src.split(/[?#]/)[0].split('/').pop() || src, 40)} gave no picture (a missing file, or one that is not an image).`);
      continue;
    }
    if (vector(src)) continue;
    const s = style(im), q = im.getBoundingClientRect();
    const bw = parseFloat(s.borderLeftWidth) + parseFloat(s.borderRightWidth) + parseFloat(s.paddingLeft) + parseFloat(s.paddingRight);
    const bh = parseFloat(s.borderTopWidth) + parseFloat(s.borderBottomWidth) + parseFloat(s.paddingTop) + parseFloat(s.paddingBottom);
    const turn = turned(im);
    const cw = turn ? (im.offsetWidth - bw) * turn[0] : q.width - bw, ch = turn ? (im.offsetHeight - bh) * turn[1] : q.height - bh;
    if (cw < 8 || ch < 8) continue;
    const fit = s.objectFit;
    if (want.has('image-aspect') && fit === 'fill' && live(im, 'image-aspect')) {
      const drift = (cw / ch) / (im.naturalWidth / im.naturalHeight);
      if (Math.abs(drift - 1) > 0.02) report('image-aspect', 'warning', sel(im), [im], `This image is drawn ${Math.round(cw)} × ${Math.round(ch)} px from a picture of ${im.naturalWidth} × ${im.naturalHeight}: stretched ${drift > 1 ? 'wide' : 'tall'} by ${Math.round(Math.abs(drift - 1) * 100)}%. Keep its proportions and crop instead (object-fit: cover) (SHP-11).`);
    }
    if (want.has('image-scale') && live(im, 'image-scale')) {
      const px = await pixels(src);
      if (!px?.w) continue;
      const sx = (cw * dpr) / px.w, sy2 = (ch * dpr) / px.h;
      const scale = fit === 'contain' ? Math.min(sx, sy2) : fit === 'cover' ? Math.max(sx, sy2) : fit === 'none' ? dpr * (im.naturalWidth / px.w) : fit === 'scale-down' ? Math.min(1, Math.min(sx, sy2)) : Math.max(sx, sy2);
      if (scale > 1.1) report('image-scale', 'warning', sel(im), [im], `This image has ${px.w} × ${px.h} pixels and is drawn across ${Math.round(cw * dpr)} × ${Math.round(ch * dpr)} device pixels: enlarged ${Math.round(scale * 100) / 100} times, so it is soft. Give it a source with at least as many pixels as it is drawn with (srcset).`);
    }
  }

  return { issues };
}

// The element that has focus, for the focus-visible check (inspect.js):
// where it is, the area to compare around it, and whether it is a text
// field, whose caret WCAG counts as its indicator.
export function focused(pad) {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  // Selector, label and opening as in content() and collect.js, so findings merge.
  const sel = (e) => {
    if (e.id && /^[A-Za-z][\w-]*$/.test(e.id) && document.querySelectorAll('#' + e.id).length === 1) return '#' + e.id;
    if (e === document.documentElement) return 'html';
    if (e === document.body) return 'body';
    const p = e.parentElement, tag = e.localName;
    let part = tag;
    if (p) {
      const same = [...p.children].filter((c) => c.localName === tag);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(e) + 1})`;
    }
    return (p ? sel(p) + ' > ' : '') + part;
  };
  let text = (el.getAttribute('aria-label') || el.getAttribute('alt') || el.textContent || el.value || '').replace(/\s+/g, ' ').trim();
  if (text.length > 60) text = text.slice(0, 59) + '…';
  const at = el.getBoundingClientRect();
  const r2 = (v) => Math.round(v * 100) / 100;
  const element = { sel: sel(el), label: el.localName + (el.classList[0] ? '.' + el.classList[0] : ''), ...(text ? { text } : {}), rect: [r2(at.left + window.scrollX), r2(at.top + window.scrollY), r2(at.width), r2(at.height)] };
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const q = el.getBoundingClientRect();
  if (!q.width || !q.height || q.bottom <= 0 || q.right <= 0 || q.top >= vh || q.left >= vw) return { element, offscreen: true };
  let box = { l: q.left, t: q.top, r: q.right, b: q.bottom };
  // Wrappers that hug the element (within 16 px on every side) may carry
  // its indicator (:focus-within), so the area takes them in.
  for (let a = el.parentElement, i = 0; a && a !== document.body && i < 3; a = a.parentElement, i++) {
    const p = a.getBoundingClientRect();
    if (q.left - p.left > 16 || q.top - p.top > 16 || p.right - q.right > 16 || p.bottom - q.bottom > 16) break;
    box = { l: Math.min(box.l, p.left), t: Math.min(box.t, p.top), r: Math.max(box.r, p.right), b: Math.max(box.b, p.bottom) };
  }
  const x = Math.max(0, Math.floor(box.l - pad)), y = Math.max(0, Math.floor(box.t - pad));
  // In page coordinates, as the other passes' screenshots take them.
  const clip = { x: x + window.scrollX, y: y + window.scrollY, width: Math.min(vw, Math.ceil(box.r + pad)) - x, height: Math.min(vh, Math.ceil(box.b + pad)) - y };
  // A picture of the screen is measured from what is in sight, which on a phone lies further down in a page wider than it.
  const vv = window.visualViewport, left = clip.x - vv.pageLeft, top = clip.y - vv.pageTop;
  const view = { x: Math.max(0, left), y: Math.max(0, top) };
  view.width = Math.min(vv.width, left + clip.width) - view.x;
  view.height = Math.min(vv.height, top + clip.height) - view.y;
  // The perimeter is the minimum bounding box's, and a link that wraps is
  // measured as if on one line (WCAG 2.2, "minimum bounding box").
  const parts = [...el.getClientRects()].filter((x) => x.width && x.height);
  const bounds = parts.length > 1 ? { w: parts.reduce((v, x) => v + x.width, 0), h: Math.max(...parts.map((x) => x.height)) } : { w: q.width, h: q.height };
  // An outline left at style auto is the browser's own indicator. The corner
  // radius enters WCAG's perimeter of a rounded rectangle.
  const cs = getComputedStyle(el), ua = cs.outlineStyle === 'auto';
  const rv = cs.borderTopLeftRadius.split(' ')[0];
  bounds.r = Math.min(rv.endsWith('%') ? parseFloat(rv) / 100 * Math.min(q.width, q.height) : parseFloat(rv) || 0, bounds.w / 2, bounds.h / 2);
  const typing = el.matches('input:not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=image]), textarea, [contenteditable=""], [contenteditable="true"]');
  const ring = cs.outlineStyle !== 'none' ? `outline ${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor}` : cs.boxShadow !== 'none' ? `box-shadow ${cs.boxShadow}` : `border-color ${cs.borderTopColor}`;
  return { element, view, typing, box: bounds, ua, ring };
}
