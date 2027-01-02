import { describe, expect, it } from 'vitest';
import type { ComparedSummary } from '../run/control.js';
import type { PartResult, ProvedFinding, RunPlan } from '../run/types.js';
import { type Line, lineText } from './lines.js';
import { progressLine, reportLines, type RunReport, whatYouCanDo } from './report.js';
import { AMBER, ERROR, SUCCESS } from './theme.js';

const text = (lines: Line[]) => lines.map((l) => lineText(l).trimEnd());
// Every word in order, wherever the lines broke.
const flat = (lines: Line[]) => text(lines).map((l) => l.trim()).join(' ');

const WEB_ONLY = 'this run started apps/web, not apps/resolver';
const HONO = ['object-ownership', 'unauthenticated-write', 'deny-by-default', 'mass-assignment', 'client-derived-value', 'input-bounds', 'flow-order', 'ssrf', 'csrf', 'auth-rate-limit', 'limiter-unmounted', 'limiter-spoofable-key', 'costly-unlimited', 'error-detail'];
const k = (f: Partial<ProvedFinding> & Pick<ProvedFinding, 'rule' | 'file'>): ProvedFinding => ({ inspector: 'kerckhoffs', severity: 'medium', message: `${f.rule} message`, proof: { state: 'couldnt-test', reason: 'x' }, ...f });

// The Grosher run as it should have ended once Part 1 was fixed.
const GROSHER: PartResult = {
  inspector: 'kerckhoffs',
  findings: [
    ...HONO.map((rule) => k({ rule, severity: 'info', file: 'apps/resolver/package.json', line: 18, notRun: { what: 'routes', framework: 'Hono' } })),
    k({ rule: 'nosniff', file: 'apps/resolver/scripts/ollama-gate.mjs', line: 58, proof: { state: 'couldnt-test', reason: WEB_ONLY } }),
    k({ rule: 'referrer-policy', file: 'apps/resolver/scripts/ollama-gate.mjs', line: 58, proof: { state: 'couldnt-test', reason: WEB_ONLY } }),
    k({
      rule: 'csp-missing',
      file: 'apps/web/public/_headers',
      line: 26,
      message: 'apps/web serves HTML, and its header configuration sets no Content-Security-Policy.',
      seen: ['GET /', 'GET /health'],
      proof: { state: 'proved' },
      fix: { state: 'fixed', checked: { routes: ['GET /', 'GET /health'], answers: [{ route: 'GET /', status: 200, signIn: false }, { route: 'GET /health', status: 200, signIn: false }] } },
    }),
    k({ rule: 'known-vuln-dependency', severity: 'info', file: 'package-lock.json', line: 1, notRun: { what: 'advisories', packages: 607 } }),
  ],
};
const PLAN: RunPlan = { id: 'fqsfd23p', scope: '~/grosher-tryout at 6c71aa3', parts: [{ inspector: 'kerckhoffs', branch: 'trimates/kerckhoffs/fqsfd23p' }], phases: ['route', 'plan', 'read', 'prove', 'fix', 'result'], fix: true };
const COMPARED: ComparedSummary = { compared: 2, left: [{ left: 'example', count: 4 }], signIn: false, pages: true };

describe("a run's report", () => {
  it('has in each section what can hurt people first and good practice last, whatever its severity', () => {
    const findings = [
      k({ rule: 'nosniff', severity: 'critical', file: 'a.ts', harm: 'practice' }),
      k({ rule: 'n-plus-one', severity: 'high', file: 'b.ts', harm: 'slower' }),
      k({ rule: 'brief-missing', severity: 'high', file: 'c.ts', harm: 'none' }),
      k({ rule: 'flow-order', severity: 'medium', file: 'd.ts', harm: 'money' }),
      k({ rule: 'ssrf', severity: 'low', file: 'e.ts', harm: 'data' }),
      k({ rule: 'csrf', severity: 'medium', file: 'f.ts', harm: 'data' }),
      // Of a check whose harm nobody has said, as an older tool reports it.
      k({ rule: 'auth-config', severity: 'medium', file: 'g.ts' }),
    ];
    const said = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings }], plan: PLAN }, 400)).join('\n');
    const places = ['f.ts', 'e.ts', 'd.ts', 'b.ts', 'g.ts', 'a.ts', 'c.ts'].map((f) => said.indexOf(f));
    expect(places.every((n) => n > 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  describe('ends with what it means for shipping', () => {
    const proved = { state: 'proved' } as const;
    const last = (findings: ProvedFinding[], more: Partial<PartResult> = {}, report: Partial<RunReport> = {}) => reportLines({ parts: [{ inspector: 'kerckhoffs', findings, ...more }], plan: PLAN, ...report }, 400).at(-1)!;
    const said = (...a: Parameters<typeof last>) => lineText(last(...a)).trim();
    const risk = k({ rule: 'object-ownership', severity: 'high', file: 'a.ts', harm: 'data', proof: proved });

    it('in red only for one that was confirmed and puts people, the app or its money at risk, also once it is fixed', () => {
      for (const harm of ['data', 'body', 'down', 'money'] as const) expect(said([{ ...risk, harm }])).toBe("Don't ship yet · 1 confirmed issue puts people, their data or your app at risk");
      expect(said([risk, { ...risk, file: 'b.ts' }, k({ rule: 'nosniff', file: 'c.ts', harm: 'practice', proof: proved })])).toBe("Don't ship yet · 2 confirmed issues put people, their data or your app at risk");
      expect(said([{ ...risk, fix: { state: 'fixed', checked: { routes: [], answers: [] } } }])).toMatch(/^Don't ship yet/);
      expect(last([risk]).find((x) => x.text.startsWith("Don't"))!.color).toBe(ERROR);
    });
    it('without red for one that was only seen in testing or found in the code', () => {
      const read = k({ rule: 'ssrf', severity: 'high', file: 'a.ts', harm: 'data' });
      expect(said([read])).toBe('Check this before you ship · 1 issue found in your code could put people, their data or your app at risk');
      const seen: ProvedFinding = { ...read, file: 'b.ts', proof: { state: 'couldnt-test', saw: true, reason: 'x' } };
      expect(said([seen])).toBe('Check this before you ship · 1 issue seen in testing could put people, their data or your app at risk');
      expect(said([read, seen])).toBe('Check this before you ship · 2 issues seen in testing or found in your code could put people, their data or your app at risk');
      expect(last([read]).some((x) => x.color === ERROR)).toBe(false);
    });
    it('goes by no other: none in tests, none ruled out, none left to a person, and none that says little', () => {
      const read = k({ rule: 'ssrf', severity: 'high', file: 'a.ts', harm: 'data' });
      for (const f of [{ ...read, standsIn: 'test' as const }, { ...read, proof: { state: 'not-reproducible' as const } }, { ...read, look: 'by-hand' as const }, { ...read, severity: 'info' as const }, { ...read, harm: 'slower' as const }, { ...read, harm: undefined }]) expect(said([f])).toMatch(/^No confirmed issues/);
    });
    it('says with no confirmed one how many are left to look at, as the first lines do', () => {
      const slow = k({ rule: 'n-plus-one', file: 'a.ts', harm: 'slower' });
      expect(said([])).toBe('No confirmed issues');
      expect(said([slow, { ...slow, file: 'b.ts' }])).toBe('No confirmed issues · 2 to review');
      expect(said([{ ...slow, look: 'by-hand' }])).toBe('No confirmed issues · 1 to check by hand');
      expect(said([slow, { ...slow, look: 'by-hand' }, { ...slow, standsIn: 'test' }, { ...slow, proof: { state: 'not-reproducible' } }], { unfinished: 'the time ran out' })).toBe('No confirmed issues, but not everything was checked · 1 to review · 1 to check by hand');
    });
    it('says of confirmed ones that put nobody at risk that they do not, unless nobody has said of one what it would do', () => {
      const slow = k({ rule: 'n-plus-one', file: 'a.ts', harm: 'slower', proof: proved });
      expect(said([slow])).toBe('1 confirmed issue, none that puts people or their data at risk');
      expect(said([slow, { ...slow, harm: undefined }])).toBe('2 confirmed issues');
    });
    it('promises nothing where the app was not tried, or a part is missing, or the run was stopped', () => {
      expect(said([], { unproved: 'the VM did not start' })).toBe("Trimates couldn't test your app, so nothing is confirmed.");
      expect(said([], { couldntTest: 'it ended' })).toBe("Trimates couldn't test your app, so nothing is confirmed.");
      expect(said([], { unfinished: 'the time ran out' })).toBe('No confirmed issues, but not everything was checked');
      expect(said([risk], { unfinished: 'the time ran out' })).toMatch(/^Don't ship yet .* risk$/);
      expect(said([risk], {}, { stopped: { phase: 'prove', vms: [] } })).toMatch(/^Stopped before proving/);
    });
  });

  it('places a row by the worst in it', () => {
    const findings = [k({ rule: 'ssrf', severity: 'high', file: 'a.ts', harm: 'down' }), k({ rule: 'limiter-unmounted', file: 'b.ts', harm: 'down' }), k({ rule: 'limiter-unmounted', file: 'c.ts', harm: 'data' })];
    const said = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings }], plan: PLAN }, 400)).join('\n');
    expect(said.indexOf('c.ts')).toBeGreaterThan(0);
    expect(said.indexOf('c.ts')).toBeLessThan(said.indexOf('a.ts'));
  });

  describe('of the design of the running app', () => {
    const edit = (file: string, line: number, lines: string, from: string, to: string) => ({ file, line, from: lines, to: lines.replace(from, to) });
    const d = (f: Partial<ProvedFinding> & Pick<ProvedFinding, 'rule' | 'design'>) => k({ inspector: 'itten', file: '#q', ...f });
    const PART: PartResult = {
      inspector: 'itten',
      findings: [
        d({ rule: 'field-text-phone', severity: 'info', cause: { file: 'src/site.css', line: 3 }, design: { edits: [edit('src/site.css', 3, '.field { font-size: 14px; }', '14px', '16px')], head: 'An iPhone zooms into 3 fields.', change: 'Set the text of fields to 16 px.', pages: ['/'] } }),
        d({ rule: 'faint-text', severity: 'high', cause: { file: 'src/site.css', line: 1 }, design: { edits: [edit('src/a.css', 1, 'color: #999', '#999', '#666'), edit('src/b.css', 4, 'color: #aaa', '#aaa', '#666')], choice: 'it sets 2 places', offered: [edit('src/c.css', 9, '--faint: #bbb;', '#bbb', '#767676')], head: 'Some text is too faint.', change: 'Darken it.', pages: ['/', '/team'], rest: 'the footer' } }),
        d({ rule: 'button-border', design: { head: 'Outlined buttons are 2 px higher.', change: 'Give all buttons a border.', pages: ['/', '/team'], unready: 'the buttons have padding of their own' } }),
        k({ inspector: 'itten', rule: 'contrast', severity: 'high', file: 'body > p', closer: true, dark: true }),
      ],
      pages: { read: ['/', '/team'], door: ['/account'], failed: ['/gone answered 404'], held: ['/team'], left: { acts: 2, more: 1, time: 3 }, unread: 2, dropped: 1, smaller: 4 },
    };
    const plan: RunPlan = { ...PLAN, fix: false, parts: [{ inspector: 'itten', reads: 'up to 10 pages of the running app, from http://localhost:5173/' }] };

    it('says that one page was all it found, and what the closer look saw in words', () => {
      const one: PartResult = { inspector: 'itten', findings: [k({ inspector: 'itten', rule: 'overflow', severity: 'high', file: 'nav > a', message: 'Sticks out 31 px past the right edge; the page scrolls sideways (WCAG 1.4.10, LAY-03). Let it wrap.', closer: true })], pages: { read: ['/'], door: [], failed: [], left: { acts: 0, more: 0, time: 0 } } };
      const said = text(reportLines({ parts: [one], plan }, 400)).join('\n');
      expect(said).toMatch(/Any other page +none is linked on \/ or named in the code Trimates can read, and it clicks nothing to find one/);
      expect(said).toMatch(/Sticks out 31 px past the right edge; the page scrolls sideways\.\n/);
      expect(said).not.toContain('not tested');
      expect(text(reportLines({ parts: [{ ...one, pages: { ...one.pages!, left: { acts: 1, more: 0, time: 0 } } }], plan }, 400)).join('\n')).not.toContain('Any other page');
    });

    it('names the pages the app turned away, and counts them', () => {
      const one: PartResult = { inspector: 'itten', findings: [], pages: { read: ['/'], door: [], failed: [], turnedAway: ['/about', '/orders'], left: { acts: 0, more: 0, time: 0 } } };
      const said = text(reportLines({ parts: [one], plan }, 400)).join('\n');
      expect(said).toMatch(/2 pages that could not be measured +\/about and \/orders; the app turned away Trimates’ requests for a while/);
      expect(said).not.toContain('Any other page');
    });

    it('tells faults of one kind in a closer look in one row, with the words of one of them', () => {
      const pale = (file: string, ratio: string) => k({ inspector: 'itten', rule: 'contrast', severity: 'high', file, closer: true, message: `Text measures ${ratio}:1 (needs 4.5:1).` });
      const part: PartResult = { inspector: 'itten', findings: [pale('p > a:nth-of-type(1)', '3.50'), pale('p > a:nth-of-type(2)', '2.66')], pages: { read: ['/', '/a'], door: [], failed: [], left: { acts: 0, more: 0, time: 0 } } };
      const said = text(reportLines({ parts: [part], plan }, 400)).join('\n');
      expect(said.match(/Contrast/g)).toHaveLength(1);
      expect(said).toContain('For one: Text measures 3.50:1 (needs 4.5:1).');
      expect(text(reportLines({ parts: [part], plan }, 400, true)).join('\n')).toContain('Text measures 2.66:1');
    });

    it('tells a note that several files share once, with each of its places', () => {
      const note = (file: string, line: number, message = 'Nothing caps the requests in flight.') => k({ inspector: 'erlang', rule: 'no-load-shedding', severity: 'info', file, line, look: 'good-practice', message });
      const said = text(reportLines({ parts: [{ inspector: 'erlang', findings: [note('a/one.ts', 5), note('b/two.ts', 59), note('b/three.ts', 7, 'Another thing.')] }], plan: PLAN }, 400, true)).join('\n');
      expect(said.match(/Nothing caps the requests in flight\./g)).toHaveLength(1);
      expect(said).toContain('no-load-shedding in a/one.ts:5 and b/two.ts:59');
      expect(said).toContain('no-load-shedding in b/three.ts:7');
    });

    it('puts what is in the way of somebody before looks, and keeps the order of the list within each', () => {
      const point = (rule: string, head: string, harm: ProvedFinding['harm']) => d({ rule, harm, design: { head, change: '', pages: ['/'] } });
      const findings = [point('button-height', 'Heights.', 'practice'), point('label-loose', 'Labels.', 'way'), point('table-inset', 'Insets.', 'practice'), point('faint-text', 'Faint.', 'way')];
      const said = flat(reportLines({ parts: [{ inspector: 'itten', findings }], plan }, 400));
      expect(['Labels', 'Faint', 'Heights', 'Insets'].map((w) => said.indexOf(w))).toEqual(['Labels', 'Faint', 'Heights', 'Insets'].map((w) => said.indexOf(w)).sort((a, b) => a - b));
      expect(said).toContain('Insets');
    });

    it('keeps the order of the list, tells each edit with its place, says once why none went in, and what nobody looked at', () => {
      expect(text(reportLines({ parts: [PART], plan }, 400))).toMatchInlineSnapshot(`
        [
          "● Itten · 4 to review",
          "  Opened 2 pages of your running app and clicked nothing: / and /team.",
          "",
          "  To review",
          "    info    An iPhone zooms into 3 fields      src/site.css:3",
          "            Set the text of fields to 16 px. In src/site.css:3, “.field { font-size: 14px; }” becomes “.field { font-size: 16px; }”.",
          "    high    Some text is too faint             src/site.css:1",
          "            Darken it. The edit is for src/a.css:1 and src/b.css:4. Ctrl+O shows it. Your choice, since it sets 2 places. In src/c.css:9, “--faint: #bbb;” becomes “--faint: #767676;”. Left without an edit: the footer.",
          "    medium  Outlined buttons are 2 px higher   on / and /team",
          "            Give all buttons a border. No edit is ready: the buttons have padding of their own.",
          "",
          "  In a closer look at the first page",
          "    high    Contrast, in dark mode             body > p",
          "            contrast message",
          "",
          "  Not checked",
          "    1 page behind a sign-in                    /account; Trimates signs in nowhere",
          "    1 page that could not be read              /gone answered 404",
          "    1 page that tried to send something        /team; Trimates held it back, so it may look half empty",
          "    2 addresses                                not opened, since they may change something",
          "    1 more page                                Trimates opens up to 10, and one of each kind",
          "    3 pages                                    no time was left",
          "    2 files                                    could not be read, so an edit may miss a place",
          "    The edits of 1 finding                     left out: they don’t fit the code in your folder",
          "    4 smaller notes                            on /; ask for the design check of that page to see them",
          "",
          "  /run fix tries each ready design fix in a VM, and keeps it only if it helps and makes nothing worse on the pages it opens. A fix that is your choice goes in only on your word.",
          "",
          "  Nothing in your folder changed.",
          "",
          "  No confirmed issues · 4 to review",
        ]
      `);
    });

    it('shows every edit whole when opened, and says nothing of fixes where there is no edit', () => {
      const open = text(reportLines({ parts: [PART], plan }, 400, true)).map((l) => l.trim());
      for (const line of ['- color: #999', '+ color: #666', '+ --faint: #767676;', 'Left without an edit: the footer.']) expect(open).toContain(line);
      const none = { ...PART, findings: PART.findings.slice(2) };
      expect(flat(reportLines({ parts: [none], plan }, 400))).not.toContain('design fix');
      expect(flat(reportLines({ parts: [PART], plan }, 400)).split('tries each ready design fix')).toHaveLength(2);
    });

    it('says what a written edit did in place of what was to be done, and neither where it takes more than a few words', () => {
      const [, , border] = PART.findings;
      const said = (state: 'fixed' | 'open', did?: { file: string; line: number; from: string; to: string }) => {
        const measured = { pages: ['/'], widths: [390], beside: [], by: 'Ada', ...(did ? { did } : {}) };
        const fix = state === 'fixed' ? { state, checked: { routes: [], answers: [], measured } } : { state, attempts: 1, reason: "Ada's edit was put back: it changed nothing" };
        return [false, true].map((open) => text(reportLines({ parts: [{ ...PART, findings: [{ ...border!, fix }] }], plan: { ...plan, fix: true } }, 400, open)).join('\n'));
      };
      for (const r of said('fixed', { file: 'a.css', line: 3, from: 'height: 42px', to: 'height: 40px' })) {
        expect(r).toContain('In a.css:3, “height: 42px” became “height: 40px”.');
        expect(r).not.toContain('Give all buttons a border');
      }
      expect(said('fixed', { file: 'a.css', line: 3, from: '', to: 'gap: 8px' })[0]).toContain('In a.css:3, “gap: 8px” was added.');
      for (const r of said('fixed')) expect(r).not.toContain('Give all buttons a border');
      for (const r of said('open')) expect(r).toContain('Give all buttons a border.');
    });

    it('tells which design fixes stayed, which went back and why, and where they were measured, in one line', () => {
      const measured = { pages: ['/', '/team'], widths: [390, 1280], beside: ['the lines of "About" went from 70 to 74 characters on / at 390 px'] };
      const [field, faint, border] = PART.findings;
      const part: PartResult = { ...PART, pages: { read: ['/', '/team'], door: [], failed: [], left: { acts: 0, more: 0, time: 0 } }, findings: [{ ...field!, fix: { state: 'fixed', checked: { routes: [], answers: [], own: { passed: 2, unchecked: [] }, measured } } }, { ...faint!, fix: { state: 'open', attempts: 0, reason: 'its edit was put back: with it, "Invoices" is cut off on / at 390 px' } }, border!] };
      const fixing = { ...plan, fix: true };
      const said = text(reportLines({ parts: [part], plan: fixing }, 400)).join('\n');
      expect(said).toMatch(/ {2}Fixed\n +info +An iPhone zooms into 3 fields +src\/site\.css:3\n +Set the text of fields to 16 px\. In src\/site\.css:3, “[^”]+” becomes “[^”]+”\. The project's own 2 checks pass after it\.\n/);
      expect(said).toMatch(/ {2}Still open\n +high +Some text is too faint +src\/site\.css:1\n +its edit was put back: with it, "Invoices" is cut off on \/ at 390 px\. Darken it\./);
      expect(said.match(/Measured in a VM/g)).toHaveLength(1);
      expect(said).toContain('  Measured in a VM with the design fixes that stayed: / and /team at 390 and 1280 px. What also changed there: the lines of "About" went from 70 to 74 characters on / at 390 px.');
      expect(said).not.toContain('/run fix tries');
      const unchecked = { ...part, findings: [{ ...field!, fix: { state: 'fixed' as const, checked: { routes: [], answers: [], own: { passed: 0, unchecked: ['test (it did not run)'] }, measured } } }] };
      expect(text(reportLines({ parts: [unchecked], plan: fixing }, 400)).join('\n')).toMatch(/ {2}To check\n[\s\S]*did not all tell whether it still works: test \(it did not run\)/);
      expect(text(reportLines({ parts: [part], plan: fixing }, 400, true)).join('\n')).not.toContain('it ran the check on');
    });
  });

  it('is drawn from the run, the same way every time: what was fixed, what is left to review, and what was not checked', () => {
    expect(text(reportLines({ parts: [GROSHER], plan: PLAN, compared: COMPARED }, 102))).toEqual([
      '● Kerckhoffs · 1 problem fixed · 2 to review',
      '',
      '  Fixed',
      '    medium  No Content-Security-Policy         apps/web/public/_headers:26',
      '            GET / and GET /health still answer as they did before the fix',
      '',
      '  To review',
      '    medium  No X-Content-Type-Options header   apps/resolver/scripts/ollama-gate.mjs:58',
      '    medium  No Referrer-Policy header          apps/resolver/scripts/ollama-gate.mjs:58',
      '            not tested: this run started apps/web, not apps/resolver',
      '',
      '  Not checked',
      '    14 route checks in apps/resolver           Trimates can’t read Hono routes yet',
      '    Known vulnerabilities in 607 packages      no advisory file',
      '    4 routes that change data, after the fix   no example request to compare',
      '',
      '  Saved on trimates/kerckhoffs/fqsfd23p. Nothing in your folder changed.',
      '',
      '  1 confirmed issue',
    ]);
  });

  it('keeps what is only to be looked at apart from the problems, and says which routes were not followed', () => {
    const part: PartResult = {
      inspector: 'kerckhoffs',
      findings: [
        k({ rule: 'unauthenticated-write', severity: 'high', file: 'src/index.ts', line: 4, proof: { state: 'couldnt-test', reason: WEB_ONLY } }),
        k({ rule: 'csrf', severity: 'info', file: 'src/index.ts', line: 9, look: 'by-hand' }),
        k({ rule: 'owner-word', severity: 'info', file: 'src/index.ts', line: 7, look: 'owner-word' }),
        k({ rule: 'routes-not-judged', severity: 'info', file: 'src/deep/x.ts', line: 3, notRun: { what: 'routes', framework: 'Hono', app: '.', checks: 2, left: 3 } }),
        k({ rule: 'routes-not-judged', severity: 'info', file: 'apps/b/package.json', line: 3, notRun: { what: 'routes', framework: 'Fastify', app: 'apps/b', checks: 14 } }),
      ],
    };
    const said = text(reportLines({ parts: [part], plan: PLAN }, 110));
    expect(said[0]).toBe('● Kerckhoffs · 1 to review · 2 to check by hand');
    expect(said.slice(said.indexOf('  Check by hand'), said.indexOf('  Check by hand') + 3)).toEqual([
      '  Check by hand',
      '    info  Taken on your word                 src/index.ts:7',
      '    info  No cross-site request protection   src/index.ts:9',
    ]);
    expect(flat(reportLines({ parts: [part], plan: PLAN }, 110))).toMatch(/3 Hono routes in this folder +Trimates couldn’t follow them for 2 checks 14 route checks in apps\/b +Trimates can’t read Fastify routes yet/);
    expect(flat(progressLine(part, undefined, 110))).toBe('● Kerckhoffs · 1 issue · 2 to check by hand · 14 checks not run · 3 routes not followed');
  });

  it('keeps good practice apart from the problems and from what is to check by hand, seen live or not', () => {
    const findings = [
      k({ rule: 'csrf', severity: 'info', file: 'src/index.ts', line: 9, look: 'by-hand' }),
      k({ rule: 'nosniff', severity: 'info', file: 'src/index.ts', line: 2, look: 'good-practice', proof: { state: 'proved' } }),
      k({ rule: 'referrer-policy', severity: 'info', file: 'src/index.ts', line: 2, look: 'good-practice' }),
    ];
    const part: PartResult = { inspector: 'kerckhoffs', findings };
    const said = text(reportLines({ parts: [part], plan: PLAN }, 110));
    expect(said[0]).toBe('● Kerckhoffs · 1 to check by hand · 2 good practice');
    expect(said).not.toContain('  Proved');
    expect(said.slice(said.indexOf('  Good practice'), said.indexOf('  Good practice') + 3).map((l) => l.replace(/ +/g, ' '))).toEqual([' Good practice', ' info No X-Content-Type-Options header src/index.ts:2', ' info No Referrer-Policy header src/index.ts:2']);
    expect(flat(progressLine(part, undefined, 110))).toBe('● Kerckhoffs · 0 issues · 1 to check by hand · 2 good practice');
    expect(text(reportLines({ parts: [{ ...part, findings: findings.slice(1) }], plan: PLAN }, 110))[0]).toBe('● Kerckhoffs · no problems found · 2 good practice');
  });

  it('puts the path under the title when the window is narrow, and cuts nothing off', () => {
    for (const width of [77, 60, 40]) {
      const lines = reportLines({ parts: [GROSHER], plan: PLAN, compared: COMPARED }, width);
      for (const l of lines) expect([...lineText(l)].length, `${width}: ${lineText(l)}`).toBeLessThanOrEqual(width);
      expect(text(lines).join('\n').replace(/\n\s*/g, '')).toContain('apps/resolver/scripts/ollama-gate.mjs:58');
      expect(flat(lines)).toContain('No X-Content-Type-Options header');
      expect(flat(lines)).toContain('Trimates can’t read Hono routes yet');
    }
    const narrow = text(reportLines({ parts: [GROSHER], plan: PLAN, compared: COMPARED }, 77));
    expect(narrow.slice(narrow.indexOf('  To review'), narrow.indexOf('  To review') + 6)).toEqual([
      '  To review',
      '    medium  No X-Content-Type-Options header',
      '            apps/resolver/scripts/ollama-gate.mjs:58',
      '    medium  No Referrer-Policy header',
      '            apps/resolver/scripts/ollama-gate.mjs:58',
      '            not tested: this run started apps/web, not apps/resolver',
    ]);
  });

  it('says each severity in words, in colour only beside the word, and paths in full in blue', () => {
    const lines = reportLines({ parts: [GROSHER], plan: PLAN, compared: COMPARED }, 102);
    const seg = (t: string) => lines.flat().find((s) => s.text.trim() === t)!;
    expect(seg('medium').color).toBe(AMBER);
    expect(seg('Fixed').color).toBe(SUCCESS);
    expect(seg('apps/web/public/_headers:26').color).toBe('#79B8FF');
    const high = reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [k({ rule: 'sql-concat', severity: 'high', file: 'src/db.ts', line: 3 })] }], plan: { ...PLAN, fix: false } }, 102).flat();
    expect(high.find((s) => s.text.trim() === 'high')!.color).toBe(ERROR);
  });

  it('gives findings with the same title in the same file one row, most severe first, and a reason neighbours share once', () => {
    const part: PartResult = {
      inspector: 'kerckhoffs',
      findings: [
        k({ rule: 'unsafe-url-scheme', severity: 'high', file: 'src/components/StoreMap.tsx', line: 454, proof: { state: 'couldnt-test', reason: 'Kerckhoffs has no live probe for it' } }),
        k({ rule: 'lockfile-missing', severity: 'low', file: 'package.json', line: 1, proof: { state: 'couldnt-test', reason: 'Kerckhoffs has no live probe for it' } }),
        k({ rule: 'unsafe-url-scheme', severity: 'high', file: 'src/components/StoreMap.tsx', line: 448, proof: { state: 'couldnt-test', reason: 'Kerckhoffs has no live probe for it' } }),
      ],
    };
    expect(text(reportLines({ parts: [part], plan: { ...PLAN, fix: false } }, 102))).toEqual([
      '● Kerckhoffs · 3 to review',
      '',
      '  To review',
      '    high  Unchecked URL in a link or redirect   src/components/StoreMap.tsx:448, 454',
      '    low   No lockfile                           package.json:1',
      '          not tested: Kerckhoffs has no live probe for it',
      '',
      '  Nothing in your folder changed.',
      '',
      '  No confirmed issues · 3 to review',
    ]);
  });

  it('never says proved, fixed or ruled out of what the run did not show, and says why each finding was not tested', () => {
    const part: PartResult = {
      inspector: 'kerckhoffs',
      findings: [
        k({ rule: 'sql-concat', severity: 'high', file: 'src/a.ts', line: 1, proof: { state: 'couldnt-test', reason: 'the login needs a second factor' } }),
        k({ rule: 'nosniff', file: 'src/b.ts', line: 2, proof: { state: 'not-reproducible' } }),
        k({ rule: 'csrf', severity: 'low', file: 'src/c.ts', line: 3, proof: { state: 'couldnt-test', reason: 'the copy of the app has no mail server' } }),
      ],
    };
    const shown = text(reportLines({ parts: [part], plan: { ...PLAN, fix: false } }, 102)).join('\n');
    expect(shown).not.toMatch(/proved|fixed|✓/i);
    expect(shown).toContain('not tested: the login needs a second factor');
    expect(shown).toContain('not tested: the copy of the app has no mail server');
    expect(shown).toMatch(/Ruled out\n {4}medium {2}No X-Content-Type-Options header/);
    expect(shown.split('\n')[0]).toBe('● Kerckhoffs · 2 to review · 1 ruled out');
  });

  it('says a finding was seen though it is left to the person, and that a proof is from a copy without production mode', () => {
    const part: PartResult = {
      inspector: 'kerckhoffs',
      findings: [
        k({ rule: 'nosniff', file: 'GET /', proof: { state: 'couldnt-test', reason: 'seen on the copy, but its GATEKEEPER is from .env.example; check it by hand' } }),
        k({ rule: 'cors-origin', severity: 'high', file: 'GET /api', proof: { state: 'proved', unset: true } }),
      ],
    };
    const shown = text(reportLines({ parts: [part], plan: { ...PLAN, fix: false } }, 200)).join('\n');
    expect(shown).toContain('seen on the copy, but its GATEKEEPER is from .env.example');
    expect(shown).not.toContain('not tested: seen');
    expect(shown).toContain('seen on a copy that ran without NODE_ENV=production');
  });

  it('puts what a copy showed above what was only read, as seen and never as proved', () => {
    const reason = "Seen on the copy: GET /out sent the browser to another site. These settings were made up there: A, B. Whether yours stop it, Trimates can't tell.";
    const part: PartResult = {
      inspector: 'kerckhoffs',
      findings: [
        k({ rule: 'nosniff', severity: 'high', file: 'GET /', proof: { state: 'couldnt-test', reason: 'the login needs a second factor' } }),
        k({ rule: 'unsafe-url-scheme', severity: 'info', look: 'by-hand', file: 'a.js', line: 3, proof: { state: 'couldnt-test', saw: true, reason } }),
      ],
    };
    const lines = text(reportLines({ parts: [part], plan: { ...PLAN, fix: false } }, 300));
    const shown = lines.join('\n');
    expect(lines[0]).toBe('● Kerckhoffs · 1 seen on a copy, not proved · 1 to review');
    expect(shown.indexOf('Seen on a copy')).toBeLessThan(shown.indexOf('To review'));
    expect(shown).toContain(reason);
    expect(shown).not.toMatch(/not tested: Seen|\d problems? proved/);
  });

  it('says why a finding was ruled out, and that one was seen only on the dev server', () => {
    const part: PartResult = {
      inspector: 'kerckhoffs',
      findings: [
        k({ rule: 'nosniff', file: 'GET /', proof: { state: 'not-reproducible', reason: "your live site already sends this (apps/web/public/_headers:42); only the dev server doesn't" } }),
        k({ rule: 'cors-origin', severity: 'high', file: 'GET /api', proof: { state: 'proved', dev: true } }),
      ],
    };
    const shown = text(reportLines({ parts: [part], plan: { ...PLAN, fix: false } }, 140)).join('\n');
    expect(shown).toContain("your live site already sends this (apps/web/public/_headers:42); only the dev server doesn't");
    expect(shown).toContain('seen only on the dev server, which your live site does not run');
  });

  it('puts a policy fix that blocks addresses of unknown use under To check, never Fixed, with the hosts and Report-Only', () => {
    const checked = { routes: ['GET /'], answers: [], check: { hosts: ['js.stripe.com', 'www.googletagmanager.com'], unread: [] } };
    const f = k({ rule: 'csp-missing', file: 'apps/web/public/_headers', line: 26, proof: { state: 'proved' }, fix: { state: 'fixed', checked } });
    const lines = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [f] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 200));
    expect(lines[0]).toBe('● Kerckhoffs · 1 to check before merging');
    expect(lines).toContain('  To check');
    expect(lines.map((l) => l.trim()).join(' ')).toContain('Added a Content-Security-Policy. Check these before you merge: js.stripe.com, www.googletagmanager.com. To see on the live site what it would block before it blocks anything, ship it first as Content-Security-Policy-Report-Only.');
    // Advice: the fix itself enforces the policy, and the screen never says it was sent Report-Only.
    expect(lines.join(' ')).not.toMatch(/Sent first|was sent as/);
    // Relay 012: hosts seen only as words are a count, named when opened, never left out.
    const grosher = { ...f, fix: { state: 'fixed' as const, checked: { ...checked, check: { hosts: ['grosher-resolver.example.workers.dev', 'grosher.pages.dev'], text: ['schema.org', 'x.com', 'orcid.org'], unread: [] } } } };
    const shut = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [grosher] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 200)).map((l) => l.trim()).join(' ');
    expect(shut).toContain('Check these before you merge: grosher-resolver.example.workers.dev, grosher.pages.dev, and 3 more that look like links or text.');
    expect(shut).not.toContain('schema.org');
    const open = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [grosher] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 200, true)).map((l) => l.trim()).join(' ');
    expect(open).toContain('Check these before you merge: grosher-resolver.example.workers.dev, grosher.pages.dev; and, seen only as links or text: schema.org, x.com, orcid.org.');
    const onlyWords = { ...f, fix: { state: 'fixed' as const, checked: { ...checked, check: { hosts: [], text: ['schema.org'], unread: [] } } } };
    const lines2 = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [onlyWords] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 200));
    expect(lines2[0]).toBe('● Kerckhoffs · 1 to check before merging');
    expect(lines2.map((l) => l.trim()).join(' ')).toContain('Check these before you merge: 1 address that looks like links or text.');
    // Relay 013: what the code does with no address puts the fix under To check, the file named first.
    const closeUps = { ...f, fix: { state: 'fixed' as const, checked: { ...checked, check: { hosts: [], uses: ['public/basis/basis_transcoder.js builds code from strings with Function, which it forbids (script-src)'], unread: [] } } } };
    const lines3 = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [closeUps] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 200));
    expect(lines3[0]).toBe('● Kerckhoffs · 1 to check before merging');
    expect(lines3.map((l) => l.trim()).join(' ')).toContain("Added a Content-Security-Policy. It forbids what these files do, if a page loads them: public/basis/basis_transcoder.js builds code from strings with Function, which it forbids (script-src). Check that this still works.");
    const loose = { ...f, fix: { state: 'fixed' as const, checked: { ...checked, check: { hosts: [], unsafe: ['unsafe-eval' as const, 'no-policy' as const], unread: [] } } } };
    const lines4 = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [loose] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 200));
    expect(lines4[0]).toBe('● Kerckhoffs · 1 to check before merging');
    expect(lines4.map((l) => l.trim()).join(' ')).toContain("Added a Content-Security-Policy. Its policy lets scripts run code from strings ('unsafe-eval'), which it did not before the fix: check why before you merge. A page that sent a Content-Security-Policy before the fix sends none after it: check why before you merge.");
    // Relay 013: a fix beside project checks that told nothing is never Fixed; one beside checks that pass says so.
    const notTold = { ...f, fix: { state: 'fixed' as const, checked: { ...checked, own: { passed: 2, unchecked: ['Close-up gate (it failed before the fix too)'] } } } };
    const lines5 = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [notTold] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 200));
    expect(lines5[0]).toBe('● Kerckhoffs · 1 to check before merging');
    expect(lines5.map((l) => l.trim()).join(' ')).toContain("The project's own checks did not all tell whether it still works: Close-up gate (it failed before the fix too).");
    const told = { ...f, fix: { state: 'fixed' as const, checked: { routes: ['GET /'], answers: [{ route: 'GET /', status: 200, signIn: false }], own: { passed: 3, unchecked: [] } } } };
    const lines6 = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [told] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 200)).map((l) => l.trim()).join(' ');
    expect(lines6).toContain("GET / still answers as it did before the fix; the project's own 3 checks pass after it");
    expect(lines6).not.toContain('to check');
    // Fresh review of 246c7fb2: a fix whose record of what was checked was lost read as Fixed.
    const lost = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [{ ...f, fix: { state: 'fixed' as const } }] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 200));
    expect(lost).toContain('  To check');
    expect(lost).not.toContain('  Fixed');
    const unread = { ...f, fix: { state: 'fixed' as const, checked: { ...checked, check: { hosts: [], unread: ['a file over 16 MB'] } } } };
    expect(text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [unread] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 200)).map((l) => l.trim()).join(' ')).toContain('Added a Content-Security-Policy, and not everything the app ships was checked against it. Not checked: a file over 16 MB.');
  });

  it('says what rows showed, before a fix and after it', () => {
    const size = { first: 2, few: 750, many: 2250 };
    const counted = { of: 'rows' as const, on: ['GET /lists'], reason: 'r', who: 'nobody', routes: [{ route: 'GET /lists', ids: ['1'], grew: ['1'], number: size, rows: size, bytes: size, tables: ['lists'] }], tables: { lists: 20_000 } };
    const list: ProvedFinding = { ...k({ rule: 'unbounded-query', file: 'a.js', line: 2, proof: { state: 'proved' } }), inspector: 'erlang', counted };
    const shown = (f: ProvedFinding, expanded = false) => flat(reportLines({ parts: [{ inspector: 'erlang', findings: [f] }], plan: { ...PLAN, parts: [{ inspector: 'erlang' }] } }, 400, expanded));
    expect(shown(list)).toContain('GET /lists: 750 rows, and 2,250 with more in the tables');
    const fixed = shown({ ...list, fix: { state: 'fixed', checked: { routes: ['GET /lists'], answers: [], counted: { of: 'rows', before: { few: 750, many: 2250 }, after: { few: 200, many: 200 }, loose: true } } } });
    expect(fixed).toContain('750 rows, and 2,250 with more in the tables. Counted again: 200 rows, and 200 with more');
    expect(fixed).toContain('can change places');
    expect(fixed).not.toContain('found it by reading');
  });

  it('says near the top, and once, that the security check did not finish, and beside a counted fix that security was not checked', () => {
    const why = "the app answered, but the security check (Kerckhoffs) ran out of memory reading the project in the VM and did not finish, which is Trimates' own failure and not the app's";
    const k1 = (app?: string) => k({ rule: 'cors-origin', severity: 'high', file: `${app ? `${app}/` : ''}a.js`, line: 2, proof: { state: 'couldnt-test', reason: why }, ...(app ? { app } : {}) });
    const shown = (part: PartResult) => text(reportLines({ parts: [part], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 400));
    const one = shown({ inspector: 'kerckhoffs', findings: [k1()], unproved: why, unfinished: why });
    expect(one.slice(0, 2).join(' ')).toContain('The app answered, but the security check (Kerckhoffs) ran out of memory');
    expect(one.join('\n').split('ran out of memory')).toHaveLength(2);
    expect(shown({ inspector: 'kerckhoffs', findings: [k1()], unproved: why }).join('\n')).toContain('Why none was tried');
    const two = shown({ inspector: 'kerckhoffs', findings: [k1('api'), k1('web')], unfinished: `api: ${why}; web: ${why}` });
    expect(two[1]).toContain('api: the app answered');
    expect(two.join('\n').split('ran out of memory')).toHaveLength(3);
    const again = { of: 'rows' as const, before: { few: 750, many: 2250 }, after: { few: 200, many: 200 } };
    const fixed = (over: object) => flat(reportLines({ parts: [{ inspector: 'erlang', findings: [{ ...k({ rule: 'unbounded-query', file: 'a.js', line: 2, proof: { state: 'proved' } }), inspector: 'erlang', fix: { state: 'fixed', checked: { routes: ['GET /lists'], answers: [], counted: again, ...over } } }] }], plan: { ...PLAN, parts: [{ inspector: 'erlang' }] } }, 400));
    expect(fixed({ counted: undefined, read: 'erlang', notRead: ["Kerckhoffs: the old commits weren't there"] })).toContain("It was checked by reading the code only, and these parts were not read, before the fix or after it: Kerckhoffs: the old commits weren't there.");
    const sizes = { files: 2, before: 680_123, after: 204_000, packed: 2, newly: 2 };
    for (const over of [{ sizes }, { sizes, counted: undefined, read: 'erlang' }, { sizes, counted: undefined, read: 'erlang', own: { passed: 0, unchecked: ['pnpm test'] } }]) expect(fixed(over).split('680,123 bytes before the change and 204,000 after it')).toHaveLength(2);
    expect(fixed({ unprobed: true })).toContain('To check');
    expect(fixed({ unprobed: true })).toContain('Not checked on the copy: security.');
    expect(fixed({ unprobed: 'read-in-part' })).toContain('Not checked on the copy: security, and only part of the code was read again.');
    expect(fixed({})).not.toContain('Not checked on the copy');
  });

  it('lists proved findings for a run without fixes, and what is still open with why the attempts failed', () => {
    const proved = k({ rule: 'cors-origin', severity: 'high', file: 'server.js', line: 2, proof: { state: 'proved' }, seen: ['GET /orders'] });
    expect(text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [proved] }], plan: { ...PLAN, fix: false } }, 102)).slice(0, 4)).toEqual(['● Kerckhoffs · 1 problem proved', '', '  Proved', '    high  Any site can read its answers   server.js:2']);
    const open = { ...proved, fix: { state: 'open' as const, attempts: 3, reason: 'the live probe still sees it' } };
    expect(text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [open] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] } }, 102))).toEqual([
      '● Kerckhoffs · 1 still open',
      '',
      '  Still open',
      '    high  Any site can read its answers   server.js:2',
      '          3 attempts: the live probe still sees it',
      '',
      '  No fix held, so no branch was made. Nothing in your folder changed.',
      '',
      '  1 confirmed issue',
    ]);
  });

  it('says for each of the three what it did and did not do, in the same place, and one with nothing to look at without a cross', () => {
    const plan = { ...PLAN, fix: false, parts: [{ inspector: 'kerckhoffs' as const, reads: 'the code at 1a2b3c4' }, { inspector: 'erlang' as const, reads: 'the code at 1a2b3c4' }, { inspector: 'itten' as const, reads: 'the page at http://localhost:5173/' }] };
    const proved = k({ rule: 'cors-origin', severity: 'high', file: 'server.js', line: 2, proof: { state: 'proved' } });
    const second = (parts: PartResult[]) => parts.map((p) => text(reportLines({ parts: [p], plan }, 400))[1]);
    expect(second([{ inspector: 'kerckhoffs', findings: [proved] }, { inspector: 'erlang', findings: [] }, { inspector: 'itten', findings: [] }])).toEqual([
      '  Read the code at 1a2b3c4, and tried what it found on a running copy of the app.',
      '  Read the code at 1a2b3c4. No load was sent to the app.',
      '  Measured the page at http://localhost:5173/ on phone, tablet and desktop widths. No other page was opened.',
    ]);
    expect(second([{ inspector: 'kerckhoffs', findings: [k({ rule: 'cors-origin', severity: 'high', file: 'server.js', line: 2 })] }])).toEqual(['  Read the code at 1a2b3c4.']);
    expect(second([{ inspector: 'kerckhoffs', findings: [], routesSeen: 71 }, { inspector: 'kerckhoffs', findings: [], routesSeen: 1 }, { inspector: 'kerckhoffs', findings: [], routesSeen: 0 }, ...([[62, 62, 61, 0], [487, 483, 206, 206], [9, 9, 9, 2], [4, 4, 0, 0]] as const).map(([routesSeen, of, toTheEnd, withDoubt]) => ({ inspector: 'kerckhoffs' as const, findings: [], routesSeen, routesFollowed: { of, toTheEnd, withDoubt } }))])).toEqual([
      '  Read the code at 1a2b3c4. It saw 71 routes in the code. How far it could follow them isn’t known. There may be more that it can’t see.',
      '  Read the code at 1a2b3c4. It saw 1 route in the code. How far it could follow it isn’t known. There may be more that it can’t see.',
      '  Read the code at 1a2b3c4. It saw no routes in the code, so if this app answers requests, none of them was checked.',
      '  Read the code at 1a2b3c4. It saw 62 routes in the code and followed 61 to the end. There may be more that it can’t see.',
      '  Read the code at 1a2b3c4. It saw 487 routes in the code and followed 206 to the end, each with a step it couldn’t read in full. How far it could follow 4 of them isn’t known. There may be more that it can’t see.',
      '  Read the code at 1a2b3c4. It saw 9 routes in the code and followed all of them to the end, 2 of those with a step it couldn’t read in full. There may be more that it can’t see.',
      '  Read the code at 1a2b3c4. It saw 4 routes in the code and followed none to the end. There may be more that it can’t see.',
    ]);
    expect(second([[0, 2], [0, 1], [4, 1]].map(([routesSeen, routesApart]) => ({ inspector: 'kerckhoffs' as const, findings: [], routesSeen: routesSeen!, routesApart: routesApart! })))).toEqual([
      '  Read the code at 1a2b3c4. It saw 2 routes in the code, and no address it could ask them at. There may be more that it can’t see.',
      '  Read the code at 1a2b3c4. It saw 1 route in the code, and no address it could ask it at. There may be more that it can’t see.',
      '  Read the code at 1a2b3c4. It saw 4 routes in the code. How far it could follow them isn’t known. 1 more has no address it could ask. There may be more that it can’t see.',
    ]);
    expect(text(reportLines({ parts: [{ inspector: 'itten', findings: [], couldntTest: 'this project has no page to look at', nothing: true }], plan }, 120))[0]).toBe('● Itten · this project has no page to look at');
  });

  it('says a part that could not test at all, with its reason, and judges none of its findings', () => {
    const part: PartResult = { inspector: 'itten', findings: [k({ inspector: 'itten', rule: 'contrast', file: 'body', proof: { state: 'proved' } })], couldntTest: 'the dev server at localhost:3000 never answered' };
    const lines = reportLines({ parts: [part], plan: { ...PLAN, fix: false } }, 102);
    expect(text(lines)[0]).toBe('✗ Itten · couldn’t test: the dev server at localhost:3000 never answered');
    expect(text(lines).join('\n')).not.toMatch(/proved|contrast/i);
  });

  it('says when the copy of the app could not be tried, once, and still lists what is left to review', () => {
    const part: PartResult = { inspector: 'kerckhoffs', unproved: 'the copy in the VM could not be tried: Lima is not installed', findings: [k({ rule: 'sql-concat', severity: 'high', file: 'src/a.ts', line: 1, proof: { state: 'couldnt-test', reason: 'x' } })] };
    const shown = text(reportLines({ parts: [part], plan: { ...PLAN, fix: false } }, 102));
    expect(shown[0]).toBe('● Kerckhoffs · 1 problem found by reading the code, none tried on the running app');
    expect(shown).toContain('  Found in the code');
    expect(shown).toContain('  Why none was tried   the copy in the VM could not be tried: Lima is not installed');
    expect(shown.join('\n')).not.toMatch(/not tested:|What you can do/);
  });

  // lurker as it was read: many kinds of finding over many files, one secret in a test file, and an app that
  // did not start for a setting.
  const LURKER: PartResult = {
    inspector: 'kerckhoffs',
    unproved: 'the top-level package did not answer in the VM after npm start: [lurker] fatal: LURKER_APNS_KEY must be a value starting with -----BEGIN',
    findings: [
      ...Array.from({ length: 23 }, (_, i) => k({ rule: 'sql-concat', severity: 'high', file: `server/db/t${i % 6}.ts`, line: 10 + i })),
      ...Array.from({ length: 20 }, (_, i) => k({ rule: 'csrf', severity: 'high', file: `server/routes/r${i}.ts`, line: 5 })),
      k({ rule: 'auth-rate-limit', severity: 'high', file: 'server/routes/node.ts', line: 170 }),
      k({ rule: 'auth-rate-limit', severity: 'high', file: 'server/routes/oauth.ts', line: 245 }),
      k({ rule: 'secret-in-repo', severity: 'high', file: 'server/utils/clientCert.test.ts', line: 162 }),
      ...['error-detail', 'csp-missing', 'referrer-policy', 'stack-headers', 'nosniff', 'frame-ancestors', 'secret-in-log', 'cookie-flags'].map((rule, i) => k({ rule, file: `server/m${i}.ts`, line: 1 })),
    ].map((f) => ({ ...f, proof: { state: 'couldnt-test' as const, reason: 'x' } })),
  };

  it('names a few folders whose routes were not read, code that ships first, and counts the rest until opened', () => {
    const notRun = { what: 'routes' as const, framework: 'Fastify' };
    const at = (dir: string) => k({ rule: 'csrf', severity: 'info', file: `${dir}/package.json`, notRun });
    const part: PartResult = { inspector: 'kerckhoffs', findings: [...Array.from({ length: 30 }, (_, i) => at(`tools/fixtures/f${i}`)), at('apps/api')] };
    const shown = text(reportLines({ parts: [part], plan: PLAN }, 140)).filter((l) => /route check/i.test(l)).map((l) => l.trim().replace(/\s{2,}/g, ' | '));
    expect(shown).toHaveLength(4);
    expect(shown[0]).toBe('1 route check in apps/api | Trimates can’t read Fastify routes yet');
    expect(shown[3]).toBe('Route checks in 28 more folders, all test files | Ctrl+O shows them');
    expect(text(reportLines({ parts: [part], plan: PLAN }, 140, true)).filter((l) => /route check in/.test(l))).toHaveLength(31);
  });

  it('counts a fault in many places once, and says apart the place that was proved', () => {
    const at = (file: string, more: Partial<ProvedFinding> = {}) => k({ rule: 'error-detail', file, line: 4, joined: 'error-detail 0', ...more });
    const shown = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [at('a.ts', { proof: { state: 'proved' } }), at('b.ts'), at('c.ts')] }], plan: { ...PLAN, fix: false } }, 140)).join('\n');
    expect(shown).toContain('1 problem proved · 1 to review');
    expect(shown).toMatch(/Proved[^]*a\.ts:4[^]*To review[^]*b\.ts:4; c\.ts:4/);
  });

  describe('with issues in tests and examples', () => {
    const apart = (file: string, more: Partial<ProvedFinding> = {}) => k({ rule: 'sql-concat', severity: 'high', file, line: 3, standsIn: 'test', ...more });
    const own = k({ rule: 'csrf', file: 'src/a.ts', line: 1 });
    const gap = k({ rule: 'jwt-verify', file: 'package.json', severity: 'info', notRun: { what: 'routes', framework: 'Hono' } });
    const shownOf = (findings: ProvedFinding[], expanded = false, more: Partial<PartResult> = {}) => text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings, ...more }], plan: { ...PLAN, fix: false } }, 120, expanded));

    it("counts the app's alone in the first line, and tells of the others in one line, below its issues and above what was not checked", () => {
      const shown = shownOf([apart('fixtures/a.ts'), apart('fixtures/b.ts'), apart('examples/c.ts', { standsIn: 'example' }), own, gap]);
      expect(shown[0]).toBe('● Kerckhoffs · 1 to review');
      const line = shown.indexOf("  3 issues in tests and examples. They don't count as your app's.");
      expect(line).toBeGreaterThan(shown.findIndex((l) => l.includes('src/a.ts:1')));
      expect(line).toBeLessThan(shown.indexOf('  Not checked'));
      expect(shown.join('\n')).not.toMatch(/fixtures|examples\/|SQL built/);
    });
    it('opens them with the rest, under that line', () => {
      const shown = shownOf([apart('fixtures/a.ts'), own], true);
      const line = shown.indexOf("  1 issue in tests and examples. It doesn't count as your app's.");
      expect(line).toBeGreaterThan(0);
      expect(shown.findIndex((l) => l.includes('fixtures/a.ts:3'))).toBeGreaterThan(line);
      expect(shown.join('\n')).not.toContain(', in test files');
      const more = 'Some checks skip tests and examples, so there may be more issues in them than are listed here.';
      expect(shown[line + 1]).toBe(`  ${more}`);
      expect(shownOf([apart('fixtures/a.ts'), own]).join('\n')).not.toContain(more);
      expect(shownOf([own], true).join('\n')).not.toContain(more);
    });
    it('says that the app has no problems where only they do', () => {
      expect(shownOf([apart('fixtures/a.ts')])[0]).toBe('● Kerckhoffs · no problems found');
      expect(shownOf([apart('fixtures/a.ts')], false, { unproved: 'it did not start' })[0]).toBe('● Kerckhoffs · no problems found by reading the code');
    });
    it('tells of them once where there are several apps', () => {
      const shown = shownOf([{ ...own, app: 'a' }, { ...own, app: 'b' }, apart('fixtures/a.ts', { app: 'a' }), apart('fixtures/b.ts')]);
      expect(shown.filter((l) => l.includes('in tests and examples'))).toEqual(["  2 issues in tests and examples. They don't count as your app's."]);
    });
    it('shows one that was fixed, since the person asked for it, as any other fix', () => {
      const shown = shownOf([apart('fixtures/a.ts', { proof: { state: 'proved' }, fix: { state: 'fixed' } })]);
      expect(shown[0]).toBe('● Kerckhoffs · 1 to check before merging');
      expect(shown.join('\n')).not.toContain('in tests and examples');
    });
    it('leaves them out of the count while the run goes on', () => {
      const said = flat([...progressLine({ inspector: 'kerckhoffs', findings: [own, apart('fixtures/a.ts')] }, undefined, 120)]);
      expect(said).toContain('1 issue');
    });
  });

  it('gives each kind of finding one row, says how many places when they are many, and puts test files last', () => {
    const shown = text(reportLines({ parts: [LURKER], plan: { ...PLAN, fix: false } }, 140));
    expect(shown[0]).toBe('● Kerckhoffs · 53 problems found by reading the code, and 1 in test files, none tried on the running app');
    const rows = shown.slice(shown.indexOf('  Found in the code') + 1, shown.indexOf(''  , shown.indexOf('  Found in the code')));
    expect(rows.map((l) => l.trim().replace(/\s{2,}/g, ' | '))).toEqual([
      'high | SQL built from the request | 23 places in 6 files in server/db',
      'high | No cross-site request protection | 20 places in 20 files in server/routes',
      'high | No limit on sign-in attempts | server/routes/node.ts:170; server/routes/oauth.ts:245',
      'medium | Errors show internal details | server/m0.ts:1',
      'medium | No Content-Security-Policy | server/m1.ts:1',
      'medium | No Referrer-Policy header | server/m2.ts:1',
      'medium | Headers name the server’s software | server/m3.ts:1',
      '5 more kinds, in 5 places | Ctrl+O shows them',
    ]);
    // The rows' places add up to the headline's count.
    expect(23 + 20 + 2 + 4 + 5).toBe(54);
    // A row's files are named only while they fit; past that, how many and where.
    const long = k({ rule: 'html-sink', severity: 'high', file: 'apps/landing/main.js', line: 198 });
    const wide = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [long, { ...long, file: 'apps/web/src/viewer/markdown-view.tsx', line: 144 }, { ...long, file: 'apps/web/src/settings/a-long-file-name.tsx', line: 7 }] }], plan: { ...PLAN, fix: false } }, 110));
    expect(wide).toContain('    high  Unsanitised HTML put into the page   3 places in 3 files in apps');
    // Every row is a Ctrl+O away, the secret in a test file last, and each finding with its own file and line.
    const opened = text(reportLines({ parts: [LURKER], plan: { ...PLAN, fix: false } }, 140, true));
    const titles = opened.filter((l) => /^ {4}(high|medium)/.test(l)).map((l) => l.trim().split(/\s{2,}/)[1]);
    expect(titles).toHaveLength(12);
    expect(titles.at(-1)).toBe('Secret in the repository, in test files');
    expect(flat(reportLines({ parts: [LURKER], plan: { ...PLAN, fix: false } }, 140, true))).toContain('sql-concat in server/db/t0.ts:10');
  });

  it('ends a part whose app did not start with why, and the one thing to do only when Trimates knows it', () => {
    const shown = text(reportLines({ parts: [LURKER], plan: { ...PLAN, fix: false } }, 140));
    expect(shown.slice(-8, -4)).toEqual([
      '',
      '  Why it didn’t start   the top-level package did not answer in the VM after npm start: [lurker] fatal: LURKER_APNS_KEY must be a value',
      '                        starting with -----BEGIN',
      '  What you can do       Set LURKER_APNS_KEY in .env.example to a value of the form it needs',
    ]);
    const bun = text(reportLines({ parts: [{ ...LURKER, unproved: 'Trimates started none of the 6 apps it found: each installs with Bun, which Trimates does not run in the VM yet' }], plan: { ...PLAN, fix: false } }, 140)).join('\n');
    expect(bun).toContain('Why it didn’t start   Trimates started none of the 6 apps it found');
    expect(bun).not.toMatch(/What you can do|nothing (?:today|yet)/);
    // Nothing went wrong here, so it reads as no failure.
    const library = text(reportLines({ parts: [{ ...LURKER, unproved: 'Trimates found no command that starts an app here, and the code looks like a library' }], plan: { ...PLAN, fix: false } }, 140)).join('\n');
    expect(library.replace(/\s+/g, ' ')).toContain('Not started Trimates found no command that starts an app here, and the code looks like a library');
    expect(library.replace(/\s+/g, ' ')).toContain('What you can do If there is an app, add its start command to TRIMATES.md under ## Start command, then type /run again');
    expect(library).not.toMatch(/didn’t start/);
    for (const width of [40, 60]) for (const l of reportLines({ parts: [LURKER], plan: { ...PLAN, fix: false } }, width)) expect([...lineText(l)].length).toBeLessThanOrEqual(width);
  });

  it('says under each app why it was not tried, with the one thing to do when Trimates knows it', () => {
    const why = 'apps/api did not answer in the VM after npm start: it needs Redis, and nothing in the repository said so: name it in TRIMATES.md under ## Services';
    const part: PartResult = { inspector: 'kerckhoffs', findings: [k({ rule: 'sql-concat', severity: 'high', file: 'apps/api/a.ts', line: 1, app: 'apps/api', proof: { state: 'couldnt-test', reason: why } }), k({ rule: 'csrf', file: 'apps/web/b.ts', line: 2, app: 'apps/web', proof: { state: 'couldnt-test', reason: 'apps/web did not answer in the VM after npm start: it stopped before it listened on any port and printed nothing, so Trimates does not know why' } })] };
    const shown = flat(reportLines({ parts: [part], plan: { ...PLAN, fix: false } }, 120));
    expect(shown).toContain(`not tested: ${why}. What you can do: Add redis to TRIMATES.md, under ## Services`);
    expect(shown).toContain('so Trimates does not know why');
    // One for the app whose build comes first, one for the app that stopped and printed nothing.
    expect(shown.split('What you can do')).toHaveLength(3);
    expect(shown).toContain('Run its start command in a fresh clone');
  });

  it('knows the one thing to do for the reasons the VM gives, and says nothing for the rest', () => {
    expect(whatYouCanDo("Trimates could not tell how to start the app: package.json has no start or dev script")).toBe('Add the command that starts it to TRIMATES.md, under ## Start command');
    expect(whatYouCanDo('x: it needs MySQL, and nothing in the repository said so: name it in TRIMATES.md under ## Services')).toBe('Add mysql to TRIMATES.md, under ## Services');
    expect(whatYouCanDo('apps/api did not answer in the VM after npm start: it needs Redis, and nothing in the repository said so: name it in TRIMATES.md under ## Services')).toBe('Add redis to TRIMATES.md, under ## Services');
    expect(whatYouCanDo('the top-level package did not answer in the VM after pnpm dev: it stopped before it listened on any port; its last line was "[ERROR] The entry-point file at \'dist/app.mjs\' was not found.", and Trimates does not know more')).toBe('Put its build before the start command in TRIMATES.md, under ## Start command');
    expect(whatYouCanDo('x: its start command runs bun, which is not installed in the VM: give a start command that runs on Node')).toBe('Put a start command that runs on Node in TRIMATES.md, under ## Start command');
    expect(whatYouCanDo('x: it stopped before it listened on any port and printed nothing, so Trimates does not know why')).toBe('Run its start command in a fresh clone, with only what .env.example sets, to see why');
    expect(whatYouCanDo('x: it ran for 120 s without listening on any port')).toBe('If this is a server, put the command that starts it in TRIMATES.md, under ## Start command');
    expect(whatYouCanDo('x: a module could not be found (apps/api/dist/main.js): the install or build may not have made it')).toBe('Put its build before the start command in TRIMATES.md, under ## Start command');
    expect(whatYouCanDo('x: it needs MongoDB, and nothing in the repository said so: name it in TRIMATES.md under ## Services')).toBe('Add mongodb to TRIMATES.md, under ## Services');
    expect(whatYouCanDo('x: it needs RabbitMQ, which Trimates does not run in the VM yet, so it cannot prove this app')).toBeUndefined();
  });

  it('opens with Ctrl+O to each finding’s full message, its rule, and what was sent and seen', () => {
    const opened = flat(reportLines({ parts: [GROSHER], plan: PLAN, compared: COMPARED }, 102, true));
    expect(opened).toContain('csp-missing');
    expect(opened).toContain('apps/web serves HTML, and its header configuration sets no Content-Security-Policy.');
    expect(opened).toContain('Trimates saw it live on GET / and GET /health; after the fix it ran the check on GET / and GET /health again and no longer saw it.');
    const closed = text(reportLines({ parts: [GROSHER], plan: PLAN, compared: COMPARED }, 102)).join('\n');
    expect(closed).not.toContain('csp-missing');
  });

  it('says when TRIMATES.md was saved, so “nothing changed” is never said of a folder that did change', () => {
    const lines = reportLines({ parts: [GROSHER], plan: PLAN, compared: COMPARED, savedStart: true }, 102);
    expect(flat(lines)).toMatch(/Saved on trimates\/kerckhoffs\/fqsfd23p\. In your folder, only TRIMATES\.md changed: it now holds the start command\.\s+1 confirmed issue$/);
    expect(flat(lines)).not.toContain('Nothing in your folder changed');
  });
});

describe('a report on several apps', () => {
  it('puts each app’s findings under its folder, in the order the apps were proved, and what no one app holds last', () => {
    const part: PartResult = {
      inspector: 'kerckhoffs',
      findings: [
        k({ app: 'apps/api', rule: 'csp-missing', file: 'apps/api/server.js', line: 1, proof: { state: 'proved' } }),
        k({ app: 'apps/api', rule: 'error-detail', file: 'apps/api/server.js', line: 4, proof: { state: 'couldnt-test', reason: 'no live probe' } }),
        k({ app: 'apps/web', rule: 'nosniff', file: 'apps/web/server.js', line: 1, proof: { state: 'proved' } }),
        k({ rule: 'known-vuln-dependency', severity: 'info', file: 'package-lock.json', line: 1, notRun: { what: 'advisories', packages: 12 } }),
      ],
    };
    expect(text(reportLines({ parts: [part] }, 100))).toEqual([
      '● Kerckhoffs · 2 problems proved · 1 to review',
      '',
      '  apps/api',
      '',
      '  Proved',
      '    medium  No Content-Security-Policy         apps/api/server.js:1',
      '',
      '  To review',
      '    medium  Errors show internal details       apps/api/server.js:4',
      '            not tested: no live probe',
      '',
      '  apps/web',
      '',
      '  Proved',
      '    medium  No X-Content-Type-Options header   apps/web/server.js:1',
      '',
      '  The whole repository',
      '',
      '  Not checked',
      '    Known vulnerabilities in 12 packages       no advisory file',
    ]);
  });

  it('draws one app’s findings as before, with no folder above them', () => {
    const part: PartResult = { inspector: 'kerckhoffs', findings: [k({ app: 'apps/api', rule: 'csp-missing', file: 'apps/api/server.js', line: 1, proof: { state: 'proved' } })] };
    expect(text(reportLines({ parts: [part] }, 100))).not.toContain('  apps/api');
  });
});

describe('a stopped run', () => {
  const stoppedPart: PartResult = { inspector: 'kerckhoffs', unproved: 'the copy in the VM could not be tried: the run was stopped while the app was being proved', findings: [k({ rule: 'csp-missing', file: 'server.js', line: 2, proof: { state: 'couldnt-test', reason: 'the copy in the VM could not be tried: the run was stopped while the app was being proved' } })] };

  it('says where it stopped, that the VM is gone once Lima says so, and that nothing changed, with no coloured dot', () => {
    const lines = reportLines({ parts: [stoppedPart], plan: { ...PLAN, fix: false }, stopped: { phase: 'prove', vms: [{ name: 'trimates-x', gone: true }] } }, 160);
    expect(text(lines)[0]).toBe('● Kerckhoffs · 1 to review');
    expect(lines[0]![0]).toMatchObject({ text: '● ', dim: true });
    expect(lines[0]![0]!.color).toBeUndefined();
    expect(text(lines).at(-1)).toBe('  Stopped before proving. The VM is gone and nothing changed. To go on from there, ask to continue the last run.');
    expect(text(lines).join('\n')).not.toMatch(/couldn.t test|not tested/);
  });

  it('never says the VM is gone when Lima still lists it, and says how to delete it', () => {
    expect(text(reportLines({ parts: [stoppedPart], plan: { ...PLAN, fix: false }, stopped: { phase: 'prove', vms: [{ name: 'trimates-x', gone: false }] } }, 260)).at(-1)).toBe('  Stopped before proving. The VM trimates-x may still be there: limactl delete -f trimates-x. Nothing changed. To go on from there, ask to continue the last run.');
  });

  it('marks no offer that was left out as something that went wrong', () => {
    const said = ['1 offer was left out and is on no branch: unbounded-query at a.js:1.', 'To be asked again, ask for the fixes again.', 'The last commit is no longer the one check abcdefgh read, so being asked again takes a new check.'];
    said.push('Trimates wrote a lock into itten.system.json, in a commit of its own', 'Trimates wrote locks into trimates.test.js, in the commit of the fix it belongs to');
    const shown = text(reportLines({ parts: [], plan: PLAN, notes: [...said, 'Another thing went wrong'] }, 260));
    expect(shown.filter((l) => /^[●✗] /.test(l))).toEqual([...said.map((n) => `● ${n}`), '✗ Another thing went wrong']);
  });

  it('says the stop once, not as an error for each fix it cut short', () => {
    const cut = 'could not be kept as a patch: the run was stopped before its checkout was ready';
    const open = k({ rule: 'nosniff', file: 'GET /', proof: { state: 'proved' }, fix: { state: 'open', attempts: 1, reason: 'it could not be reproved: the copy in the VM could not be tried: the run was stopped while the app was being proved' } });
    const shown = text(reportLines({ parts: [{ inspector: 'kerckhoffs', findings: [open] }], plan: { ...PLAN, parts: [{ inspector: 'kerckhoffs' }] }, notes: [`An attempt at nosniff ${cut}`, 'Another thing went wrong'], stopped: { phase: 'fix', vms: [] } }, 260)).join('\n');
    expect(shown).toContain('1 attempt, not checked: the run was stopped');
    expect(shown).not.toContain('kept as a patch');
    expect(shown).toContain('✗ Another thing went wrong');
    expect(shown).toContain('Stopped before the fixes were all checked. The changes it was trying were not kept. Nothing changed.');
  });

  it('says nothing of a VM when none was made, and what changed when something did', () => {
    expect(text(reportLines({ parts: [stoppedPart], plan: { ...PLAN, fix: false }, stopped: { phase: 'read', vms: [] } }, 102)).at(-1)).toBe('  Stopped before proving. Nothing changed. To go on from there, ask to continue the last run.');
    expect(text(reportLines({ parts: [stoppedPart], plan: PLAN, savedStart: true, stopped: { phase: 'fix', vms: [{ name: 'trimates-x', gone: true }] } }, 260)).at(-1)).toBe(
      '  Stopped before the fixes were all checked. Saved on trimates/kerckhoffs/fqsfd23p. The VM is gone, and in your folder only TRIMATES.md changed. To go on from there, ask to continue the last run.',
    );
  });
});

describe('a project Kerckhoffs can read little of', () => {
  const none: PartResult = { inspector: 'kerckhoffs', findings: [] };
  it('is never said to have no problems, and names what was not read', () => {
    const mostly = text(reportLines({ parts: [none], plan: { ...PLAN, unread: { languages: [{ name: 'Python', files: 201 }], mostly: true } } }, 110)).join('\n');
    expect(mostly.replace(/\n {2}(?=can’t)/, ' ')).toContain('Kerckhoffs · Trimates checks JavaScript, TypeScript and HTML, and most of this project is Python, which it can’t read');
    expect(mostly).toMatch(/Not checked\n +The code in 201 Python files +Trimates can’t read Python/);
    expect(mostly).not.toContain('no problems');
    const some = text(reportLines({ parts: [none], plan: { ...PLAN, unread: { languages: [{ name: 'Go', files: 1 }], mostly: false } } }, 110)).join('\n');
    expect(some).toContain('Kerckhoffs · no problems found in the code Trimates can read');
    expect(some).toContain('The code in 1 Go file');
    expect(text(reportLines({ parts: [none], plan: PLAN }, 110)).join('\n')).toContain('Kerckhoffs · no problems found');
  });
});

describe('a part as the run goes', () => {
  it('counts issues and checks not run, says what the run is doing, and never says couldn’t test of a part that was not stopped', () => {
    const shown = text(progressLine(GROSHER, 'proving', 102));
    expect(shown).toEqual(['● Kerckhoffs · 3 issues · 15 checks not run · proving']);
    expect(text(progressLine({ inspector: 'kerckhoffs', findings: [] }, undefined, 102))).toEqual(['● Kerckhoffs · 0 issues']);
    // Most of what a run proves is seen only on the running app, so none read yet is not said as none.
    expect(text(progressLine({ inspector: 'kerckhoffs', findings: [] }, 'proving', 102))).toEqual(['● Kerckhoffs · proving']);
    expect(text(progressLine({ inspector: 'kerckhoffs', findings: [], couldntTest: 'the app didn’t start' }, 'proving', 102))).toEqual(['✗ Kerckhoffs · couldn’t test: the app didn’t start']);
  });
});

describe('what was fixed on a reading of the code', () => {
  const erlang = (fix: ProvedFinding['fix']): PartResult => ({ inspector: 'erlang', findings: [{ ...k({ rule: 'no-timeout', file: 'api/pay.js', line: 1, ...(fix ? { fix } : {}) }), inspector: 'erlang' }] });

  it('stands apart from what was proved, and says what was checked and no more', () => {
    const said = text(reportLines({ parts: [GROSHER, erlang({ state: 'fixed', checked: { routes: [], answers: [], read: 'erlang', own: { passed: 2, unchecked: [] } } })], plan: PLAN, compared: COMPARED }, 102));
    expect(said).toContain('● Kerckhoffs · 1 problem fixed · 2 to review');
    expect(said).toContain('● Erlang · 1 problem found by reading the code and fixed');
    const at = said.indexOf('  Fixed, found by reading');
    expect(at).toBeGreaterThan(0);
    expect(said.slice(at + 2, at + 4).map((l) => l.trim()).join(' ')).toBe("Trimates found it by reading the code and no longer finds it there; the app answers as before; the project's own 2 checks pass after it");
    expect(said.slice(at).join('\n')).not.toMatch(/proved|live/);
    expect(flat(reportLines({ parts: [erlang({ state: 'fixed', checked: { routes: [], answers: [], read: 'erlang' } })], plan: PLAN }, 102, true))).not.toMatch(/ran the check|saw it/);
  });

  it('says what the comparison on one database can miss, only where it was made', () => {
    const LIMIT = 'its answers were compared on one database, where one the app works out while it starts, and stores, could hide a difference';
    const of = (checked: object) => flat(reportLines({ parts: [erlang({ state: 'fixed', checked: { routes: [], answers: [], read: 'erlang', ...checked } })], plan: PLAN }, 102));
    expect(of({ onOne: true })).toContain(`the app answers as before; ${LIMIT}`);
    expect(of({ onOne: true })).toContain('Fixed, found by reading');
    expect(of({ notRead: ["Kerckhoffs: the old commits weren't there"] })).toContain("It was checked by reading the code only, and these parts were not read, before the fix or after it: Kerckhoffs: the old commits weren't there.");
    expect(of({ onOne: true, own: { passed: 0, unchecked: ['npm test (it failed before the fix too)'] } })).toContain(`the app answers as before; ${LIMIT}.`);
    expect(of({})).not.toContain('one database');
  });

  describe('what was seen happen and what was only read', () => {
    const BOTH = 'Trimates saw some of these problems happen on a copy of your app. Others it only found by reading your code. It can fix both, and tells you which is which.';
    const READ = "Trimates found these problems by reading your code and hasn't seen them happen. It can fix them, and says so on each.";
    const mended = erlang({ state: 'fixed', checked: { routes: [], answers: [], read: 'erlang' } });
    const said = (parts: PartResult[], plan = PLAN) => flat(reportLines({ parts, plan }, 102));

    it('is said once for a run that fixed after both', () => {
      const all = said([GROSHER, mended]);
      expect(all.split(BOTH)).toHaveLength(2);
      expect(all).not.toContain(READ);
    });

    it('is said under the part whose problems were only read, when the run saw none happen', () => {
      const all = said([mended]);
      expect(all.split(READ)).toHaveLength(2);
      expect(all).not.toContain(BOTH);
    });

    it('is not said where it would not be true: nothing only read was fixed, or no fix was asked for', () => {
      const open = erlang({ state: 'open', attempts: 1, reason: 'the agent changed nothing' });
      for (const all of [said([GROSHER]), said([GROSHER, open]), said([open]), said([GROSHER, mended], { ...PLAN, fix: false })]) {
        expect(all).not.toContain(BOTH);
        expect(all).not.toContain(READ);
      }
    });

    it('stands on each one that is still open too', () => {
      expect(said([erlang({ state: 'open', attempts: 1, reason: 'the agent changed nothing' })])).toContain('found by reading the code, not seen happen. 1 attempt: the agent changed nothing');
    });
  });

  it('is to be checked when one of the project’s own checks told nothing', () => {
    const said = flat(reportLines({ parts: [erlang({ state: 'fixed', checked: { routes: [], answers: [], read: 'erlang', own: { passed: 0, unchecked: ['npm test (it failed before the fix too)'] } } })], plan: PLAN }, 102));
    expect(said).toContain('To check');
    expect(said).toContain('Trimates found it by reading the code and no longer finds it there; the app answers as before.');
    expect(said).toContain('npm test (it failed before the fix too)');
  });
});
