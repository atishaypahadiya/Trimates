import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const READER = new URL('../../vmrun/guest/addresses.mjs', import.meta.url).pathname;
const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});
function app(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'trimates-addresses-'));
  roots.push(root);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  return root;
}
type Read = { from: string; addresses: { url: string; path: string[]; kind: string; tag?: true }[]; unchecked: string[] };
const read = (root: string, build?: string, env: Record<string, string> = {}): Read => JSON.parse(execFileSync(process.execPath, [READER, root, '-', ...(build ? [join(root, build)] : [])], { env: { ...process.env, ...env }, encoding: 'utf8' }));
const said = (r: Read) => r.addresses.map((a) => `${a.kind} ${a.url} ${a.path.at(-1)}`).sort();
// An address as the reader gives it: its origin, and a digest of its path.
const sent = (address: string) => {
  const u = new URL(address);
  return `${u.protocol}//${u.host}/ ${createHash('sha256').update(`${u.host}${u.pathname}`).digest('hex').slice(0, 16)}`;
};
const want = (...lines: string[]) => lines.map((l) => `${l.split(' ')[0]} ${sent(l.split(' ')[1]!)}`).sort();

// The coordinator's cases (relay 005): the first reader listed the ways code loads things, and found nothing
// in 11 of these 13, so a policy that broke them would have been called fixed.
const CASES: Record<string, [Record<string, string>, string[]]> = {
  'grosher-like': [{ 'public/p.js': 'form.onfocus=()=>{const s=document.createElement("script"); s.src="https://challenges.cloudflare.com/x.js"; document.head.append(s)}' }, ['script https://challenges.cloudflare.com/x.js']],
  'set-attribute': [{ 'public/p.js': 'const f = document.createElement("iframe");\nf.setAttribute("src", "https://www.youtube.com/embed/y");' }, ['frame https://www.youtube.com/embed/y']],
  'minified-img': [{ 'dist/a.js': '' , 'public/m.js': 'var i=document.createElement(\'img\');i.src=\'https://px.example.com/p.gif\'' }, ['img https://px.example.com/p.gif']],
  'import-scripts': [{ 'public/sw.js': 'importScripts("https://cdn.example.com/w.js")' }, ['script https://cdn.example.com/w.js']],
  'src-of-unknown': [{ 'src/a.ts': 'el.src = "https://cdn.example.com/e.js"' }, ['any https://cdn.example.com/e.js']],
  'jsx-script': [{ 'src/a.tsx': 'export const A=()=> <script src="https://plausible.io/js/script.js" defer />' }, ['script https://plausible.io/js/script.js']],
  'next-script': [{ 'app/layout.tsx': 'import Script from "next/script"\nexport default ()=> <Script src="https://www.googletagmanager.com/gtag/js?id=G-1" />' }, ['script https://www.googletagmanager.com/gtag/js']],
  'jsx-iframe': [{ 'src/a.tsx': 'export const A=()=> <iframe src="https://www.youtube.com/embed/x" />' }, ['frame https://www.youtube.com/embed/x']],
  'jsx-img': [{ 'src/a.tsx': 'export const A=()=> <img src="https://images.unsplash.com/x.jpg" />' }, ['img https://images.unsplash.com/x.jpg']],
  'object-assign': [{ 'src/a.ts': 'document.head.append(Object.assign(document.createElement("script"),{src:"https://js.hcaptcha.com/1/api.js"}))' }, ['any https://js.hcaptcha.com/1/api.js']],
  'assigned-later': [{ 'src/a.ts': 'let s; s = document.createElement("script"); s.async=true; s["src"]="https://cdn.x.com/a.js"; document.head.append(s)' }, ['any https://cdn.x.com/a.js']],
  'const-elsewhere': [{ 'src/c.ts': 'export const URL="https://js.pay.com/v1.js"', 'src/a.ts': 'import {URL} from "./c"\nconst s=document.createElement("script"); s.src=URL' }, ['any https://js.pay.com/v1.js']],
  'stripe-npm': [
    { 'package.json': JSON.stringify({ dependencies: { '@stripe/stripe-js': '^5' } }), 'src/a.ts': 'import { loadStripe } from "@stripe/stripe-js"\nexport const s = loadStripe("pk_test_x")', 'node_modules/@stripe/stripe-js/package.json': '{}', 'node_modules/@stripe/stripe-js/dist/stripe.esm.js': 'var V3_URL = "https://js.stripe.com/v3";' },
    ['any https://js.stripe.com/v3'],
  ],
  'turnstile-npm': [
    { 'package.json': JSON.stringify({ dependencies: { '@marsidev/react-turnstile': '^1' } }), 'src/a.tsx': 'import { Turnstile } from "@marsidev/react-turnstile"\nexport const A=()=> <Turnstile siteKey="x" />', 'node_modules/@marsidev/react-turnstile/package.json': '{}', 'node_modules/@marsidev/react-turnstile/dist/index.mjs': 'const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js";' },
    ['any https://challenges.cloudflare.com/turnstile/v0/api.js'],
  ],
  'big-file': [{ 'public/big.js': `//${'x'.repeat(1_100_000)}\nconst s=document.createElement("script"); s.src="https://cdn.big.com/a.js"` }, ['script https://cdn.big.com/a.js']],
  many: [{ ...Object.fromEntries(Array.from({ length: 3005 }, (_, i) => [`src/a${String(i).padStart(5, '0')}.ts`, 'export {}'])), 'src/z.ts': 'const s=document.createElement("script"); s.src="https://cdn.z.com/a.js"' }, ['script https://cdn.z.com/a.js']],
  axios: [{ 'src/a.ts': 'import axios from "axios"\naxios.get("https://api.other.com/x")' }, ['any https://api.other.com/x']],
};

describe('what an app ships from other origins, read in the VM', () => {
  it('reads the built pages of an app it serves beside its own code, and says when they are not there', () => {
    const root = app({ 'api/src/a.ts': 'el.src = "https://cdn.example.com/e.js"', 'web/dist/a.js': 'importScripts("https://cdn.example.com/w.js")' });
    const both = (...held: string[]) => JSON.parse(execFileSync(process.execPath, [READER, join(root, 'api'), '-', '', ...held.map((h) => join(root, h))], { encoding: 'utf8' })) as Read;
    expect(said(both('web/dist'))).toEqual(want('any https://cdn.example.com/e.js', 'script https://cdn.example.com/w.js'));
    expect(both('web/dist').unchecked).toEqual([]);
    expect(both('web/gone').unchecked).toEqual(['a folder could not be read']);
  });

  for (const [name, [files, expected]] of Object.entries(CASES)) {
    it(`counts every outside address, however the code uses it: ${name}`, () => {
      const r = read(app(files));
      expect(said(r)).toEqual(want(...expected));
      expect(r.unchecked).toEqual([]);
    });
  }

  // Relay 012, from Grosher at 43e13d9: JSON-LD, meta content, a placeholder and a library's error text are words;
  // a whole value in code, or an attribute the code reads to fetch, is not.
  // From an independent review: five images at one origin hid its script, which a policy can block alone.
  // Relay 013: Grosher's Basis transcoder, run in a blob worker by three's KTX2Loader, builds functions from
  // strings, and run 5's policy stopped the 3D close-ups though it named every address.
  it('names each file that does what a policy forbids with no address, minified forms included', () => {
    const r = read(app({
      'public/basis/basis_transcoder.js': 'if(typeof globalThis==="object"){return globalThis}return function(){return Function}()("return this")()};var invokerFn=newFunc(Function,args)(...closureArgs);',
      'public/runtime.js': 'var g=Function("return this")();var h=(0,eval)("this");',
      'src/ktx2.js': 'const url=URL.createObjectURL(new Blob([body]));const w=new Worker(url);',
      'src/old.js': 'setTimeout("tick()", 10); var f = new Function("a", "return a"); el.setAttribute("style", "color:red")',
      'src/props.vue': 'export default { props: { onDone: { type: Function }, kinds: [String, Function] } }',
      'src/link.tsx': 'export const A = () => <a href="javascript:void(0)">x</a>',
      'index.html': '<button onclick="go()">go</button><div style="color:red"></div>',
      'src/data.js': 'new Worker("data:text/javascript,postMessage(1)")',
      'src/indirect.js': 'const run = (code) => eval(code)',
    }));
    const uses = (r as unknown as { uses: { what: string; file: string }[] }).uses.map((u) => `${u.what} ${u.file}`).sort();
    expect(uses).toEqual([
      'blob-worker src/ktx2.js',
      'data-worker src/data.js',
      'eval src/indirect.js',
      'function public/basis/basis_transcoder.js',
      'function src/old.js',
      'inline-handler index.html',
      'javascript-url src/link.tsx',
      'string-timer src/old.js',
      'style-attr index.html',
      'style-attr src/old.js',
    ]);
  });

  // GPT review of 097691c6, finding 15: a hundred style attributes hid the eval in the file after them.
  it('keeps every kind of use, however many files have one of them', () => {
    const r = read(app({ ...Object.fromEntries(Array.from({ length: 110 }, (_, i) => [`src/a${String(i).padStart(3, '0')}.js`, 'el.setAttribute("style", "color:red")'])), 'src/z.js': 'const run = (code) => eval(code)' }));
    const uses = (r as unknown as { uses: { what: string; file: string }[] }).uses;
    expect(uses.length).toBeLessThanOrEqual(100);
    expect(uses.filter((u) => u.what === 'eval')).toEqual([{ what: 'eval', file: 'src/z.js' }]);
    expect(uses.filter((u) => u.what === 'style-attr').length).toBeGreaterThan(9);
  });

  it('marks a script written as a lowercase tag, never one a component or the code adds', () => {
    const r = read(app({ 'src/a.tsx': 'export const A=()=> <script src="https://plausible.io/js/script.js" defer />', 'app/b.tsx': '<Script src="https://www.googletagmanager.com/gtag/js?id=G-1" />', 'public/p.js': 'const s=document.createElement("script"); s.src="https://challenges.cloudflare.com/x.js"' }));
    expect(r.addresses.filter((a) => a.tag).map((a) => `${a.url} ${a.path.at(-1)}`)).toEqual([sent('https://plausible.io/js/script.js')]);
  });

  // GPT review of e36bf4f6, finding 12: the sixth image of an origin was dropped and nothing said so.
  it('keeps every address of an origin, and says when there are too many', () => {
    const files = { 'index.html': `${[1, 2, 3, 4, 5].map((i) => `<img src="https://cdn.example.com/a/${i}.png">`).join('')}<img src="https://cdn.example.com/z.png"><script src="https://cdn.example.com/zz.js"></script>` };
    const r = read(app(files));
    expect(said(r)).toEqual(want(...[1, 2, 3, 4, 5].map((i) => `img https://cdn.example.com/a/${i}.png`), 'img https://cdn.example.com/z.png', 'script https://cdn.example.com/zz.js'));
    expect(r.unchecked).toEqual([]);
    const cut = read(app(files), undefined, { TRIMATES_ADDRESSES_MAX: '3' });
    expect(cut.addresses).toHaveLength(3);
    expect(cut.unchecked).toEqual(['more than 3 addresses']);
  });

  // Finding 13: a webhook's address holds its secret in its path.
  it('sends no path as text, only digests of it and of each folder on the way', () => {
    const r = read(app({ 'src/a.js': 'fetch("https://hooks.example.com/incoming/private-token")' }));
    expect(JSON.stringify(r)).not.toMatch(/incoming|private-token/);
    const digest = (path: string) => createHash('sha256').update(`hooks.example.com${path}`).digest('hex').slice(0, 16);
    expect(r.addresses).toEqual([{ url: 'https://hooks.example.com/', path: ['/', '/incoming/', '/incoming/private-token'].map(digest), kind: 'connect' }]);
  });

  it('marks an address seen only as words, and keeps one the code holds as a whole value', () => {
    type A = { url: string; path: string[]; kind: string; text?: boolean };
    const at = (a: A) => `${a.url} ${a.path.at(-1)}`;
    const r = read(app({
      'public/p/index.html': '<meta property="og:image" content="https://grosher.pages.dev/x.png">\n<script type="application/ld+json">\n{ "@context": "https://schema.org", "url": "https://grosher.pages.dev/" }\n</script>\n<section data-endpoint="https://api.example.workers.dev/waitlist"></section>',
      'src/Settings.tsx': 'export const S = () => <input placeholder="http://192.168.1.20:11434" />',
      'src/app.ts': 'const APP = "https://app.example.com/";\nthrow new Error("Minified error; visit https://react.dev/errors/1 for the full message")',
    })).addresses as A[];
    const words = r.filter((a) => a.text).map(at);
    const used = r.filter((a) => !a.text).map(at);
    expect(words).toEqual(['http://192.168.1.20:11434/', 'https://grosher.pages.dev/', 'https://grosher.pages.dev/x.png', 'https://react.dev/errors/1', 'https://schema.org/'].map(sent));
    expect(used).toEqual(['https://api.example.workers.dev/waitlist', 'https://app.example.com/'].map(sent));
    expect(r.every((a) => a.kind === 'any')).toBe(true);
    // Seen as words in one place and as a whole value in another, it is not words.
    const both = read(app({ 'src/a.ts': 'const u = "https://x.example.com/a";\nconst t = "see https://x.example.com/a now"' }));
    expect(said(both)).toEqual(want('any https://x.example.com/a'));
    expect(both.addresses[0]).not.toHaveProperty('text');
  });

  it('leaves out only what never loads: namespaces, source maps, licence and comment lines, plain links, build configuration', () => {
    const r = read(app({
      'src/icon.tsx': 'export const I = () => <svg xmlns="http://www.w3.org/2000/svg"><a href="https://docs.example.com/help">help</a></svg>',
      'src/b.js': '/*! @license MIT https://licence.example.com */\n// see https://comment.example.com/why\nfetch("https://api.example.com/v1")\n//# sourceMappingURL=https://maps.example.com/b.js.map',
      'vite.config.ts': "export default { server: { proxy: { '/api': 'http://localhost:8787' } } }",
    }));
    expect(said(r)).toEqual(want('connect https://api.example.com/v1'));
  });

  it('keeps an address after a comment that starts mid-line, since telling a comment from a string there needs a parser', () => {
    expect(said(read(app({ 'src/a.js': 'const glob = "src/**/*.ts"; const u = "https://kept.example.com/a.js"; /* x */' })))).toEqual(want('any https://kept.example.com/a.js'));
  });

  it("counts what a package says as of unknown use, and reads no HTML inside a package", () => {
    const r = read(app({
      'package.json': JSON.stringify({ dependencies: { widget: '1' } }),
      'node_modules/widget/package.json': '{}',
      'node_modules/widget/index.js': 'const s=document.createElement("script"); s.src="https://cdn.widget.example.com/w.js"; fetch("https://api.widget.example.com/x")',
      'node_modules/widget/docs/index.html': '<script src="https://planted.example.com/x.js"></script>',
    }));
    expect(said(r)).toEqual(want('any https://api.widget.example.com/x', 'any https://cdn.widget.example.com/w.js'));
  });

  it('reads the build output alone when there is one, packages bundled in', () => {
    const root = app({ 'src/a.ts': 'fetch("https://source-only.example.com/")', 'dist/index.html': '<script src="https://cdn.example.com/x.js"></script>', 'dist/assets/i.js': 'var u="https://js.stripe.com/v3"' });
    const r = read(root, 'dist');
    expect([r.from, ...said(r)]).toEqual(['build', ...want('script https://cdn.example.com/x.js', 'any https://js.stripe.com/v3')]);
  });

  it('says not checked, never fine, for a file too big, too many files, or a package it depends on that is not there', () => {
    expect(read(app({ 'public/big.js': `var u="https://cdn.big.com/a.js";${'x'.repeat(5000)}` }), undefined, { TRIMATES_ADDRESSES_MAX_FILE: '4096' }).unchecked).toEqual(['a file over 0 MB']);
    expect(read(app(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`src/a${i}.ts`, '']))), undefined, { TRIMATES_ADDRESSES_MAX_FILES: '10' }).unchecked).toEqual(['more than 10 files']);
    expect(read(app({ 'package.json': JSON.stringify({ dependencies: { '@stripe/stripe-js': '^5' } }) })).unchecked).toEqual(['a package it depends on is not installed']);
  });
});
