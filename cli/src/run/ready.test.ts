import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Finding, ReadyEdit } from '../inspectors/types.js';
import { withoutGitLocation } from '../tools/git-location.js';
import { commitFiles } from './commit-files.js';
import { applyReady, readBeside } from './ready.js';

const dirs: string[] = [];
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-ready-')));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const env = { ...withoutGitLocation(process.env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Shop', '-c', 'user.email=shop@example.com', ...args], { cwd, env, encoding: 'utf8' }).trim();

function project(files: Record<string, string>) {
  const root = temp();
  const write = (rel: string, text: string) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  git(root, 'init', '-q');
  git(root, 'add', '-A', '-f');
  git(root, 'commit', '-q', '-m', 'x');
  const at = commitFiles(root, git(root, 'rev-parse', 'HEAD'))!;
  const finding = (ready: ReadyEdit[]): Finding => ({ rule: 'r', severity: 'high', file: 'a.js', message: 'm', ready });
  return { root, write, read: (rel: string) => readFileSync(join(root, rel), 'utf8'), beside: (ready: ReadyEdit[], rel = '') => readBeside([finding(ready)], at, rel)[0]!.ready };
}
const swap = (file: string, line: number, column: number, length: number, replace: string): ReadyEdit => ({ file, line, column, length, replace });
const whole = (root: string) => (readdirSync(root, { recursive: true }) as string[]).filter((p) => !p.startsWith('.git')).sort();

describe('what stood beside an edit when it was read', () => {
  it('is taken from the commit, not from the folder, and a finding whose place the commit does not have loses its edits', () => {
    const p = project({ 'app/a.js': 'one\ntwo\nthree\n', 'app/.env': 'KEY=1\n', 'app/b.js': 'x\n' });
    p.write('app/a.js', 'changed\n');
    const [e] = p.beside([swap('a.js', 2, 1, 5, 'TWO\nth')], 'app')!;
    expect(e).toMatchObject({ was: { lines: 'two\nthree', once: true } });
    expect(p.beside([swap('a.js', 9, 1, 0, 'x')], 'app')).toBeUndefined();
    expect(p.beside([swap('a.js', 2, 9, 0, 'x')], 'app')).toBeUndefined();
    expect(p.beside([swap('a.js', 4, 1, 50, 'x')], 'app')).toBeUndefined();
    expect(p.beside([swap('gone.js', 1, 1, 0, 'x')], 'app')).toBeUndefined();
    // A file no edit may touch is not read either.
    expect(p.beside([swap('b.js', 1, 1, 0, 'x'), swap('.env', 1, 1, 0, 'x')], 'app')).toBeUndefined();
    expect(p.beside([{ create: 'new.js', content: '' }], 'app')).toEqual([{ create: 'new.js', content: '' }]);
  });
});

describe('ready edits put into a checkout', () => {
  it('go in together: replaced, inserted, created and removed', () => {
    const p = project({ 'a.js': 'let a = 1;\nlet b = 2;\n', 'old.js': 'x\n' });
    const ready = p.beside([swap('a.js', 1, 1, 3, 'const'), swap('a.js', 2, 11, 0, '\nlet c = 3;'), { create: 'db/new/1.sql', content: 'select 1;\n' }, { remove: 'old.js' }])!;
    expect(applyReady(p.root, ready)).toEqual({ files: ['a.js', 'db/new/1.sql', 'old.js'] });
    expect(p.read('a.js')).toBe('const a = 1;\nlet b = 2;\nlet c = 3;\n');
    expect(p.read('db/new/1.sql')).toBe('select 1;\n');
    expect(existsSync(join(p.root, 'old.js'))).toBe(false);
  });

  it('keep the line ends, the byte order mark and the mode of the file', () => {
    const p = project({ 'a.js': '\uFEFFone\r\ntwo\r\n' });
    const [mode] = [statSync(join(p.root, 'a.js')).mode];
    expect(applyReady(p.root, p.beside([swap('a.js', 2, 1, 3, 'TWO')])!)).toHaveProperty('files');
    expect(p.read('a.js')).toBe('\uFEFFone\r\nTWO\r\n');
    expect(statSync(join(p.root, 'a.js')).mode).toBe(mode);
  });

  it('are all refused, with why, when one names a place no fix may touch', () => {
    const p = project({ 'a.js': 'one\n' });
    const good = p.beside([swap('a.js', 1, 1, 3, 'ONE')])!;
    const outside = temp();
    symlinkSync(outside, join(p.root, 'link'));
    symlinkSync(join(outside, 'nowhere'), join(p.root, 'dangling.js'));
    mkdirSync(join(p.root, 'inner'));
    symlinkSync(join(p.root, 'inner'), join(p.root, 'near'));
    const why: [string, RegExp][] = [
      ['../x.js', /not a path inside the checkout/],
      ['/etc/x', /not a path inside the checkout/],
      ['a/./b.js', /not a path inside the checkout/],
      ['a\\b.js', /not a path inside the checkout/],
      ['link/x.js', /symbolic link/],
      ['near/x.js', /symbolic link/],
      ['dangling.js', /symbolic link/],
      ['.git/hooks/pre-commit', /git's own/],
      ['sub/.GIT/config', /git's own/],
      ['.gitattributes', /git's own/],
      ['.env', /credentials/],
      ['apps/web/.env.local', /credentials/],
      ['prod.env', /credentials/],
      ['.envrc', /credentials/],
      ['server.pem', /credentials/],
      ['node_modules/x/index.js', /installed package/],
      ['web/dist/a.js', /build output/],
      ['.next/a.js', /build output/],
      ['.claude/settings.json', /coding agent's settings/],
      ['.github/workflows/ci.yml', /CI/],
      ['.github/actions/x/action.yml', /CI/],
      ['.gitlab-ci.yml', /CI/],
      ['.circleci/config.yml', /CI/],
      ['Jenkinsfile', /CI/],
      ['a.js/x.js', /not a folder/],
    ];
    for (const [path, re] of why) {
      const r = applyReady(p.root, [...good, { create: path, content: 'x' }]);
      expect('refused' in r ? r.refused : 'taken', path).toMatch(re);
    }
    expect(p.read('a.js')).toBe('one\n');
    expect(readdirSync(outside)).toEqual([]);
  });

  it('are refused when a file to create is there, one to edit or remove is not, or it has another name on the disk', () => {
    const p = project({ 'a.js': 'one\n', 'b.js': 'b\n' });
    const ready = p.beside([swap('a.js', 1, 1, 3, 'ONE')])!;
    expect(applyReady(p.root, [...ready, { create: 'b.js', content: '' }])).toEqual({ refused: 'b.js is there already, so it cannot be created' });
    const [gone] = p.beside([{ remove: 'b.js' }])!;
    const [edited] = p.beside([swap('b.js', 1, 1, 1, 'B')])!;
    rmSync(join(p.root, 'b.js'));
    expect(applyReady(p.root, [...ready, gone!])).toEqual({ refused: 'b.js is not there any more' });
    expect(applyReady(p.root, [...ready, edited!])).toEqual({ refused: 'b.js is not there any more' });
    if (existsSync(join(p.root, 'A.JS'))) expect(applyReady(p.root, [{ ...ready[0]!, file: 'A.JS' } as ReadyEdit])).toHaveProperty('refused');
    expect(p.read('a.js')).toBe('one\n');
  });

  it('are refused without what was read beside them, and on a file that is not plain text of its own', () => {
    const p = project({ 'a.js': 'one\n', 'b.js': 'two\n' });
    expect(applyReady(p.root, [swap('a.js', 1, 1, 3, 'ONE')])).toHaveProperty('refused');
    expect(applyReady(p.root, [{ remove: 'a.js' }])).toHaveProperty('refused');
    const ready = p.beside([swap('a.js', 1, 1, 3, 'ONE')])!;
    const b = p.beside([swap('b.js', 1, 1, 3, 'TWO')])!;
    linkSync(join(p.root, 'a.js'), join(temp(), 'a.js'));
    expect(applyReady(p.root, ready)).toEqual({ refused: 'a.js is not a plain file of its own' });
    writeFileSync(join(p.root, 'b.js'), Buffer.from([0x74, 0x77, 0x6f, 0x0a, 0xff]));
    expect(applyReady(p.root, b)).toEqual({ refused: 'b.js is not text Trimates can write back unchanged' });
  });

  it('are refused on the first line of a file with a byte order mark, where the tools count differently', () => {
    const p = project({ 'a.js': '\uFEFFone\n' });
    expect(p.beside([swap('a.js', 1, 1, 3, 'ONE')])).toBeUndefined();
  });

  it('find a line an earlier fix has moved only where exactly one place matches', () => {
    const text = 'start();\nfetch(a);\nend();\n';
    const p = project({ 'a.js': text });
    const ready = p.beside([swap('a.js', 2, 8, 0, ', { signal }')])!;
    p.write('a.js', `import x;\nimport y;\n${text}`);
    expect(applyReady(p.root, ready)).toEqual({ files: ['a.js'] });
    expect(p.read('a.js')).toBe('import x;\nimport y;\nstart();\nfetch(a, { signal });\nend();\n');
    // Gone, changed, or there twice: which one was meant is not known.
    for (const now of ['start();\nend();\n', 'start();\nfetch(b);\nend();\n', `${text}fetch(a);\n`, 'start();\n  fetch(a);\n']) {
      p.write('a.js', now);
      expect(applyReady(p.root, ready)).toEqual({ refused: 'a.js has changed since it was read, and the place to edit cannot be told any more' });
      expect(p.read('a.js')).toBe(now);
    }
  });

  it('change a line that an earlier edit of the run changed in another place of it, and never the same place', () => {
    const text = '<form>\n  <label class="gray">Mail</label>\n  <label class="gray">Name</label>\n</form>\n';
    const p = project({ 'a.html': text });
    const at = text.split('\n')[1]!;
    const first = p.beside([swap('a.html', 2, at.indexOf('gray') + 1, 4, 'dark')])!;
    const second = p.beside([swap('a.html', 2, at.indexOf('Mail') + 1, 4, 'E-mail')])!;
    const third = p.beside([swap('a.html', 2, at.indexOf('gray') + 1, 4, 'black')])!;
    const made = '<form>\n  <label class="dark">E-mail</label>\n  <label class="gray">Name</label>\n</form>\n';
    const after = (...edits: ReadyEdit[]) => ({ read: () => text, edits });
    const refused = { refused: 'a.html has changed since it was read, and the place to edit cannot be told any more' };
    for (const [one, other] of [[first, second], [second, first]] as const) {
      p.write('a.html', text);
      applyReady(p.root, one);
      // Not told what the other edit was, nothing is guessed from the rest of the line.
      expect(applyReady(p.root, other)).toEqual(refused);
      expect([applyReady(p.root, other, after(...one)), p.read('a.html')]).toEqual([{ files: ['a.html'] }, made]);
    }
    expect(applyReady(p.root, third, after(...second, ...first))).toEqual(refused);
    // Two that add at one point, where the rest of the line is as it was.
    p.write('a.html', text);
    const [id, title] = [' id="mail"', ' title="Mail"'].map((more) => p.beside([swap('a.html', 2, 9, 0, more)])!) as [ReadyEdit[], ReadyEdit[]];
    applyReady(p.root, id);
    expect([applyReady(p.root, title), applyReady(p.root, title, after(...id))]).toEqual([refused, refused]);
  });

  it('go in after another of the same reading whose place is in the same line, where its text alone no longer tells it', () => {
    // src/views/admin/smtp.ejs of by-wave, where the field of the label in line 2 has no name for who cannot see it.
    const label = (of: string, more = '') => `  <label class="block"><%= t("${of}") %>${more}</label>\n`;
    const SMTP = `${label('user')}${label('pass', ' <span class="text-xs text-slate-400">Keep</span>')}  <input name="smtpPass" type="password">\n${label('from')}`;
    const at = SMTP.split('\n')[1]!.indexOf('400') + 1;
    const p = project({ 'smtp.ejs': SMTP });
    const faint = p.beside([swap('smtp.ejs', 2, at, 3, '500')])!;
    const loose = p.beside([swap('smtp.ejs', 2, 9, 0, ' for="pass"'), swap('smtp.ejs', 3, 9, 0, ' id="pass"'), swap('smtp.ejs', 4, 9, 0, ' for="from"')])!;
    const both = SMTP.replace('400', '500').replace('<label class="block"><%= t("pass")', '<label for="pass" class="block"><%= t("pass")').replace('<input', '<input id="pass"').replace('<label class="block"><%= t("from")', '<label for="from" class="block"><%= t("from")');
    const read = () => SMTP;
    applyReady(p.root, faint);
    expect(applyReady(p.root, loose)).toMatchObject({ refused: expect.stringContaining('cannot be told any more') });
    expect(applyReady(p.root, loose, { read, edits: faint })).toEqual({ files: ['smtp.ejs'] });
    expect(p.read('smtp.ejs')).toBe(both);
    // The other way round, and a third on top of both.
    p.write('smtp.ejs', SMTP);
    applyReady(p.root, loose);
    expect(applyReady(p.root, faint, { read, edits: loose })).toEqual({ files: ['smtp.ejs'] });
    expect(p.read('smtp.ejs')).toBe(both);
    const third = p.beside([swap('smtp.ejs', 2, 17, 5, 'inline')])!;
    expect(applyReady(p.root, third, { read, edits: [...loose, ...faint] })).toEqual({ files: ['smtp.ejs'] });
    expect(p.read('smtp.ejs')).toBe(both.replace('for="pass" class="block"', 'for="pass" class="inline"'));
    // Where the two meet, or the file is not what the first left, nothing is guessed.
    p.write('smtp.ejs', SMTP);
    applyReady(p.root, faint);
    const same = p.beside([swap('smtp.ejs', 2, at, 3, '600')])!;
    expect(applyReady(p.root, same, { read, edits: faint })).toMatchObject({ refused: expect.stringContaining('cannot be told any more') });
    p.write('smtp.ejs', p.read('smtp.ejs').replace('Keep', 'Left'));
    expect(applyReady(p.root, loose, { read, edits: faint })).toMatchObject({ refused: expect.stringContaining('cannot be told any more') });
  });

  it('add to the end of a file that an earlier fix added to', () => {
    const text = 'a { color: red; }\n';
    const p = project({ 'a.css': text });
    const ready = p.beside([swap('a.css', 2, 1, 0, '\nb { color: blue; }\n')])!;
    p.write('a.css', `${text}\nc { color: green; }\n`);
    expect(applyReady(p.root, ready)).toEqual({ files: ['a.css'] });
    expect(p.read('a.css')).toBe(`${text}\nc { color: green; }\n\nb { color: blue; }\n`);
    // As the edit of an earlier one of the run, and a third after both.
    const [c, d] = ['\nc { color: green; }\n', '\nd { top: 0; }\n'].map((more) => (p.write('a.css', text), p.beside([swap('a.css', 2, 1, 0, more)])!)) as [ReadyEdit[], ReadyEdit[]];
    applyReady(p.root, c);
    expect(applyReady(p.root, ready, { read: () => text, edits: c })).toEqual({ files: ['a.css'] });
    expect(applyReady(p.root, d, { read: () => text, edits: [...c, ...ready] })).toEqual({ files: ['a.css'] });
    expect(p.read('a.css')).toBe(`${text}\nc { color: green; }\n\nb { color: blue; }\n\nd { top: 0; }\n`);
    p.write('a.css', `${text}/* not closed`);
    expect(applyReady(p.root, ready)).toMatchObject({ refused: expect.stringContaining('cannot be told any more') });
    // A blank line that was not the last one has no such place.
    const q = project({ 'b.css': 'a {}\n\nb {}\n' });
    const inside = q.beside([swap('b.css', 2, 1, 0, 'x {}\n')])!;
    q.write('b.css', 'a {}\n\nb {}\nc {}\n');
    expect(applyReady(q.root, inside)).toMatchObject({ refused: expect.stringContaining('cannot be told any more') });
  });

  it('do not take the other of two like lines for the one an earlier fix changed', () => {
    const p = project({ 'a.js': 'fetch(a);\nfetch(a);\n', 'b.js': 'x\n\n' });
    const ready = p.beside([swap('a.js', 1, 8, 0, ', o')])!;
    expect(applyReady(p.root, ready)).toHaveProperty('files');
    expect(p.read('a.js')).toBe('fetch(a, o);\nfetch(a);\n');
    expect(applyReady(p.root, ready)).toHaveProperty('refused');
    // A blank line has nothing to be known by.
    const blank = p.beside([swap('b.js', 2, 1, 0, 'y')])!;
    p.write('b.js', 'z\nx\n\n');
    expect(applyReady(p.root, blank)).toHaveProperty('refused');
  });

  it('are refused where a file to remove has changed, and where two edits meet or a file is both edited and removed', () => {
    const p = project({ 'a.js': 'abcdef\n', 'b.js': 'x\n' });
    const gone = p.beside([{ remove: 'b.js' }])!;
    p.write('b.js', 'y\n');
    expect(applyReady(p.root, gone)).toEqual({ refused: 'b.js has changed since it was read, so it is not removed' });
    expect(applyReady(p.root, p.beside([swap('a.js', 1, 1, 3, 'x'), swap('a.js', 1, 3, 2, 'y')])!)).toEqual({ refused: 'two edits of a.js meet in one place' });
    expect(applyReady(p.root, p.beside([swap('a.js', 1, 2, 0, 'x'), swap('a.js', 1, 2, 0, 'y')])!)).toEqual({ refused: 'two edits of a.js meet in one place' });
    expect(applyReady(p.root, p.beside([swap('a.js', 1, 1, 1, 'x'), { remove: 'a.js' }])!)).toEqual({ refused: 'a.js is to be changed in two ways at once' });
    expect(p.read('a.js')).toBe('abcdef\n');
    // The same edit said twice is one edit.
    expect(applyReady(p.root, p.beside([swap('a.js', 1, 1, 1, 'x'), swap('a.js', 1, 1, 1, 'x')])!)).toEqual({ files: ['a.js'] });
    expect(p.read('a.js')).toBe('xbcdef\n');
  });

  it('leave everything as it was when a write fails halfway', () => {
    const p = project({ 'a.js': 'one\n', 'z.js': 'z\n' });
    const before = whole(p.root);
    // Two files whose names differ only in case are one file on this disk, which shows only as the second is made.
    const r = applyReady(p.root, p.beside([swap('a.js', 1, 1, 3, 'ONE'), { remove: 'z.js' }, { create: 'new/deep/N.js', content: '1' }, { create: 'new/deep/n.js', content: '2' }])!);
    if ('refused' in r) {
      expect(p.read('a.js')).toBe('one\n');
      expect(whole(p.root)).toEqual(before);
    } else expect(r.files).toHaveLength(4);
  });
});
