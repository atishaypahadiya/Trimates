import { describe, expect, it } from 'vitest';
import { madeUpValue } from './apps.js';
import type { AppRecipe } from './recipe.js';
import { fromSaved, savedRecipesIn, type SavedRecipe, toSaved, withSavedRecipes } from './recipe-saved.js';

const RULES: AppRecipe = { install: 'npm ci', build: 'npm run build', start: 'npm start', egress: ['registry.npmjs.org'], env: { A: '1', B: '2', TOKEN: madeUpValue('TOKEN', []) }, appDir: 'api', installDir: '', services: [] };
const TRIED = { install: 'npm install', start: 'node x.js', egress: ['registry.npmjs.org'], env: { A: '1', C: 'plain', DATABASE_URL: madeUpValue('DATABASE_URL', ['postgres']), KEY: 'k' }, shapes: { KEY: 'hex:32' as const }, appDir: 'web', installDir: 'web', services: ['postgres' as const], migrate: ['npm run m'], seed: [], steps: [{ dir: 'web', run: 'npm run gen' }], port: 4000 };

describe('how an app started, as TRIMATES.md keeps it', () => {
  it('is read back as the recipe that ran, with addresses and made-up values from Trimates', () => {
    const text = withSavedRecipes('# Mine\n\nnotes\n', { api: toSaved(TRIED, RULES) });
    expect(text).toMatch(/^# Mine\n\nnotes\n\n## Start recipes\n/);
    const back = savedRecipesIn(text).api as Extract<SavedRecipe, { recipe: unknown }>;
    expect(fromSaved(back.recipe, RULES)).toEqual({ ...TRIED, env: { ...TRIED.env, KEY: madeUpValue('KEY', ['postgres']) } });
    expect(text).not.toContain(TRIED.env.DATABASE_URL);
  });
  it('keeps which of a database’s values a setting is, and never the value of one that names a secret', () => {
    const r = { ...TRIED, env: { ...TRIED.env, SQLPASSWORD: madeUpValue('POSTGRES_PASSWORD', ['postgres']) } };
    const text = withSavedRecipes(undefined, { '': toSaved(r, RULES) });
    expect(text).toContain('"SQLPASSWORD":{"as":"postgres.password"}');
    const back = savedRecipesIn(text)[''] as Extract<SavedRecipe, { recipe: unknown }>;
    expect(fromSaved(back.recipe, RULES).env.SQLPASSWORD).toBe(r.env.SQLPASSWORD);
  });
  it('gives back no setting that would make the copy weaker than the app, whoever wrote the file', () => {
    const text = withSavedRecipes(undefined, { '': toSaved(TRIED, RULES) }).replace('"C":"plain"', '"C":"plain","AUTH_DISABLED":"true","SKIP_CSRF":{"as":"true"},"RATE_LIMIT_ENABLED":"true"');
    const back = savedRecipesIn(text)[''] as Extract<SavedRecipe, { recipe: unknown }>;
    const { env } = fromSaved(back.recipe, RULES);
    expect(env).toMatchObject({ C: 'plain', RATE_LIMIT_ENABLED: 'true' });
    expect(env).not.toHaveProperty('AUTH_DISABLED');
    expect(env).not.toHaveProperty('SKIP_CSRF');
  });
  it('changes its own section alone, and takes an app out', () => {
    const one = withSavedRecipes('# T\n\n## Services\n\nredis\n', { '': { dockerfile: 'Dockerfile' }, api: { dockerfile: 'api/Dockerfile' } });
    const two = withSavedRecipes(`${one}\n## After\n\nx\n`, { api: undefined });
    expect(savedRecipesIn(two)).toEqual({ '': { dockerfile: 'Dockerfile' } });
    expect(two).toContain('## Services\n\nredis\n');
    expect(two).toContain('## After\n\nx\n');
    expect(withSavedRecipes(two, { '': undefined })).not.toContain('Start recipes');
  });
  it('is not read when it is anything but a plain recipe', () => {
    const good = (toSaved(TRIED, RULES) as { recipe: Record<string, unknown> }).recipe;
    const reads = (x: unknown, dir = 'api') => Object.keys(savedRecipesIn(`## Start recipes\n\n\`\`\`json\n${JSON.stringify({ [dir]: x })}\n\`\`\`\n`)).length;
    expect(reads(good)).toBe(1);
    for (const bad of [{ folder: '../x' }, { folder: '/etc' }, { start: 'a\nb' }, { start: 'x'.repeat(301) }, { start: 'a\u202e' }, { steps: [{ folder: '..', run: 'a' }] }, { steps: Array(21).fill({ folder: '', run: 'a' }) }, { services: ['mongodb'] }, { port: 70000 }, { settings: { PATH: '/x' } }, { settings: { API_KEY: 'real-value' } }, { settings: { 'A B': null } }, { settings: { K: { shape: 'evil' } } }, { migrate: 'x' }]) expect([bad, reads({ ...good, ...bad })]).toEqual([bad, 0]);
    expect(reads(good, '../up')).toBe(0);
    for (const dockerfile of ['../Dockerfile', '/etc/passwd', '.env', 'a b', '']) expect([dockerfile, reads({ dockerfile })]).toEqual([dockerfile, 0]);
    expect(savedRecipesIn('## Start recipes\n\n```json\n{oops\n```\n')).toEqual({});
  });
});
