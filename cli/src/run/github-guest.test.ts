import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error a guest file, plain JavaScript with no types of its own.
import { commitOf, identity, mirror, placeOf } from '../../vmrun/guest/github.mjs';

const guest = readFileSync(new URL('../../vmrun/guest/guest.sh', import.meta.url), 'utf8');
const fn = (name: string) => guest.match(new RegExp(`^${name}\\(\\) \\{\\n(?:.*\\n)*?\\}$`, 'm'))![0];
const SHA = 'a'.repeat(40);

describe('the copy of GitHub in the VM', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trimates-mirror-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('knows each address a package manager asks for a commit by, and no other', () => {
    const at = `tar/o/r.js/${SHA}`;
    expect(placeOf('codeload.github.com', `/O/r.js/tar.gz/${SHA}`)).toBe(`${at}.tar.gz`);
    expect(placeOf('codeload.github.com:443', `/O/r.js/legacy.tar.gz/${SHA}`)).toBe(`${at}.legacy.tar.gz`);
    expect(placeOf('github.com', `/O/r.js/archive/${SHA}.tar.gz`)).toBe(`${at}.tar.gz`);
    expect(placeOf('api.github.com', '/repos/O/r.js/tarball/aaaaaaa')).toBe('tar/o/r.js/aaaaaaa.legacy.tar.gz');
    for (const [host, path] of [['github.com', '/o/r/issues/new'], ['api.github.com', '/gists'], ['codeload.github.com', '/o/r/tar.gz/main'], ['codeload.github.com', `/o/../tar.gz/${SHA}`], ['codeload.github.com', `/o/%2e%2e/tar.gz/${SHA}`], ['evil.example', `/o/r/tar.gz/${SHA}`], [undefined, undefined]]) expect(placeOf(host, path)).toBeUndefined();
  });

  it('gives out what was downloaded over https its certificate vouches for, and takes nothing in', async () => {
    mkdirSync(join(dir, 'tar/o/r'), { recursive: true });
    writeFileSync(join(dir, `tar/o/r/${SHA}.tar.gz`), 'the tarball');
    const tls = identity();
    const server = mirror(dir, tls);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const ask = (method: string, host: string, path: string, body?: string) =>
      new Promise<string>((done, failed) => {
        const r = request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, method, path, servername: host, headers: { host }, ca: tls.cert }, (res) => {
          let said = '';
          res.on('data', (d: Buffer) => (said += d)).on('end', () => done(`${res.statusCode} ${said}`));
        });
        r.on('error', failed).end(body);
      });
    expect(await ask('GET', 'codeload.github.com', `/o/r/tar.gz/${SHA}`)).toBe('200 the tarball');
    expect(await ask('GET', 'codeload.github.com', `/o/r/tar.gz/${'b'.repeat(40)}`)).toMatch(/^404 /);
    expect(await ask('POST', 'github.com', `/o/r/archive/${SHA}.tar.gz`, 'a secret')).toMatch(/^404 /);
    await expect(ask('GET', 'registry.npmjs.org', '/')).rejects.toThrow(/altnames/);
    server.close();
  });
});

it('takes a tarball only for the commit GitHub wrote into it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'trimates-tarball-'));
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q');
  writeFileSync(join(dir, 'a.txt'), 'a');
  git('add', '.');
  git('commit', '-qm', 'one');
  git('archive', '--format=tar.gz', '-o', 'at.tgz', 'HEAD');
  git('archive', '--format=tar.gz', '-o', 'tree.tgz', 'HEAD^{tree}');
  expect(commitOf(join(dir, 'at.tgz'))).toBe(git('rev-parse', 'HEAD'));
  expect(commitOf(join(dir, 'tree.tgz'))).toBeUndefined();
  expect(commitOf(join(dir, 'a.txt'))).toBeUndefined();
  rmSync(dir, { recursive: true, force: true });
});

describe("the guest's install of what is kept on GitHub", () => {
  const open = fn('github_open');

  it('lets the download user alone out to GitHub, and only before the names lead to the copy', () => {
    const steps = ['only_fetcher', 'github.com codeload.github.com > /etc/squid/trimates-allow.txt', 'github.mjs fetch', 'pkill -KILL -u "$FETCH_USER"', 'systemctl stop squid', 'github.mjs serve', '>> /etc/hosts', '> /etc/squid/trimates-mirror.txt', 'systemctl start squid', '\n  wall_install'].map((s) => open.indexOf(s));
    expect(steps.every((n) => n > 0)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    expect(open).not.toContain('as_app');
    const install = fn('github_install');
    expect(install.indexOf('github_open')).toBeLessThan(install.indexOf('as_app'));
    expect(install.indexOf('github_close')).toBeGreaterThan(install.indexOf('as_app'));
    // What the project's code can ask for is never a list with GitHub in it unless each name leads to this VM.
    const provision = fn('provision');
    const rules = ["'acl here dst 127.0.0.1/32'", "'http_access allow CONNECT mirrored here localhost'", "'http_access deny mirrored'", "'http_access deny to_private'", "'http_access allow localhost'"].map((s) => provision.indexOf(s));
    expect(rules.every((n) => n > 0)).toBe(true);
    expect([...rules].sort((a, b) => a - b)).toEqual(rules);
  });

  it('reads the name asked for inside a connection, and lets it out only when that name is allowed too', () => {
    const provision = fn('provision');
    const rules = ["'ssl_bump peek hello'", "'ssl_bump splice asks_mirrored mirrored here'", "'ssl_bump terminate asks_mirrored'", "'ssl_bump splice asks_allowed'", "'ssl_bump terminate all'"].map((s) => provision.indexOf(s));
    expect(rules.every((n) => n > 0)).toBe(true);
    expect([...rules].sort((a, b) => a - b)).toEqual(rules);
    const close = fn('github_close');
    expect(close.indexOf('systemctl stop squid')).toBeLessThan(close.indexOf('/etc/hosts'));
    expect(close.indexOf('systemctl start squid')).toBeGreaterThan(close.lastIndexOf('trimates-allow.txt'));
  });

  // Run, and not only read: a bracket too many once passed every test that compared the text.
  it('runs its check on a recipe: a plain one passes, and one with a host kept from the project does not', () => {
    const at = mkdtempSync(join(tmpdir(), 'trimates-recipe-'));
    const takes = (egress: string[]) => {
      writeFileSync(join(at, 'recipe.json'), JSON.stringify({ sha: SHA, dir: '', appDir: '', installDir: '', install: 'npm ci', start: 'npm start', port: 3000, ready: ['/'], env: {}, probe: ['bin/k.js'], egress }));
      return spawnSync('bash', ['-c', `R=${join(at, 'recipe.json')}\n${fn('valid_recipe')}\nvalid_recipe`], { encoding: 'utf8' });
    };
    expect(takes(['registry.npmjs.org', 'npm.pkg.github.com'])).toMatchObject({ status: 0, stderr: '' });
    for (const h of ['github.com', 'ssh.github.com', 'raw.githubusercontent.com', 'storage.googleapis.com', 'cdn.playwright.dev']) expect(takes([h]).status).toBe(2);
    rmSync(at, { recursive: true, force: true });
  });

  it('takes no recipe that would let the project itself out to GitHub, or that names more than a commit of a repository', () => {
    const check = fn('valid_recipe');
    expect(check).toContain('((.*[.])?github[.]com|(.*[.])?githubusercontent[.]com|(.*[.])?storage[.]googleapis[.]com|cdn[.]playwright[.]dev|playwright[.]download[.]prss[.]microsoft[.]com)$"; "i") | not) or ascii_downcase == "npm.pkg.github.com"');
    expect(check).toContain('(.commit | type == "string" and test("^[0-9a-f]{7,40}$"))');
    expect(check).toContain('(test("/[.]{1,2}$") | not)');
  });
});
