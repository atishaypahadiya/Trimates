// Renders report.json as a single static HTML page.

import { groupInfo, place, template } from './group.js';
import { view, findingsOf } from './finding.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const HEADINGS = { error: 'Errors', warning: 'Warnings', info: 'Information' };
const NOTES = {
  error: 'An accessibility floor or a rendering failure. Fix these first.',
  warning: 'A departure from the system or from an up-close rule. Fix it, or log it in docs/itten-overrides.md with a reason.',
  info: 'Worth knowing; not a defect on its own.',
};

const ENGINES = { chromium: 'Chromium', webkit: 'WebKit', firefox: 'Firefox' };
function engineSection(r) {
  const e = r.engines;
  if (!e) return '';
  const ran = Object.keys(e.browsers);
  const notRun = Object.entries(e.notRun).map(([n, why]) => `${ENGINES[n]} was not run: ${esc(why)}.`).join(' ');
  const cell = (d, n) => {
    if (d.render && d.render[n]) return d.render[n];
    return d.found[n] ? 'found' : 'not found';
  };
  const rows = e.differences.map((d) => {
    const it = r.issues.find((i) => i.id === d.id);
    return `<tr><td><a href="#${d.id}">${d.id}</a> ${esc(it ? it.title : d.check)}</td>${ran.map((n) => `<td>${esc(cell(d, n))}</td>`).join('')}</tr>`;
  }).join('');
  return `<section>
    <h2>Engines</h2>
    <p>The layout checks ran again in ${ran.filter((n) => n !== 'chromium').map((n) => `${ENGINES[n]} ${esc(e.browsers[n])}`).join(' and ') || 'no other engine'} at ${e.widths.join(', ')} px, light. ${notRun}</p>
    ${e.differences.length ? `<p>Findings that differ between engines at those widths:</p>
    <table><thead><tr><th>Finding</th>${ran.map((n) => `<th>${ENGINES[n]}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>` : '<p>Every engine found the same layout findings.</p>'}
  </section>`;
}

// What this run adds and fixes against the committed baseline.
function baselineSection(r) {
  const b = r.baseline;
  if (!b) return '';
  if (!b.found) return `<section><h2>Against the baseline</h2><p><code>${esc(b.file)}</code> has no entry for <code>${esc(b.page)}</code>, so every finding below is counted as it stands. Write one with <code>--write-baseline</code>.</p></section>`;
  const link = (id) => {
    const it = r.issues.find((i) => i.id === id);
    const where = it.elements[0]?.sel ?? it.resources?.[0];
    return `<li><a href="#${id}">${id}</a> ${esc(it.title)}, ${esc(it.severity)}${where ? `: <code>${esc(where)}</code>` : ''}</li>`;
  };
  const list = (title, items) => items.length ? `<h3>${title}</h3><ul>${items.join('')}</ul>` : '';
  return `<section>
    <h2>Against the baseline</h2>
    <p>Compared with <code>${esc(b.file)}</code>, written ${esc(b.date.slice(0, 10))}: ${plural(b.new.length, 'new finding')}, ${b.fixed.length} fixed${b.worse.length ? `, ${b.worse.length} more severe` : ''}${b.better.length ? `, ${b.better.length} less severe` : ''}.${b.sameWidths ? '' : ` The baseline was taken at ${esc(b.widths)} px and this run at ${esc(r.sweep.widths)} px, so some differences come from the widths.`}</p>
    ${list('New', b.new.map(link))}
    ${list('More severe', b.worse.map((w) => link(w.id).replace('</li>', ` (was ${esc(w.was)})</li>`)))}
    ${list('Fixed', b.fixed.map((f) => `<li>${esc(f.message.split('. ')[0])}, ${esc(f.severity)}${f.elements[0] ? `: <code>${esc(f.elements[0])}</code>` : ''}</li>`))}
  </section>`;
}

function motionSection(r) {
  const m = r.motion;
  if (!m) return '';
  const what = (k) => ({ idle: 'idle, after load', hover: 'hovering', focus: 'tabbing', click: 'clicking', html: 'scrolling the page' })[k] ?? 'scrolling ' + k;
  const cpu = m.cpu;
  const speed = (rate) => rate === 'reference' ? `${cpu?.rate ?? ''}× slower` : 'Full';
  const rows = Object.entries(m.frames).flatMap(([k, byRate]) => Object.entries(byRate).map(([rate, f], i) => `<tr><td>${i ? '' : esc(what(k))}</td><td>${esc(speed(rate))}</td><td class="n">${f.frames}</td><td class="n">${f.p50}</td><td class="n">${f.p95}</td><td class="n">${f.long ?? ''}</td><td class="n">${f.long ? f.longest : ''}</td></tr>`)).join('');
  const ix = m.interactions || {};
  const cpuLine = !cpu ? '' : cpu.rate > 1
    ? ` This machine's benchmark index is ${cpu.index}; for the second pass the CPU was slowed ${cpu.rate}× to ${cpu.slowedIndex}, against a reference device of ${cpu.reference}${cpu.corrected ? ' (the rate was corrected once after measuring)' : ''}.`
    : ` This machine's benchmark index is ${cpu.index}, at or below the reference device's ${cpu.reference}, so the CPU was not slowed and one pass stands for both.`;
  return `<section>
    <h2>Motion</h2>
    <p>Recorded at ${m.width} px, after hovering ${ix.hovered ?? 0} elements, tabbing to ${ix.focused ?? 0} and clicking ${ix.clicked ?? 0}: ${m.animations} animations and transitions. Durations in use: ${m.durations.length ? esc(m.durations.join(', ')) + ' ms' : 'none'}. Easings: ${m.easings.length ? m.easings.map((e) => `<code>${esc(e)}</code>`).join(', ') : 'none'}. ${cpuLine} Frame times below are in ms; at 60 Hz a frame has 16.7 ms. Long frames are the long animation frames Chromium reports, those over 50 ms${m.longAnimationFrames === false ? '; this browser does not report them, so none were judged' : ''}.</p>
    ${rows ? `<table><thead><tr><th>Frames while</th><th>CPU</th><th class="n">Frames</th><th class="n">Median</th><th class="n">95th</th><th class="n">Long frames</th><th class="n">Longest</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
  </section>`;
}

// Moving tiles (the contrast pass, 16 px): the most in any one pass, and the
// most of them over nothing that should move. A report from before the
// counts gives its regions' area instead.
export function movingTiles(r) {
  let most = null;
  for (const d of r.drawing ?? []) {
    const tiles = d.tiles ?? Math.round(d.regions.reduce((n, [, , w, h]) => n + w * h, 0) / 256);
    if (!most || tiles > most.tiles) most = { tiles, at: d.at };
  }
  return { tiles: most?.tiles ?? 0, at: most?.at ?? null, unexplained: Math.max(0, ...(r.drawing ?? []).map((d) => d.unexplained ?? 0)), passes: (r.drawing ?? []).length };
}

const movingText = (r) => {
  const m = movingTiles(r);
  if (!m.tiles) return 'Moving background: no pixels behind the text changed between the contrast pass\'s two frames.';
  return `Moving background: ${m.tiles} tiles of 16 px changed between the contrast pass's two frames (the most at one width: ${esc(m.at)}), so contrast findings over them do not fail parity. ${m.unexplained ? `${m.unexplained} of them are over nothing that should move (no running animation, canvas, video, iframe or image): check why.` : 'All of them are over a running animation, canvas, video, iframe or image.'}`;
};

export function renderHtml(r) {
  r = { ...r, findings: undefined, issues: findingsOf(r) };   // finding/1, or a report from before it
  const checks = Object.entries(r.summary.byCheck).filter(([, c]) => c.error + c.warning + c.info);
  const table = checks.length ? `
    <table>
      <thead><tr><th>Check</th><th class="n">Errors</th><th class="n">Warnings</th><th class="n">Info</th></tr></thead>
      <tbody>${checks.map(([id, c]) => `<tr><td><code>${id}</code></td><td class="n">${c.error || ''}</td><td class="n">${c.warning || ''}</td><td class="n">${c.info || ''}</td></tr>`).join('')}</tbody>
    </table>` : '<p>No findings.</p>';

  const seenText = (it) => Object.entries(it.seen).map(([m, w]) => `${esc(m)}: ${esc(w)} px`).join('; ');
  // Repeated info findings of one check in one table or list: one note.
  const group = (g) => {
    const noun = /(^| > )table(:nth-of-type\(\d+\))?$/.test(g.container) ? 'cells' : 'items';
    const t = template(g.items.map((it) => it.message));
    const rows = g.items.map((it, i) => ({ it, at: place(it.elements[0].sel, g.container), part: t.parts[i] }));
    return `
    <article>
      <h3>${esc(g.title)}</h3>
      <p>${g.items.length} ${noun} in <code>${esc(g.container)}</code>${t.shared ? `: ${esc(t.shared)}` : ', one finding each:'}</p>
      <ul class="els">${rows.map(({ it, at, part }) => `<li id="${it.id}">${esc(at)}: ${esc(part)} <span class="lbl">${it.id} · ${seenText(it)}${r.baseline?.found && r.baseline.new.includes(it.id) ? ' · new since the baseline' : ''}</span></li>`).join('')}</ul>
      <p class="meta">${esc(g.items[0].rule)}</p>
    </article>`;
  };

  const issue = (it) => it.group ? group(it) : `
    <article id="${it.id}">
      <h3>${esc(it.title)}</h3>
      <p>${esc(it.message)}</p>
      <p class="meta">${r.baseline?.found && r.baseline.new.includes(it.id) ? 'New since the baseline · ' : ''}${esc(it.rule)} · ${it.id} · seen at ${seenText(it)}${it.movingBackground ? ' · over a moving background, so the value and the crop depend on the frame' : ''}${!it.resources && it.count > it.elements.length ? ` · ${it.count} occurrences, ${it.elements.length} listed` : ''}</p>
      <ul class="els">${it.elements.map((e) => `<li><code>${esc(e.sel)}</code> <span class="lbl">${esc(e.label)}${e.text ? ` “${esc(e.text)}”` : ''}</span></li>`).join('')}${(it.resources || []).map((u) => `<li><code>${esc(u)}</code></li>`).join('')}</ul>
      ${it.notCropped ? `<p class="meta">${esc(it.notCropped)}</p>` : ''}
      ${it.crops.map((c) => `<figure><img src="${esc(c.path)}" alt="Crop of ${esc(it.title.toLowerCase())} at ${esc(c.at)}, zoomed ${c.zoom} times" loading="lazy"><figcaption>${esc(c.at)}, ${c.zoom}×${c.composited ? ', composited: text over the measured frame' : ''}. Magenta: the elements involved. Blue: the edges compared.</figcaption></figure>`).join('')}
    </article>`;

  const sections = ['error', 'warning', 'info'].map((sev) => {
    const items = r.issues.filter((i) => i.severity === sev);
    if (!items.length) return '';
    const shown = sev === 'info' ? groupInfo(items) : items;
    const notes = shown.length < items.length ? `, in ${plural(shown.length, 'note')}` : '';
    return `<section><h2>${HEADINGS[sev]} (${items.length}${notes})</h2><p class="note">${NOTES[sev]}</p>${shown.map(issue).join('')}</section>`;
  }).join('');

  const dist = (a) => a.map(([v, n]) => `${v} (${n})`).join(', ') || 'none';
  const fluid = (g) => g.length ? g.map((x) => `${x.lo} to ${x.hi} px on ${plural(x.elements, 'element')}`).join('; ') : 'none';
  const most = (k) => Math.max(0, ...r.distinct.perWidth.map((p) => p[k]));
  const ts = r.textScaling;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Inspection report</title>
<style>
  :root { color-scheme: light dark; --ink: #1b1b1b; --muted: #5c5c5c; --ground: #ffffff; --rule: #d9d9d9; --code: #f3f3f3; }
  @media (prefers-color-scheme: dark) { :root { --ink: #ececec; --muted: #a8a8a8; --ground: #151515; --rule: #3a3a3a; --code: #222222; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--ground); color: var(--ink); font: 16px/24px system-ui, sans-serif; }
  main { max-width: 960px; margin: 0 auto; padding: 32px 16px 96px; }
  h1 { font-size: 32px; line-height: 40px; margin: 0 0 8px; }
  h2 { font-size: 24px; line-height: 32px; margin: 64px 0 8px; }
  h3 { font-size: 18px; line-height: 24px; margin: 0 0 8px; }
  p { margin: 0 0 8px; }
  .meta, .note, .lbl, figcaption { color: var(--muted); font-size: 14px; line-height: 20px; }
  .note { margin-bottom: 24px; }
  article { margin: 0 0 48px; }
  code { font: 13px/20px ui-monospace, monospace; background: var(--code); padding: 0 4px; border-radius: 4px; overflow-wrap: anywhere; }
  ul { margin: 0 0 8px; padding-left: 20px; }
  .els li { margin: 0 0 4px; }
  table { border-collapse: collapse; width: 100%; margin: 16px 0; }
  th, td { text-align: left; padding: 4px 8px 4px 0; border-bottom: 1px solid var(--rule); }
  .n { text-align: right; font-variant-numeric: tabular-nums; width: 96px; }
  figure { margin: 16px 0 0; }
  img { display: block; max-width: 100%; height: auto; image-rendering: pixelated; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; }
  dt { color: var(--muted); }
  dd { margin: 0; }
</style>
</head>
<body>
<main>
  <h1>Inspection report</h1>
  <p><a href="${esc(r.subject ?? r.url)}">${esc(r.subject ?? r.url)}</a></p>${r.status && r.status !== 'complete' ? `\n  <p>Partial run: ${esc(r.reason)} The findings below are real, but they do not cover the whole page.</p>` : ''}
  <p class="meta">${esc(r.date)} · ${esc(r.environment.browser)} on ${esc(r.environment.platform)} · ${r.mode === 'system' ? `checked against <code>${esc(r.system)}</code>` : 'no system file: distinct-value mode'}</p>
  <p>${plural(r.summary.error, 'error')}, ${plural(r.summary.warning, 'warning')}, ${r.summary.info} info. Widths ${esc(r.sweep.widths)} px in light; contrast and fonts at ${r.sweep.keyWidths.join(', ')} px in light and dark; overflow, clipping and overlap again at 200% text; hairlines again at 2×; motion at the last key width, with and without reduced motion. Every width is a fresh load; the layout is checked again after resizing the window ${r.sweep.resize?.pairs?.length ? `${r.sweep.resize.pairs.length} times (${esc(r.sweep.resize.pairs.join(', '))} px)` : 'across each breakpoint'}.</p>
  ${table}
  ${baselineSection(r)}
  ${sections}
  <section>
    <h2>Values in use</h2>
    <p class="note">Fixed values keep their size as the viewport changes; the number in brackets is how many elements use each. Fluid values follow the viewport width (clamp, vw, percentages) and are listed as ranges. The first figure, at any one width, is what a reader meets on one screen.</p>
    <dl>
      <dt>Font sizes</dt><dd>${most('fontSizes')} at most at any one width; ${r.distinct.sweep.fontSizes} across the sweep, each fluid range counted once</dd>
      <dt>Fixed</dt><dd>${esc(dist(r.distinct.fixed.fontSizes))}</dd>
      <dt>Fluid</dt><dd>${esc(fluid(r.distinct.fluid.fontSizes))}</dd>
      <dt>Spacing</dt><dd>${most('spacing')} at most at any one width; ${r.distinct.sweep.spacing} across the sweep, each fluid range counted once</dd>
      <dt>Fixed</dt><dd>${esc(dist(r.distinct.fixed.spacing))}</dd>
      <dt>Fluid</dt><dd>${esc(fluid(r.distinct.fluid.spacing))}</dd>
      ${r.mode === 'distinct' ? `<dt>Radii</dt><dd>${esc(dist(r.distinct.radii))}</dd>` : ''}
      ${r.distinct.svgTextSizes.length ? `<dt>Inside svg</dt><dd>text sizes ${esc(dist(r.distinct.svgTextSizes))}, not judged</dd>` : ''}
    </dl>
    <h3 style="margin-top:24px">Fonts rendered</h3>
    <ul>${r.renderedFonts.map((f) => `<li><code>${esc(f.requested)}</code> ${esc(f.weight)}${f.style !== 'normal' ? ' ' + esc(f.style) : ''}: ${esc(f.rendered.join('; '))}</li>`).join('')}</ul>
    ${ts ? `<p>At ${ts.width} px with the browser's text size doubled, ${ts.unchanged} of ${ts.measured} text elements kept their size, which means they are set in px and ignore the setting.</p>` : ''}
  </section>
  ${motionSection(r)}
  ${engineSection(r)}
  <section>
    <h2>Coverage</h2>
    <p>${movingText(r)} ${r.coverage.elements} visible elements, ${r.coverage.text} with text. ${r.coverage.ignored} element and check pairs skipped by <code>data-itten-ignore</code>. ${r.coverage.contrastSamples} background pixels sampled for contrast; ${r.coverage.contrastSkipped} text elements skipped (transparent or clipped-to-background text).</p>
    <h3>Not judged</h3>
    <ul>${r.notJudged.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
    ${r.pageErrors.length ? `<h3>Script errors on the page</h3><ul>${r.pageErrors.map((e) => `<li><code>${esc(e)}</code></li>`).join('')}</ul>` : ''}
  </section>
</main>
</body>
</html>
`;
}
