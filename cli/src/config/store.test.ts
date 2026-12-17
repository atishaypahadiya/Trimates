import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileConfigStore } from './store.js';
import { isTrusted, trust } from './trust.js';

const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
});
const scratchHome = () => {
  const parent = mkdtempSync(join(tmpdir(), 'trimates-home-'));
  homes.push(parent);
  return join(parent, '.trimates');
};

describe('the user config', () => {
  it('starts empty when there is no file', () => {
    expect(new FileConfigStore(scratchHome()).read()).toEqual({ trustedFolders: [] });
  });

  it('remembers trusted folders, in a file only the user can read', () => {
    const home = scratchHome();
    const store = new FileConfigStore(home);
    expect(isTrusted(store, '/a/project')).toBe(false);
    trust(store, '/a/project');
    trust(store, '/a/project');
    expect(isTrusted(new FileConfigStore(home), '/a/project')).toBe(true);
    expect(new FileConfigStore(home).read().trustedFolders).toEqual(['/a/project']);
    expect(statSync(join(home, 'config.json')).mode & 0o777).toBe(0o600);
    expect(statSync(home).mode & 0o777).toBe(0o700);
    expect(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))).toEqual({ trustedFolders: ['/a/project'] });
  });
});
