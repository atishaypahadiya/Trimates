import { describe, expect, it } from 'vitest';
import { codePages } from './code-pages.js';

const project = (files: Record<string, string>) => ({ files: Object.keys(files), read: (f: string) => files[f] });
const needs = (...deps: string[]) => JSON.stringify({ dependencies: Object.fromEntries(deps.map((d) => [d, '1'])) });

describe('the pages the code names', () => {
  it('are the page files of its framework, and none with a parameter, a slot or a private folder', () => {
    const next = project({ 'package.json': needs('next'), 'app/page.tsx': '', 'app/(shop)/orders/page.tsx': '', 'app/orders/[id]/page.tsx': '', 'app/@modal/x/page.tsx': '', 'app/(.)photo/page.tsx': '', 'app/_parts/page.tsx': '', 'app/orders/row.tsx': '', 'pages/about.tsx': '', 'pages/_app.tsx': '', 'pages/api/pay.ts': '', 'pages/help/index.js': '', 'pages/404.tsx': '' });
    expect(codePages(next, '')).toEqual(['/about', '/help', '/orders']);
    expect(codePages(project({ 'package.json': needs('@sveltejs/kit'), 'src/routes/+page.svelte': '', 'src/routes/(app)/team/+page.svelte': '', 'src/routes/u/[name]/+page.svelte': '' }), '')).toEqual(['/team']);
    expect(codePages(project({ 'package.json': needs('nuxt'), 'pages/index.vue': '', 'pages/prices.vue': '', 'pages/[slug].vue': '' }), '')).toEqual(['/prices']);
  });

  it('are not the files of a folder called pages where nothing serves it by name', () => {
    expect(codePages(project({ 'package.json': needs('react'), 'src/pages/Login.tsx': '' }), '')).toEqual([]);
    // A server and the app whose built pages it serves.
    expect(codePages(project({ 'api/package.json': needs('express'), 'web/package.json': needs('nuxt'), 'web/pages/prices.vue': '', 'docs/package.json': needs('nuxt'), 'docs/pages/start.vue': '' }), 'api', ['web'])).toEqual(['/prices']);
  });

  it('are the whole paths a router is given, not a part of one', () => {
    const app = "<Route path=\"/team\" element={<Team />} /><Route path='/u/:id' /><Route path=\"edit\" />\nconst r = [{ path: '/prices' }, { path: '*' }, { path: '/files/*' }]";
    expect(codePages(project({ 'package.json': needs('react-router-dom'), 'src/App.tsx': app, 'src/App.test.tsx': "<Route path='/only-in-a-test' />" }), '')).toEqual(['/team', '/prices']);
  });

  it('are those of the app that runs, and none where that is not known', () => {
    const two = project({ 'apps/web/package.json': needs('next'), 'apps/web/app/cart/page.tsx': '', 'apps/admin/package.json': needs('next'), 'apps/admin/app/users/page.tsx': '' });
    expect(codePages(two, 'apps/web')).toEqual(['/cart']);
    expect(codePages(two, undefined)).toEqual([]);
    expect(codePages(two, '')).toEqual([]);
  });
});
