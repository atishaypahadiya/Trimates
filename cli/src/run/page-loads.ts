import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// The pages a Content-Security-Policy for a whole app is sent with, read from the run's checkout, and what the
// app ships from other origins, as the VM's reader (vmrun/guest/addresses.mjs) says it.

export type LoadKind = 'script' | 'style' | 'worker' | 'frame' | 'connect' | 'img' | 'font';
// kind 'any': the reader could not tell how the address is used; text, when it saw the address only as words
// (part of a longer string, a page's text, JSON-LD). url is absent for one whose address the code builds; file
// and line, where the address was read on this Mac.
// tag: a script written as a <script src> tag, which 'strict-dynamic' does not let through without a nonce.
export type Load = { kind: LoadKind | 'any'; url?: string; file?: string; line?: number; text?: true; tag?: true };

// Kept with the VM's reader (control.mjs and addresses.mjs), which number the loads the same way.
export const MAX_LOADS = 300;
const MAX_PAGES = 40;
const MAX_ENTRIES = 20_000;
const PAGE_PATH = /^\/[\x21-\x7e]{0,200}$/;

// The HTML pages a policy for the whole app is sent with: / and every page in its public folder. past: there
// were more than a comparison asks, so the rest were not checked.
export function pagesOf(root: string): { pages: string[]; past: boolean } {
  const pages = new Set(['GET /']);
  let past = false;
  let seen = 0;
  const walk = (rel: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(join(root, rel)).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (++seen > MAX_ENTRIES) {
        past = true;
        return;
      }
      const p = `${rel}/${n}`;
      let st;
      try {
        st = lstatSync(join(root, p));
      } catch {
        continue;
      }
      if (st.isDirectory() && depth < 8) walk(p, depth + 1);
      else if (st.isFile() && /\.html?$/i.test(n)) {
        const path = `/${p.split('/').slice(1).join('/').replace(/(?:^|\/)index\.html?$/i, (x) => (x.startsWith('/') ? '/' : ''))}`;
        if (!PAGE_PATH.test(path) || /[\s:*?#]/.test(path)) continue;
        if (pages.size >= MAX_PAGES) past = true;
        else pages.add(`GET ${path}`);
      }
    }
  };
  // A top folder that is a link is never followed: it can point out of the checkout.
  for (const top of ['public', 'static']) {
    try {
      if (lstatSync(join(root, top)).isDirectory()) walk(top, 0);
    } catch {
      // No such folder.
    }
  }
  return { pages: [...pages].sort((a, b) => (a === 'GET /' ? -1 : b === 'GET /' ? 1 : a.localeCompare(b))), past };
}
