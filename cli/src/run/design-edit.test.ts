import { describe, expect, it } from 'vitest';
import type { AppSizes } from '../inspectors/types.js';
import { codeParser } from './code-parser.js';
import { inOneLine, refusedEdit } from './design-edit.js';
import { readPage } from './design-read.js';

const APP: Record<string, string> = {
  'site.css': ':root { --line: #6b7785; --gap: 8px; }\n.field { font-size: 14px; height: 40px; padding: 0 12px; border: 1px solid var(--line); border-radius: 6px; }\n.button { height: 42px; color: #ffffff; margin-top: 1rem; }\n.row { display: flex; gap: var(--gap); }\n@media (min-width: 900px) { .row { gap: 12px; } }\n',
  'cart.html': '<main>\n<h1>Cart</h1>\n<div class="row"><input id="code" class="field" name="code"><button class="button" onclick="pay()">Save</button></div>\n<!-- a note -->\n<script>const pay = () => fetch("/pay");</script>\n</main>\n',
  'Row.tsx': "import { cn } from './cn';\nexport function Row({ open, hint }: Props) {\n  return (\n    <div className=\"flex items-end gap-3\">\n      {open && <p className={cn('text-sm', open ? 'py-2' : 'py-1.5')}>{hint}</p>}\n      <button className=\"h-9 rounded-md px-3\" onClick={() => save(1)} style={{ marginTop: 12 }}>Save</button>\n    </div>\n  );\n}\nconst sizes = { base: 'h-10 px-4', role: 'admin' };\n",
  'list.erb': '<ul class="row">\n<% @orders.each do |o| %>\n<li class="<%= o.paid? ? \'due\' : \'late\' %>"><%= o.name %></li>\n<% end %>\n</ul>\n',
  'page.erb': '<style media="<%= kind %>">\n.a { gap: 12px; }\n<%= theme %>\n</style>\n<style>\n.b { gap: 12px; }\n</style>\n<script>\nconst t = "<style>"; go(1);\n</script>\n<p class="row">Hi</p>\n',
  'Foot.tsx': 'export const Foot = () => {\n  // save()\n  const word = "<b>x</b>";\n  return <p className={pick(\'pane\')} title="a"><b>{word}</b></p>;\n};\n',
  'word.js': 'export const word = "<i>x</i><b>y</b>";\n',
  'Form.tsx': 'export const Form = () => (\n  <form>\n    <label>Mail</label>\n    <input name="mail" />\n    <input id="city" />\n    <div id="box" />\n  </form>\n);\nshow("#toast");\n',
  'ids.css': '#styled { gap: 12px; }\n',
  'tag.tsx': 'const re = /<script>/;\nconst less = (a: number, b: number, c: number) => a <b && c> 1;\n// <p>note</p>\nexport const T = () => <p>x</p>;\n',
  'find.ts': 'const a = document.querySelector<HTMLElement>(".typed");\nconst b = all(`[data-x="1"] .quoted`);\nconst c = names.ghost;\nconst d = ["worded"];\nexport const html = "<b></b>";\n',
  'known.html': '<i class="typed"></i><i class="quoted"></i><i class="ghost"></i><i class="worded"></i><i class="calm"></i>\n',
  'menu.pug': 'ul.list\n  li\n    a(class="entry") Save\n',
  'theme.scss': '// note\n$pad: 12px;\n@include reset;\n.md\\:x { gap: 12px; }\n.z { @include big; gap: $pad; }\n',
  'pay.js': "document.querySelectorAll('form .pay-now').forEach(bind);\n$(document).on('click', '.undo', back);\n",
  'hooks.html': '<a class="pay-now">Pay</a> <a class="undo">Undo</a> <a class="row js-go">Go</a>\n',
  'server.js': "app.get('/', (req, res) => res.json({ ok: true }));\n",
  'views.js': 'export const page = (name) => `<div class="row"><b>${name}</b></div>`;\n',
  'Row.test.tsx': '<div className="row" />\n',
  'tailwind.config.js': 'export default { theme: {} };\n',
  'package-lock.json': '{}\n',
};
const SIZES: AppSizes = { buttonHeights: [{ value: 36, count: 6 }, { value: 34, count: 1 }], textSizes: [{ value: 15, count: 9 }], textColours: [{ value: '#334155', count: 4 }] };
const edit = (o: Record<string, [string, string] | string | undefined>, rule = 'row-height') => {
  const now: Record<string, string | undefined> = { ...APP };
  for (const [file, e] of Object.entries(o)) {
    if (Array.isArray(e)) {
      expect(APP[file], `${file}: ${e[0]}`).toContain(e[0]);
      now[file] = APP[file]!.replace(e[0], e[1]);
    } else now[file] = e;
  }
  return refusedEdit({ changed: Object.keys(o), files: Object.keys(APP), was: (f) => APP[f], now: (f) => now[f], sizes: SIZES, rule });
};
const said = (...a: Parameters<typeof edit>) => edit(...a)?.reason;

describe('an edit a model wrote, before any VM', () => {
  it('takes one that uses what the app uses', () => {
    for (const [file, from, to] of [
      ['site.css', 'height: 42px', 'height: 40px'],
      ['site.css', 'height: 42px', 'height: 36px'],
      ['site.css', 'height: 42px', 'height: 2.5rem'],
      ['site.css', 'margin-top: 1rem', 'margin-top: 0'],
      ['site.css', 'gap: 12px', 'gap: 12px; align-items: flex-start; flex: 1 1 0'],
      ['site.css', 'color: #ffffff', 'color: #FFF; border-color: var(--line)'],
      ['site.css', 'color: #ffffff', 'color: rgb(51, 65, 85)'],
      ['cart.html', 'class="button"', 'class="button field"'],
      ['page.erb', '<p class="row">', '<p class="row field">'],
      ['Row.tsx', '<p className', '<p style={{ marginTop: 12 }} className'],
      ['Foot.tsx', '<b>{word}', '<b className="row">{word}'],
      ['theme.scss', 'gap: $pad', 'gap: $pad; align-items: center'],
      ['theme.scss', '.z {', '.z, .z > input[type="text"]:hover {'],
      ['Row.tsx', 'items-end', 'items-start'],
      ['Row.tsx', "'py-1.5'", "'py-2'"],
      ['Row.tsx', 'px-3"', 'px-3 mt-2"'],
      ['Row.tsx', 'marginTop: 12', 'marginTop: 16'],
      ['Row.tsx', "'h-10 px-4'", "'h-9 px-4'"],
      ['views.js', 'class="row"', 'class="row field"'],
    ] as const) expect(said({ [file]: [from, to] }), `${file}: ${to}`).toBeUndefined();
  });

  it('takes a border nobody sees for outlined buttons alone, where it only makes the others as high', () => {
    const clear = { 'Row.tsx': ['px-3"', 'px-3 border-transparent"'] as [string, string] };
    expect(edit(clear, 'button-border')).toBeUndefined();
    expect(edit(clear)?.reason).toContain('border-transparent');
  });

  it('takes the class of that border where code only holds the word, and not where code finds a thing by it', () => {
    const clear = (code: string, file = 'src/help.ts', rule = 'button-border') => {
      const [was, now] = ['px-3"', 'px-3 border border-transparent"'];
      return refusedEdit({ changed: ['Row.tsx'], files: [...Object.keys(APP), file], was: (f) => (f === file ? code : APP[f]), now: (f) => (f === file ? code : APP[f]!.replace(was, now)), sizes: SIZES, rule })?.reason;
    };
    for (const code of ['export const help = "No border around it";\n', 'b.className = "ml-2 rounded border border-slate-200 px-2";\n', 'box.style.border = "1px solid red";\n', 'tab.classList.toggle("border-transparent", !on);\ntab.classList.add("border");\n']) expect(clear(code), code).toBeUndefined();
    expect(clear('Box(Modifier.border(1.dp, Line))\n', 'app/Main.kt')).toBeUndefined();
    for (const code of ['all(".border").forEach(bind);\n', 'all("a.border, b");\n', 'const on = el.classList.contains("border");\n', "el.matches('[class~=\"border\"]');\n", 'const s = `\n  .border > i`;\n', "const k = ['px-2', 'border'];\n", 'all("div.border:not(.x)");\n', 'if (!el.classList.toggle("border")) go();\n']) expect(clear(code), code).toContain('where the class border stands');
    expect(clear('export const help = "No border around it";\n', 'src/help.ts', 'row-height')).toContain('where the class border stands');
  });

  it('tells a model what it may not write in a stylesheet', () => {
    expect(edit({ 'site.css': ['.row {', '/* so */\n.row {'] })?.retry).toContain('a comment, an at-rule or a selector');
  });

  it('refuses a colour, a size, a space or a corner the app uses nowhere, and names it', () => {
    for (const [file, from, to, what] of [
      ['site.css', 'font-size: 14px', 'font-size: 13px', '13 px'],
      ['site.css', 'height: 42px', 'height: 41px', '41 px'],
      ['site.css', 'height: 42px', 'height: calc(40px + 3px)', '3 px'],
      ['site.css', 'color: #ffffff', 'color: #ff0000', '#ff0000'],
      ['site.css', 'color: #ffffff', 'color: tomato', 'tomato'],
      ['site.css', 'color: #ffffff', 'color: hsl(3 90% 50%)', 'hsl(3 90% 50%)'],
      ['site.css', 'gap: 12px', 'gap: 40px', '40 px'],
      ['site.css', 'border-radius: 6px', 'border-radius: 12px', '12 px'],
      ['site.css', '--gap: 8px', '--gap: 9px', '9 px'],
      ['site.css', 'color: #ffffff', 'color: var(--brand)', 'var(--brand)'],
      ['site.css', 'color: #ffffff', 'box-shadow: 0 1px 2px #6b7785', 'box-shadow'],
      ['site.css', 'color: #ffffff', 'text-transform: uppercase', 'uppercase'],
      ['site.css', '(min-width: 900px)', '(min-width: 700px)', '700 px'],
      ['Row.tsx', '<p className', '<p style={{ padding: 13 }} className', '13 px'],
      ['Row.tsx', 'h-9', 'h-[37px]', 'h-[37px]'],
      ['Row.tsx', 'px-3"', 'px-3 bg-red-500"', 'bg-red-500'],
      ['Row.tsx', 'rounded-md', 'rounded-2xl', 'rounded-2xl'],
      ['Row.tsx', "'py-1.5'", "'py-[7px]'", 'py-[7px]'],
      ['Row.tsx', "'h-10 px-4'", "'h-11 px-4'", 'h-11'],
      ['Row.tsx', 'marginTop: 12', 'marginTop: 13', '13 px'],
      ['Row.tsx', 'items-end', 'lg:items-start', 'lg:'],
    ] as const) expect(said({ [file]: [from, to] }), `${file}: ${to}`).toBe(`it used ${what}, which your app uses nowhere`);
  });

  it('takes 16 px on touch screens for the fields a phone zooms into, and nowhere else', () => {
    const add = (sel: string, media = '(pointer: coarse)') => ({ 'site.css': `${APP['site.css']}@media ${media} { ${sel} { font-size: 16px; } }\n` });
    expect(said(add('.row input, select'), 'field-text-phone')).toBeUndefined();
    for (const [o, rule] of [[add('.row input'), 'row-height'], [add('.row'), 'field-text-phone'], [add('input', '(min-width: 900px)'), 'field-text-phone']] as const) expect(said(o, rule)).toBe('it used 16 px, which your app uses nowhere');
  });

  it('refuses a file that is no markup or style of the commit', () => {
    for (const file of ['server.js', 'package-lock.json', 'tailwind.config.js', 'Row.test.tsx']) expect(said({ [file]: `${APP[file]}\n` }), file).toBe(`it changed ${file}, which is no markup or style of a page`);
    expect(said({ 'new.css': '.x { gap: 12px; }\n' })).toBe('it added new.css');
    expect(said({ 'site.css': undefined })).toBe('it took site.css away');
  });

  it('refuses more than five files or sixty changed lines', () => {
    const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`p${i}.css`, '']));
    expect(refusedEdit({ changed: Object.keys(many), files: Object.keys(many), was: () => '.a { gap: 1px; }\n', now: () => '.a { gap: 1px; }\n\n', sizes: {}, rule: 'x' })?.reason).toBe('it changed 6 files, and 5 is the most');
    expect(said({ 'site.css': APP['site.css'] + '.row { gap: 12px; }\n'.repeat(61) })).toBe('it changed 61 lines, and 60 is the most');
    expect(said({ 'site.css': APP['site.css'] + '.row { gap: 12px; }\n'.repeat(60) })).toBeUndefined();
  });

  it('refuses an edit of words or of what the page does', () => {
    for (const [file, from, to] of [
      ['cart.html', '>Save<', '><'],
      ['cart.html', '>Save<', '>Pay<'],
      ['cart.html', '<button class="button" onclick="pay()">Save</button>', '<!-- <button class="button" onclick="pay()">Save</button> -->'],
      ['cart.html', 'pay()', 'steal()'],
      ['cart.html', 'id="code"', 'id="other"'],
      ['cart.html', 'name="code"', 'name="code" disabled'],
      ['cart.html', '</main>', '</main><script></script>'],
      ['cart.html', '<button class="button" onclick="pay()">Save</button>', '<div class="button" onclick="pay()">Save</div>'],
      ['cart.html', 'fetch("/pay")', 'fetch("/all")'],
      ['Row.tsx', 'open && <p', '<p'],
      ['Row.tsx', "open ? 'py-2'", "save(2) ? 'py-2'"],
      ['Row.tsx', "'admin'", "'owner'"],
      ['Row.tsx', "'admin'", "'flex'"],
      ['list.erb', '@orders.each', '@orders.delete_all.each'],
      ['list.erb', 'o.paid?', 'o.destroy'],
    ] as const) expect(said({ [file]: [from, to] }), `${file}: ${to}`).toMatch(file.endsWith('.tsx') ? /^it changed the words or the code of a page/ : /^it changed more of \S+ than names in a plain class/);
  });

  const MORE = (file: string) => `it changed more of ${file} than names in a plain class, and Trimates can check no more of such a file`;
  const WORDS = 'it changed the words or the code of a page, and not only how it looks';
  const UNREAD = (file: string) => `it changed ${file} in a way Trimates could not check`;
  it('refuses code in a style block, its tag, and a block that is none', () => {
    for (const [file, from, to] of [
      ['page.erb', '<%= theme %>', '<%= steal %>'],
      ['page.erb', '.b { gap: 12px; }', '.b { gap: 12px; } <% steal %>'],
      ['page.erb', '.b { gap: 12px; }', '.b { gap: 12px; } {{ steal }}'],
      ['page.erb', '.b { gap: 12px; }', '.b { gap: 12px; } {% steal %}'],
      ['page.erb', '.b { gap: 12px; }', '.b { gap: 12px; } {steal()}'],
      ['page.erb', 'kind', 'steal'],
      ['page.erb', '<style>\n.b', '<style onload="steal()">\n.b'],
      ['page.erb', 'go(1)', 'go(2)'],
      ['page.erb', '<style>"; go(1);', '<style>"; steal(); "</style>"; go(1);'],
      ['page.erb', '<p class="row">Hi</p>', '<p class="row">Hi</p>\n<style>\n.b { gap: 12px; }\n</style>'],
    ] as const) expect([WORDS, UNREAD(file), MORE(file)], `${file}: ${to}`).toContain(said({ [file]: [from, to] }));
    expect(said({ 'page.erb': ['.b { gap: 12px; }', '.b { gap: 8px; }'] })).toBe(MORE('page.erb'));
  });

  it('refuses a line break or an indentation that turns code into a comment, a comment into code, or moves a part', () => {
    for (const [file, from, to] of [
      ['Foot.tsx', '// save()', '//\n  save()'],
      ['Foot.tsx', '// save()\n  const', '// save() const'],
      ['Foot.tsx', '  // save()', '// save()'],
      ['cart.html', '>Save<', '>\nSave<'],
      ['cart.html', '<div class="row">', '<div class="row"><div>'],
      ['menu.pug', '  li\n    a', '  li\n  a'],
      ['menu.pug', '"entry"', '"field"'],
      ['menu.pug', 'a(', '= steal()\n    a('],
    ] as const) expect(said({ [file]: [from, to] }), `${file}: ${to}`).toBe(file.endsWith('sx') ? WORDS : MORE(file));
  });

  it('refuses a class that would end the text it stands in, or is a name a call is given', () => {
    for (const [file, from, to] of [
      ['Foot.tsx', '<b>', '<b className="row">'],
      ['word.js', '<b>', '<b class="row">'],
      ['tag.tsx', '/<script>/', '/<script class="row">/'],
      ['tag.tsx', '// <p>', '// <p className="row">'],
      ['tag.tsx', 'a <b && c>', 'a <b className="row" && c>'],
      ['Foot.tsx', "'pane'", "'row'"],
      ['Row.tsx', "'text-sm'", "steal('text-sm')"],
      ['Row.tsx', "'py-1.5'", "'py-2' + steal"],
      ['Row.tsx', '"flex items-end gap-3"', '"flex\nitems-end gap-3"'],
      ['Row.tsx', 'marginTop: 12', 'marginTop: steal()'],
      ['cart.html', '<h1>', '<h1 class="row" class="field">'],
      ['cart.html', '<h1>Cart', '<h1>class="row" Cart'],
    ] as const) expect(/\.[jt]sx?$/.test(file) ? [WORDS, UNREAD(file)] : [MORE(file)], `${file}: ${to}`).toContain(said({ [file]: [from, to] }));
  });

  it('refuses to give or take a class that the code of the app looks for', () => {
    for (const [file, from, to, name] of [
      ['cart.html', 'class="button"', 'class="button pay-now"', 'pay-now'],
      ['cart.html', 'class="button"', 'class="button undo"', 'undo'],
      ['cart.html', 'class="button"', 'class="button typed"', 'typed'],
      ['cart.html', 'class="button"', 'class="button quoted"', 'quoted'],
      ['cart.html', 'class="button"', 'class="button ghost"', 'ghost'],
      ['cart.html', 'class="button"', 'class="button worded"', 'worded'],
      ['Row.tsx', 'rounded-md', 'rounded-md typed', 'typed'],
      ['cart.html', 'class="button"', 'class="button js-go"', 'js-go'],
      ['hooks.html', 'class="pay-now"', 'class="row"', 'pay-now'],
      ['hooks.html', 'class="pay-now">Pay</a> <a class="undo"', 'class="undo">Pay</a> <a class="pay-now"', 'pay-now'],
    ] as const) expect(said({ [file]: [from, to] }), `${file}: ${to}`).toBe(`it changed where the class ${name} stands, which the code of your app looks for`);
    expect(said({ 'hooks.html': ['class="pay-now"', 'class="pay-now row"'] })).toBeUndefined();
    expect(said({ 'cart.html': ['class="button"', 'class="button calm"'] })).toBeUndefined();
  });

  it('reads code with the parser that ships with Trimates, and reads none where that is not there or cannot', () => {
    expect(codeParser()?.version).toBe('6.0.3');
    const page = (text: string, ts = codeParser()) => readPage('a.tsx', text, ts, undefined)?.things;
    expect(page('const a = <p className="row b" />;')).toEqual([['row', 'b']]);
    expect(page('const a = <p className="row b" ;')).toBeUndefined();
    expect(readPage('a.tsx', 'const a = <p className="row b" />;', undefined, undefined)).toBeUndefined();
  });

  it('finds the names of classes only where an expression can come to them', () => {
    const names = (code: string) => readPage('a.tsx', `const a = <p className={${code}} />;`, codeParser(), undefined)!.things.flat();
    for (const [code, out] of [
      ["cn('a', on && 'b', { c: on, 'd': on }, ['e'])", ['a', 'b', 'd', 'e']],
      ["on === 'x' ? 'a' : (b || 'c')", ['a', 'c']],
      ["`a ${on ? 'b' : 'c'} d`", ['a', 'b', 'c', 'd']],
      ["get('a')", []],
      ["styles['a']", []],
      ["'a' + b", []],
      ["['a', 'b'].join(' ')", []],
      ["(on ? 'a' : 'b') === c", []],
      ["cn(get('a'), 'b'.slice(1))", []],
      ["(() => { steal('a'); return 'b'; })()", []],
      ["tag`a`", []],
      ["cn(/* 'a' */ 'b')", ['b']],
    ] as const) expect(names(code), code).toEqual(out);
  });

  it('refuses style it cannot read: an escape, an at-rule, a comment or loose text that was not there', () => {
    for (const to of ['background: \\75rl(//x)', 'color: \\23 f00', '} @\\69mport "x"; .q { gap: 12px', '} @font-face { font-family: x; } .q { gap: 12px', '} @charset "x"; .q { gap: 12px', '/* hm */ gap: 12px', '} loose text; .q { gap: 12px', '} } .q { gap: 12px', 'gap: 12px; {', '--x: `steal()`', 'width: "x"']) expect(said({ 'site.css': ['color: #ffffff', to] }), to).toMatch(/^it (?:changed site\.css in a way Trimates could not check|used .* which your app uses nowhere|loads something the page did not load)$/);
    for (const [from, to] of [['@include reset;', '@include other;'], ['// note', ''], ['// note\n', '// note '], ['$pad: 12px;', '$pad: 12px;\n@use "x";'], ['.md\\:x', '.lg\\:x'], ['@include big;', '']] as const) expect(said({ 'theme.scss': [from, to] }), to).toBe(UNREAD('theme.scss'));
  });

  it('lets a label be joined to its field', () => {
    const join = (o: Record<string, [string, string]>, rule = 'label-loose') => said(o, rule);
    const both = (label: string, field: string): Record<string, string> => ({ 'Form.tsx': APP['Form.tsx']!.replace('<label>', label).replace('<input name="mail" />', field) });
    expect(said(both('<label htmlFor="mail-field">', '<input name="mail" id="mail-field" />'), 'label-loose')).toBeUndefined();
    expect(said(both('<label htmlFor="city">', '<input name="mail" />'), 'label-loose')).toBeUndefined();
    for (const [label, field] of [
      ['<label htmlFor="nowhere">', '<input name="mail" />'],
      ['<label htmlFor="box">', '<input name="mail" />'],
      ['<label id="mail-field">', '<input name="mail" />'],
      ['<label>', '<input name="mail" htmlFor="city" />'],
      // A name that is there, or that code or style looks up.
      ['<label htmlFor="city">', '<input name="mail" id="city" />'],
      ['<label htmlFor="toast">', '<input name="mail" id="toast" />'],
      ['<label htmlFor="styled">', '<input name="mail" id="styled" />'],
    ]) expect(said(both(label!, field!), 'label-loose'), `${label} ${field}`).toBe(WORDS);
    expect(said(both('<label htmlFor="mail-field">', '<input name="mail" id="mail-field" />'))).toBe(WORDS);
    expect(join({ 'Form.tsx': ['id="city"', 'id="town"'] })).toBe(WORDS);
  });

  it('refuses what loads something new', () => {
    for (const to of ['background: url(https://x.example/a.png)', 'background: url("//x.example/a")', 'background: url(data:image/png;base64,AA)']) expect(said({ 'site.css': ['color: #ffffff', to] }), to).toBe('it loads something the page did not load');
    expect(said({ 'site.css': `@import "https://x.example/a.css";\n${APP['site.css']}` })).toBe('it loads something the page did not load');
  });

  it('tells the model no more than its own edit, in Trimates’ words', () => {
    expect(edit({ 'site.css': ['height: 42px', 'height: 41px'] })!.retry).toBe('it used 41 px, which the app uses nowhere');
    expect(edit({ 'site.css': ['color: #ffffff', `color: ${'x'.repeat(200)}`] })!.reason.length).toBeLessThan(120);
  });
});

describe('what an edit did, in a few words', () => {
  it('is the one part of a line that is another, whole to the end of its declaration or tag', () => {
    const did = (a: string, b: string) => inOneLine('a', a, b);
    expect(did('x\n.a { color: red; height: 42px; }', 'x\n.a { color: red; height: 40px; }')).toEqual({ file: 'a', line: 2, from: 'height: 42px', to: 'height: 40px' });
    expect(did('<p><input class="field tall"></p>', '<p><input class="field"></p>')).toEqual({ file: 'a', line: 1, from: 'input class="field tall"', to: 'input class="field"' });
    expect(did('.a { color: red; }', '.a { color: red; height: 40px; }')).toEqual({ file: 'a', line: 1, from: '', to: 'height: 40px;' });
  });
  it('is not said of an edit of several lines, or of none', () => {
    for (const [a, b] of [['a\nb', 'c\nd'], ['a', 'a\nb'], ['a', 'a']]) expect(inOneLine('a', a!, b!)).toBeUndefined();
  });
});
