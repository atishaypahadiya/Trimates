// itten fix on its fixtures (fixtures/fix/README.md). For each class of fix:
// - before/ and twin/ differ (the control: without the fix, the comparison fails);
// - itten fix keeps every fix it writes, and the fixed files equal twin/ byte for byte;
// - the fixed page, inspected again, reports nothing;
// - a second itten fix keeps nothing and changes nothing.
// The planted fixes (planted/fixes.json, given with --apply) are both
// reverted, the page left as it was, and both reported with why; the run
// exits 1. Without --apply, the planted page's value off the scale is a
// guided fix (no tolerance is decided yet), and nothing is written.
// Decoys: the px-to-rem page in a build output folder, and in a folder git
// ignores, is never edited: every fix there is guided.
// A finding Itten has itself marked timing unreliable (inspector/timing.js:
// measured on a loaded machine or a software renderer, reported as info) is
// set aside, since whether it appears depends on the machine, not on the
// fixer; every other finding counts. Each run prints how many it set aside.
// Usage: node scripts/fix-test.js. Exports run() for scripts/check.js.

import { mkdtempSync, mkdirSync, cpSync, readFileSync, readdirSync, statSync, rmSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { notSource, fileOf } from '../inspector/locate.js';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { start } from './serve.js';
import { loadSystem, inspect } from '../inspector/inspect.js';
import { fix, AUTO, stepsWithin } from '../inspector/fix.js';
import { findingsOf } from '../inspector/finding.js';
import { apply, revert, offsetOf, positionOf, EditError } from '../inspector/edits.js';
import { readArgs } from '../inspector/usage.js';
import { REASON } from '../inspector/timing.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(ROOT, 'fixtures', 'fix');
const OUT = join(ROOT, 'dist', 'fix');
const FONT = join(ROOT, 'library', 'assets', 'fonts', 'atkinson-hyperlegible-next', 'atkinson-hyperlegible-next-latin-wght-normal.woff2');

const tree = (dir) => {
  const out = {};
  const walk = (d) => { for (const n of readdirSync(d).sort()) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else out[relative(dir, p)] = readFileSync(p, 'utf8'); } };
  walk(dir);
  return out;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const differ = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);

// The edit shapes, alone: written all or none, refused before anything is written.
export function editTests() {
  const fails = [];
  const dir = mkdtempSync(join(tmpdir(), 'itten-edits-'));
  try {
    writeFileSync(join(dir, 'a.css'), 'a { b: 1px; }\nc { d: 2px; }\n');
    const refused = (what, edits) => { try { apply(dir, edits); fails.push(`edits: ${what} was not refused`); } catch (e) { if (!(e instanceof EditError)) fails.push(`edits: ${what} threw ${e.message}`); } };
    refused('two overlapping edits', [{ file: 'a.css', line: 1, column: 8, length: 3, replace: 'x' }, { file: 'a.css', line: 1, column: 9, length: 1, replace: 'y' }]);
    refused('a column past the end of a line', [{ file: 'a.css', line: 1, column: 40, length: 0, replace: 'x' }]);
    refused('a line past the end of the file', [{ file: 'a.css', line: 9, column: 1, length: 0, replace: 'x' }]);
    refused('a file outside the root', [{ file: '../a.css', line: 1, column: 1, length: 0, replace: 'x' }]);
    refused('an absolute path', [{ file: join(dir, 'a.css'), line: 1, column: 1, length: 0, replace: 'x' }]);
    // git's own folder: its config names commands git runs, and no diff shows a change there.
    mkdirSync(join(dir, '.git'), { recursive: true });
    writeFileSync(join(dir, '.git', 'config'), '[core]\n');
    refused('an edit of .git/config', [{ file: '.git/config', line: 1, column: 1, length: 0, replace: 'x' }]);
    refused('an edit of .GIT/config', [{ file: '.GIT/config', line: 1, column: 1, length: 0, replace: 'x' }]);
    refused('creating a file in .git', [{ create: '.git/hooks/pre-commit', content: 'x' }]);
    refused('creating a file in a nested .git', [{ create: 'sub/.git/config', content: 'x' }]);
    refused('removing a file in .git', [{ remove: '.git/config' }]);
    try { symlinkSync(join(dir, '.git'), join(dir, 'vcs')); refused('an edit of .git through a symbolic link', [{ file: 'vcs/config', line: 1, column: 1, length: 0, replace: 'x' }]); rmSync(join(dir, 'vcs')); } catch (e) { fails.push(`edits: the .git link case could not run: ${e.message}`); }
    if (readFileSync(join(dir, '.git', 'config'), 'utf8') !== '[core]\n' || existsSync(join(dir, '.git', 'hooks')) || existsSync(join(dir, 'sub'))) fails.push('edits: something in .git was changed');
    rmSync(join(dir, '.git'), { recursive: true });
    if (fileOf(dir, 'http://h/a/..%2f..%2fx.css', 'http://h/') !== null || fileOf(dir, 'http://h/a/b.css', 'http://h/') !== 'a/b.css') fails.push('locate: an encoded ".." in a URL names a file outside the root, or a plain path is refused');
    // Through a symbolic link: a folder in the root that points outside it.
    const outside = mkdtempSync(join(tmpdir(), 'itten-outside-'));
    try {
      writeFileSync(join(outside, 'o.css'), 'o { p: 1px; }\n');
      symlinkSync(outside, join(dir, 'link'));
      refused('a file reached through a symbolic link out of the root', [{ file: 'link/o.css', line: 1, column: 8, length: 3, replace: 'x' }]);
      refused('creating a file through a symbolic link out of the root', [{ create: 'link/new/n.css', content: 'x' }]);
      refused('removing a file through a symbolic link out of the root', [{ remove: 'link/o.css' }]);
      if (readFileSync(join(outside, 'o.css'), 'utf8') !== 'o { p: 1px; }\n' || existsSync(join(outside, 'new'))) fails.push('edits: a file outside the root was changed through a symbolic link');
      rmSync(join(dir, 'link'));
      // A link that points at nothing, outside the root: creating through it would make its target.
      symlinkSync(join(outside, 'not-there.css'), join(dir, 'dangling.css'));
      symlinkSync(join(outside, 'no-dir'), join(dir, 'dangling-dir'));
      refused('creating a file at a symbolic link that points at nothing', [{ create: 'dangling.css', content: 'x' }]);
      refused('creating a file under a symbolic link that points at nothing', [{ create: 'dangling-dir/n.css', content: 'x' }]);
      if (existsSync(join(outside, 'not-there.css')) || existsSync(join(outside, 'no-dir'))) fails.push('edits: a file outside the root was made through a symbolic link that pointed at nothing');
      rmSync(join(dir, 'dangling.css')); rmSync(join(dir, 'dangling-dir'));
      // A link that stays inside the root is followed.
      symlinkSync(join(dir, 'a.css'), join(dir, 'inside.css'));
      try { apply(dir, [{ file: 'inside.css', line: 1, column: 1, length: 0, replace: '' }]); } catch (e) { fails.push(`edits: a symbolic link that stays inside the root is refused: ${e.message}`); }
      rmSync(join(dir, 'inside.css'));
    } finally { rmSync(outside, { recursive: true, force: true }); }
    // A byte-order mark is not counted, and a line ends at \n only.
    writeFileSync(join(dir, 'bom.css'), '\uFEFFa { b: 1px; }\r\nc { d: 2px; }\r\n');
    apply(dir, [{ file: 'bom.css', line: 1, column: 8, length: 3, replace: '1rem' }, { file: 'bom.css', line: 2, column: 8, length: 3, replace: '2rem' }]);
    if (readFileSync(join(dir, 'bom.css'), 'utf8') !== '\uFEFFa { b: 1rem; }\r\nc { d: 2rem; }\r\n') fails.push(`edits: positions in a file with a byte-order mark and \\r\\n line ends are off: ${JSON.stringify(readFileSync(join(dir, 'bom.css'), 'utf8'))}`);
    const crlf = 'ab\r\ncd';
    if (offsetOf(crlf, 1, 3) !== 2 || offsetOf(crlf, 2, 1) !== 4 || positionOf('\uFEFFab', 1).column !== 1 || offsetOf('\uFEFFab', 1, 1) !== 1) fails.push('edits: \\r is not the last character of its line, or a byte-order mark is counted');
    if (notSource(dir, 'bom.css', readFileSync(join(dir, 'bom.css'), 'utf8').slice(1)) !== null) fails.push('locate: a file with a byte-order mark is not taken as the text the browser decodes from it');
    refused('creating a file that exists', [{ create: 'a.css', content: '' }]);
    refused('removing a file that does not exist', [{ remove: 'b.css' }]);
    if (readFileSync(join(dir, 'a.css'), 'utf8') !== 'a { b: 1px; }\nc { d: 2px; }\n') fails.push('edits: a refused set wrote something');
    const undo = apply(dir, [{ file: 'a.css', line: 2, column: 8, length: 3, replace: '0.125rem' }, { file: 'a.css', line: 1, column: 8, length: 3, replace: '0.0625rem' }, { create: 'n/b.css', content: 'x' }]);
    if (readFileSync(join(dir, 'a.css'), 'utf8') !== 'a { b: 0.0625rem; }\nc { d: 0.125rem; }\n' || !existsSync(join(dir, 'n/b.css'))) fails.push('edits: a valid set was not written as given');
    revert(undo);
    if (readFileSync(join(dir, 'a.css'), 'utf8') !== 'a { b: 1px; }\nc { d: 2px; }\n' || existsSync(join(dir, 'n/b.css'))) fails.push('edits: revert did not put the files back');
    const t = 'ab\n€é\nx';
    for (const off of [0, 3, 4, 7]) { const p = positionOf(t, off); if (offsetOf(t, p.line, p.column) !== off) fails.push(`edits: offset ${off} does not survive a round trip through line and column`); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return fails;
}

// Itten's own mark, exactly: no other finding is set aside.
export const markedUnreliable = (f) => f?.timing?.reliable === false && f.timing.reason === REASON;

// A fix run without the fixes for the marked findings among `findings`, its
// summary recounted, and how many were set aside.
export function setAside(r, findings) {
  const marked = new Set(findings.filter(markedUnreliable).map((f) => f.fingerprint));
  const aside = r.fixes.filter((x) => marked.has(x.finding?.fingerprint));
  const summary = { ...r.summary };
  for (const x of aside) if (typeof summary[x.status] === 'number') summary[x.status]--;
  return { run: { ...r, fixes: r.fixes.filter((x) => !aside.includes(x)), summary }, count: aside.length };
}

// What one fix class's run must give: every fix kept, and of that class.
export function classFails(c, r) {
  const fails = [];
  for (const x of r.fixes) {
    if (x.status !== 'kept') fails.push(`${c}: the ${x.class} fix for ${x.finding.check} was ${x.status}${x.reason ? `: ${x.reason}` : ''}${x.note ? ` (${x.note})` : ''}`);
    else if (x.class !== c) fails.push(`${c}: a fix of class ${x.class} was kept`);
  }
  return fails;
}

// The control: a finding carrying the mark is set aside; the same finding
// without it, or with a mark that is not Itten's, still fails the test.
export function setAsideTests() {
  const fails = [];
  const f = { fingerprint: 'frame-timing|html', check: 'frame-timing', severity: 'info', timing: { reliable: false, reason: REASON, causes: ['the 1-minute load average was 11.83'] } };
  const r = { fixes: [
    { finding: { fingerprint: 'spacing-scale|p', check: 'spacing-scale' }, class: 'x', kind: 'auto', status: 'kept' },
    { finding: { fingerprint: f.fingerprint, check: f.check }, class: 'other', kind: 'guided', status: 'guided', note: 'Move the work off the frame.' },
  ], summary: { kept: 1, reverted: 0, guided: 1, planned: 0 } };
  const marked = setAside(r, [f]);
  if (marked.count !== 1 || classFails('x', marked.run).length || marked.run.summary.guided !== 0 || marked.run.summary.kept !== 1) fails.push(`set aside: a finding with Itten's timing-unreliable mark is not set aside (${marked.count} set aside, ${classFails('x', marked.run).length} failure(s))`);
  const { timing, ...bare } = f;
  for (const [what, g] of [['without the mark', bare], ['measured as reliable', { ...f, timing: { ...timing, reliable: true, reason: undefined } }], ['with another reason', { ...f, timing: { ...timing, reason: 'slow' } }]]) {
    const u = setAside(r, [g]);
    if (u.count !== 0 || classFails('x', u.run).length !== 1) fails.push(`set aside: the same finding ${what} does not fail the fix test (${u.count} set aside)`);
  }
  return fails;
}

export async function run({ quiet = true } = {}) {
  const fails = [...editTests(), ...setAsideTests()];
  let asideCount = 0;
  const before = (name) => findingsOf(JSON.parse(readFileSync(join(OUT, name, 'before', 'report.json'), 'utf8')));
  const counted = (r, name) => { const a = setAside(r, before(name)); asideCount += a.count; return a.run; };
  const { system, errors } = loadSystem(join(ROOT, 'fixtures', 'itten.system.json'));
  if (errors.length) return [`fixtures/itten.system.json is not valid: ${errors.join('; ')}`];
  // The tolerance: a value is moved only when exactly one step is within it.
  for (const [steps, v, tol, want] of [[[4, 8, 12, 16], 13, 1, [12]], [[4, 8, 12, 16], 14, 1, []], [[4, 8, 12, 16], 14, 2, [12, 16]], [[14, 16, 16, 24], 17, 1, [16]], [[14, 16, 24], 15, 1, [14, 16]], [[12, 16], 13, 0, []], [[12, 16], 12.4, 0.5, [12]]]) {
    const got = stepsWithin(steps, v, tol);
    if (got.join() !== want.join()) fails.push(`stepsWithin: the steps within ${tol} px of ${v} in ${steps.join(', ')} are ${got.join(', ') || 'none'}, not ${want.join(', ') || 'none'}`);
  }
  const classes = readdirSync(FIX).filter((n) => existsSync(join(FIX, n, 'before')));
  for (const c of AUTO) if (!classes.includes(c)) fails.push(`no fixture for the fix class ${c}`);
  const work = mkdtempSync(join(tmpdir(), 'itten-fix-'));
  const site = join(work, 'site');
  mkdirSync(join(site, 'fonts'), { recursive: true });
  cpSync(join(FIX, 'base.css'), join(site, 'base.css'));
  cpSync(FONT, join(site, 'fonts', 'atkinson-hyperlegible-next-latin-wght-normal.woff2'));
  for (const c of classes) cpSync(join(FIX, c, 'before'), join(site, c), { recursive: true });
  cpSync(join(FIX, 'planted'), join(site, 'planted'), { recursive: true });
  cpSync(join(FIX, 'reach', 'page'), join(site, 'reach'), { recursive: true });
  // Decoys: the same page as built output, and in a folder git ignores.
  cpSync(join(FIX, 'px-to-rem', 'before'), join(site, 'build', 'px-to-rem'), { recursive: true });
  cpSync(join(FIX, 'px-to-rem', 'before'), join(site, 'generated'), { recursive: true });
  writeFileSync(join(site, '.gitignore'), 'generated/\n');
  execFileSync('git', ['-C', site, 'init', '-q']);
  for (const [from, to] of [['build/px-to-rem', 'build'], ['generated', 'generated']]) {
    for (const f of ['index.html']) writeFileSync(join(site, from, f), readFileSync(join(site, from, f), 'utf8').replace('href="../base.css"', `href="${'../'.repeat(from.split('/').length)}base.css"`));
  }
  const port = 4975 + Math.floor(Math.random() * 300);
  const server = await start(port, site);
  const url = (p) => `http://127.0.0.1:${port}/${p}`;
  const opts = (name, extra = {}) => ({ root: site, system, systemPath: 'fixtures/itten.system.json', out: join(OUT, name), engines: [], quiet, ...extra });
  try {
    for (const c of classes) {
      const before = tree(join(FIX, c, 'before')), twin = tree(join(FIX, c, 'twin'));
      if (same(before, twin)) fails.push(`${c}: before/ and twin/ are the same, so the fixture tests nothing`);
      const r = counted(await fix(url(`${c}/index.html`), opts(c)), c);
      const auto = r.fixes.filter((x) => x.kind === 'auto');
      if (!auto.length) fails.push(`${c}: no auto fix was planned (${r.fixes.map((x) => `${x.finding.check}: ${x.kind}, ${x.note}`).join('; ') || 'no findings'})`);
      fails.push(...classFails(c, r));
      const now = tree(join(site, c));
      if (!same(now, twin)) fails.push(`${c}: the fixed files differ from twin/ in ${differ(now, twin).join(', ')}`);
      const again = await inspect(url(`${c}/index.html`), { system, systemPath: 'fixtures/itten.system.json', quiet: true, engines: [], timings: false, out: join(OUT, `${c}-reinspected`) });
      for (const f of findingsOf(again)) {
        if (markedUnreliable(f)) asideCount++;
        else fails.push(`${c}: the fixed page still reports ${f.check} (${f.message.split('. ')[0]})`);
      }
      const second = await fix(url(`${c}/index.html`), opts(`${c}-second`));
      if (second.fixes.some((x) => x.status === 'kept' || x.status === 'reverted')) fails.push(`${c}: a second itten fix changed something: ${second.fixes.map((x) => `${x.class} ${x.status}`).join(', ')}`);
      if (!same(tree(join(site, c)), twin)) fails.push(`${c}: a second itten fix changed the files`);
    }

    // Planted to fail: both reverted, the page as it was, both reported.
    const planted = tree(join(site, 'planted'));
    const p = await fix(url('planted/index.html'), opts('planted', { apply: join(FIX, 'planted', 'fixes.json') }));
    const given = p.fixes.filter((x) => x.class === 'given');
    if (given.length !== 2) fails.push(`planted: ${given.length} given fixes were checked, not 2`);
    if (!given.every((x) => x.status === 'reverted')) fails.push(`planted: not every planted fix was reverted (${given.map((x) => x.status).join(', ')})`);
    if (!given[0]?.recheck || given[0].recheck.cleared) fails.push('planted: the fix that leaves its finding was not reported as leaving it');
    if (!given[1]?.recheck?.new?.some((n) => n.check === 'overflow')) fails.push('planted: the fix that brings an overflow was not reported as bringing one');
    if (!same(tree(join(site, 'planted')), planted)) fails.push('planted: the page was not left as it was');
    // Run without blocking this process, which serves the page: with spawnSync the command never got an answer,
    // and its exit 1 was a crash, not two reverted fixes.
    rmSync(join(OUT, 'planted-cli'), { recursive: true, force: true });   // so an earlier run's fixes.json cannot be read as this one's
    const cli = await new Promise((ok) => { const c = spawn(process.execPath, [join(ROOT, 'inspector', 'fix.js'), url('planted/index.html'), '--root', site, '--system', join(ROOT, 'fixtures', 'itten.system.json'), '--no-engines', '--apply', join(FIX, 'planted', 'fixes.json'), '--out', join(OUT, 'planted-cli')], { stdio: 'ignore' }); const t = setTimeout(() => c.kill(), 600000); c.on('exit', (status) => { clearTimeout(t); ok({ status }); }); });
    const cliOut = (() => { try { return JSON.parse(readFileSync(join(OUT, 'planted-cli', 'fixes.json'), 'utf8')); } catch { return null; } })();
    if (cliOut?.status === 'refused' || cliOut?.summary?.reverted !== 2) fails.push(`planted: the command's fixes.json is ${cliOut?.status} with ${cliOut?.summary?.reverted} reverted, not 2 (${cliOut?.reason ?? ''})`);
    if (cli.status !== 1) fails.push(`planted: itten fix --apply exited ${cli.status}, not 1, with both fixes reverted`);
    const own = await fix(url('planted/index.html'), opts('planted-own'));
    const off = own.fixes.find((x) => x.finding.check === 'spacing-scale');
    if (!off || off.kind !== 'guided' || off.class !== 'off-scale' || !/no step is within 1 px \(nearest 12 or 16 px\)/.test(off.note) || !off.locations?.some((l) => l.file === 'planted/style.css' && l.line === 2)) fails.push(`planted: the value off the scale is not a guided fix located at planted/style.css line 2 (${JSON.stringify(off?.locations)})`);
    if (!same(tree(join(site, 'planted')), planted)) fails.push('planted: a guided fix wrote to the page');

    // How wide an edit may reach (fixtures/fix/reach): a declaration is added only to a rule that reaches at most
    // ALLOWANCE elements without the finding and applies at every width the finding was seen at; one rule is
    // written once for the findings it covers; a cell that is one number or one word is no finding.
    {
      const was = tree(join(site, 'reach')), baseWas = readFileSync(join(site, 'base.css'), 'utf8');
      const css = was['style.css'].split('\n');
      const dry = counted(await fix(url('reach/index.html'), opts('reach-dry', { dryRun: true })), 'reach-dry');
      const of = (sel) => dry.fixes.find((x) => x.finding.fingerprint === `text-wrap-pretty|${sel}`);
      const want = [
        ['#wide > div:nth-of-type(1)', 'guided', /a narrower rule is needed.*\.note matches 5 elements and 4 of them do not have this finding \(div\.note "One line\."/],
        ['#bare > div', 'guided', /a narrower rule is needed.*\* matches \d+ elements and \d+ of them do not have this finding/],
        ['#pair > div:nth-of-type(1)', 'planned', /^\.pair \{/],
        ['#under > div', 'planned', /^  \.under \{/],
        ['#base > div', 'planned', /^\.based \{/],
        ['#only > div', 'guided', /\.only applies only under @media \(max-width: 480px\), and the finding is also seen outside it/],
        ['#nest > div', 'guided', /& > div cannot be asked of the page \(a nested selector or a pseudo-element\), so how far it reaches is unknown/],
        ['#twice > div:nth-of-type(1)', 'planned', /^\.dup \{/],
        ['#twice > div:nth-of-type(2)', 'covered', /already written for this element: \.dup \(the fix for i\d+\)/],
        ['#cells > tbody > tr:nth-of-type(1) > td:nth-of-type(1)', 'planned', /^\.said \{/],
      ];
      for (const [sel, status, re] of want) {
        const x = of(sel);
        if (!x) { fails.push(`reach: no text-wrap-pretty finding on ${sel}`); continue; }
        if (x.status !== status) fails.push(`reach: the fix for ${sel} is ${x.status}, not ${status} (${x.note})`);
        else if (status === 'planned') {
          if (x.edits.length !== 1 || x.edits[0].file !== 'reach/style.css' || !re.test(css[x.edits[0].line - 1])) fails.push(`reach: the fix for ${sel} edits ${x.edits.map((e) => `${e.file}:${e.line} (${css[e.line - 1]})`).join(', ')}, not the rule ${re}`);
        } else if (x.edits.length || !re.test(x.note)) fails.push(`reach: the ${status} fix for ${sel} has ${x.edits.length} edits and says: ${x.note}`);
      }
      // The page repeats one sentence on purpose, so repeated-copy fires once, on all nine blocks, and no edit can
      // remove a repeat: it is left to a person.
      const said = ['#bare > div', '#base > div', '#cells > tbody > tr:nth-of-type(1) > td:nth-of-type(1)', '#nest > div', '#only > div', '#pair > div:nth-of-type(1)', '#twice > div:nth-of-type(1)', '#twice > div:nth-of-type(2)', '#wide > div:nth-of-type(1)'];
      const repeat = dry.fixes.find((x) => x.finding.check === 'repeated-copy');
      if (!repeat) fails.push('reach: the sentence the page repeats on purpose is not reported by repeated-copy');
      else if (repeat.finding.fingerprint !== `repeated-copy|${said.join(',')}`) fails.push(`reach: repeated-copy names ${repeat.finding.fingerprint}, not the nine blocks`);
      else if (repeat.status !== 'guided' || repeat.edits.length) fails.push(`reach: the repeated sentence's fix is ${repeat.status} with ${repeat.edits.length} edits, not guided with none`);
      // A value one step off the scale whose rule is nested: the step is known, the reach is not.
      const deep = dry.fixes.find((x) => x.finding.fingerprint === 'type-scale|font-size|#deep > div');
      if (deep?.status !== 'guided' || deep.edits.length || !/16 px is the only step within 1 px, but a narrower rule is needed: & > div \(reach\/style\.css:\d+\) cannot be asked of the page/.test(deep.note)) fails.push(`reach: the size set by a nested rule is ${deep?.status}: ${deep?.note}`);
      if (dry.fixes.length !== want.length + 2) fails.push(`reach: ${dry.fixes.length} findings, not ${want.length + 2}: ${dry.fixes.filter((x) => x !== deep && x !== repeat && !want.some(([s]) => x.finding.fingerprint === `text-wrap-pretty|${s}`)).map((x) => x.finding.fingerprint).join('; ')}`);
      if (dry.fixes.some((x) => x.finding.check === 'text-wrap-pretty' && /#cells/.test(x.finding.fingerprint) && !/tr:nth-of-type\(1\) > td:nth-of-type\(1\)$/.test(x.finding.fingerprint))) fails.push('reach: a cell that holds one number or one word is reported');
      if (dry.summary.planned !== 5 || dry.summary.covered !== 1 || dry.summary.guided !== 6) fails.push(`reach: the dry run's summary is ${JSON.stringify(dry.summary)}`);
      if (!same(tree(join(site, 'reach')), was)) fails.push('reach: a dry run wrote to the page');
      // The control: with no allowance the block among five is planned (on the widest rule, which then covers the
      // most findings), so the allowance is what holds it.
      const loose = await fix(url('reach/index.html'), opts('reach-loose', { dryRun: true, allowance: Infinity }));
      const wide = loose.fixes.find((x) => x.finding.fingerprint === 'text-wrap-pretty|#wide > div:nth-of-type(1)');
      if (wide?.status !== 'planned' || wide.edits.length !== 1) fails.push(`reach: without an allowance the fix for the block among five is ${wide?.status}, not planned (the control)`);
      const real = counted(await fix(url('reach/index.html'), opts('reach')), 'reach');
      if (real.summary.kept !== 5 || real.summary.covered !== 1 || real.summary.guided !== 6 || real.summary.reverted) fails.push(`reach: the run's summary is ${JSON.stringify(real.summary)}: ${real.fixes.filter((x) => x.reason).map((x) => x.reason).join('; ')}`);
      const now = tree(join(site, 'reach')), twin = tree(join(FIX, 'reach', 'twin'));
      if (!same(now, twin)) fails.push(`reach: the fixed files differ from twin/ in ${differ(now, twin).join(', ')}`);
      if (readFileSync(join(site, 'base.css'), 'utf8') !== baseWas) fails.push('reach: the shared stylesheet was edited, through the universal rule');
    }

    // Never build output.
    for (const [path, dir] of [['build/px-to-rem/index.html', 'build/px-to-rem'], ['generated/index.html', 'generated']]) {
      const was = tree(join(site, dir));
      const d = await fix(url(path), opts(`decoy-${dir.replace('/', '-')}`));
      if (d.fixes.some((x) => x.kind === 'auto')) fails.push(`decoy ${dir}: an auto fix was planned for files that are not the source of truth`);
      if (!d.fixes.length) fails.push(`decoy ${dir}: no findings, so the decoy tests nothing`);
      if (!same(tree(join(site, dir)), was)) fails.push(`decoy ${dir}: the files were changed`);
    }
    // Bad usage: 64, and nothing run.
    const bad = spawnSync(process.execPath, [join(ROOT, 'inspector', 'fix.js'), url('planted/index.html'), '--root', site, '--fix-everything'], { encoding: 'utf8', timeout: 30000 });
    if (bad.status !== 64) fails.push(`itten fix with an unknown flag exited ${bad.status}, not 64`);
  } finally {
    server.close();
    rmSync(work, { recursive: true, force: true });
  }
  console.log(`Fix test: ${asideCount} finding(s) set aside, marked timing unreliable by Itten.`);
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  readArgs(process.argv.slice(2), { name: 'fix-test.js', usage: 'node scripts/fix-test.js' });
  const fails = await run({ quiet: false });
  for (const f of fails) console.error(`fix: ${f}`);
  console.log(fails.length ? `${fails.length} failed.` : 'Every fix class matches its twin and re-inspects clean; planted failures are reverted; build output is never edited.');
  process.exit(fails.length ? 1 : 0);
}
