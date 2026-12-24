import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadsOf, pagesOf } from './page-loads.js';

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});
function app(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'trimates-loads-'));
  roots.push(root);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), text);
  }
  return root;
}

// Grosher at 43e13d9: the waitlist adds Cloudflare's Turnstile script only once the form is focused, on a page
// in the public folder that no probe opens.
const PROJECT_JS = `const wlForm = document.querySelector("form.waitlist");
let widget = null;
const turnstile = () =>
  new Promise((resolve) => {
    window.__onTurnstile = () => resolve(window.turnstile);
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__onTurnstile";
    document.head.append(s);
  });
wlForm.addEventListener("focusin", () => turnstile(), { once: true });
`;
const GROSHER = {
  'index.html': '<!doctype html><div id="root"></div><script type="module" src="/src/main.tsx"></script>',
  'src/main.tsx': "fetch('/api/resolve');",
  'public/project/index.html': '<!doctype html><form class="waitlist"></form><script src="/project/project.js"></script>',
  'public/project/project.js': PROJECT_JS,
  'public/_headers': '/*\n  X-Content-Type-Options: nosniff\n',
};

describe('the pages a policy covers and what the code loads from other origins', () => {
  it('finds the outside script a page adds when a form is focused, and the page in the public folder', () => {
    const root = app(GROSHER);
    expect(pagesOf(root)).toEqual(['GET /', 'GET /project/']);
    expect(loadsOf(root)).toEqual({ loads: [{ kind: 'script', url: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__onTurnstile', file: 'public/project/project.js', line: 7 }], unread: [] });
  });

  it('names each load by the directive kind that governs it', () => {
    const root = app({
      'index.html': '<script src="https://cdn.example.com/a.js"></script><link rel="stylesheet" href="https://fonts.example.com/css"><iframe src="https://player.example.com/v/1"></iframe><img src="https://img.example.com/x.png"><a href="https://elsewhere.example.com/">a link loads nothing</a>',
      'src/app.ts': [
        "const API = 'https://api.example.com/v1';",
        'fetch(API + "/items");',
        'fetch(`https://events.example.com/${id}`);',
        "new WebSocket('wss://live.example.com/socket');",
        "new Worker('https://w.example.com/worker.js');",
        "await import('https://esm.example.com/lib.js');",
        "fetch('/api/same-origin');",
      ].join('\n'),
      'src/style.css': "@font-face { font-family: X; src: url('https://fonts.example.com/x.woff2'); }\n.hero { background: url(https://img.example.com/hero.jpg); }",
    });
    const { loads, unread } = loadsOf(root);
    expect(loads.map((l) => `${l.kind} ${l.url}`)).toEqual([
      'script https://cdn.example.com/a.js',
      'style https://fonts.example.com/css',
      'frame https://player.example.com/v/1',
      'img https://img.example.com/x.png',
      'connect https://api.example.com/v1',
      'connect https://events.example.com/',
      'connect wss://live.example.com/socket',
      'worker https://w.example.com/worker.js',
      'script https://esm.example.com/lib.js',
      'font https://fonts.example.com/x.woff2',
      'img https://img.example.com/hero.jpg',
    ]);
    expect(unread).toEqual([]);
  });

  it('says which file loads from an address it builds in a way that cannot be read', () => {
    const root = app({ 'public/widget.js': 'const s = document.createElement("script");\ns.src = window.CDN + "/w.js";\ndocument.body.append(s);\nfetch(endpointFor(user));' });
    expect(loadsOf(root).unread).toEqual([
      { kind: 'script', file: 'public/widget.js', line: 2 },
      { kind: 'connect', file: 'public/widget.js', line: 4 },
    ]);
  });

  it('reads no tests, dependencies, build output or tooling scripts', () => {
    const root = app({
      'scripts/release.mjs': "fetch('https://tooling.example.com/');",
      'public/scripts/shipped.js': "fetch('https://shipped.example.com/');",
      'src/a.test.ts': "fetch('https://test.example.com/');",
      'node_modules/x/index.js': "fetch('https://dep.example.com/');",
      'dist/index.html': '<script src="https://built.example.com/a.js"></script>',
      'src/b.ts': "fetch('https://real.example.com/');",
    });
    expect(loadsOf(root).loads.map((l) => l.url)).toEqual(['https://shipped.example.com/', 'https://real.example.com/']);
    expect(pagesOf(root)).toEqual(['GET /']);
  });
});
