// GitHub, as far as an install in the VM can see it: the tarballs a user of the VM's own downloaded, at the commits
// the lockfile names, and nothing else. The names github.com, codeload.github.com and api.github.com lead here while
// the project's install runs, so its code never reaches the real ones.
import { spawnSync } from 'node:child_process';
import { createReadStream, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = String.raw`([A-Za-z0-9-]{1,39})\/((?!\.{1,2}\/)[A-Za-z0-9._-]{1,100})`;
const COMMIT = '([0-9a-f]{7,40})';
// GitHub makes two tarballs of a commit, which differ in the name of the folder inside; the lockfile's hash is of one.
const PLACES = [
  ['codeload.github.com', new RegExp(`^/${REPO}/tar\\.gz/${COMMIT}$`), 'tar.gz'],
  ['codeload.github.com', new RegExp(`^/${REPO}/legacy\\.tar\\.gz/${COMMIT}$`), 'legacy.tar.gz'],
  ['github.com', new RegExp(`^/${REPO}/archive/${COMMIT}\\.tar\\.gz$`), 'tar.gz'],
  ['github.com', new RegExp(`^/${REPO}/tarball/${COMMIT}$`), 'legacy.tar.gz'],
  ['api.github.com', new RegExp(`^/repos/${REPO}/tarball/${COMMIT}$`), 'legacy.tar.gz'],
];

// The file a request is for, within the folder of what was downloaded; undefined for any other request.
export function placeOf(host, url) {
  const name = String(host ?? '').toLowerCase().replace(/:443$/, '');
  const path = String(url ?? '').replace(/\?.*$/, '');
  for (const [at, re, kind] of PLACES) {
    const m = at === name ? re.exec(path) : null;
    if (m) return join('tar', m[1].toLowerCase(), m[2].toLowerCase().replace(/\.git$/, ''), `${m[3]}.${kind}`);
  }
  return undefined;
}

// Made as it starts and gone when it stops: the key is only ever in this process, and the certificate, which can sign
// no other, is the one thing the install is told to trust.
export function identity() {
  const config = `[req]\ndistinguished_name=dn\nx509_extensions=x\nprompt=no\n[dn]\nCN=github.com\n[x]\nbasicConstraints=critical,CA:FALSE\nsubjectAltName=${[...new Set(PLACES.map(([h]) => h))].map((h) => `DNS:${h}`).join(',')}\n`;
  // A file, as Node hands a child its input as a socket, which Linux does not open again as /dev/stdin.
  const at = mkdtempSync(join(tmpdir(), 'mirror-'));
  writeFileSync(join(at, 'req.cnf'), config);
  const r = spawnSync('openssl', ['req', '-x509', '-config', join(at, 'req.cnf'), '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-keyout', '-', '-out', '-'], { encoding: 'utf8', timeout: 60_000 });
  rmSync(at, { recursive: true, force: true });
  const of = (kind) => new RegExp(`-----BEGIN ${kind}-----[\\s\\S]+?-----END ${kind}-----\\n`).exec(r.stdout ?? '')?.[0];
  const key = of('PRIVATE KEY');
  const cert = of('CERTIFICATE');
  if (!key || !cert) throw new Error('the mirror could not make its certificate');
  return { key, cert };
}

export const mirror = (dir, tls) =>
  createServer(tls, (req, res) => {
    const rel = req.method === 'GET' || req.method === 'HEAD' ? placeOf(req.headers.host, req.url) : undefined;
    let size;
    try {
      if (rel) size = statSync(join(dir, rel)).size;
    } catch {
      // Not one of those downloaded.
    }
    if (size === undefined) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('The VM holds only the commits the lockfile names.\n');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/x-gzip', 'content-length': size });
    if (req.method === 'HEAD') res.end();
    else createReadStream(join(dir, rel)).on('error', () => res.destroy()).pipe(res);
  });

const run = (command, args, ms) => spawnSync(command, args, { encoding: 'utf8', timeout: ms, killSignal: 'SIGKILL', maxBuffer: 1 << 20, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' } });
// A repository can hold anything, so git takes it over https alone, checks each object and runs nothing of it.
const GIT = ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'transfer.fsckObjects=true', '-c', 'core.hooksPath=/dev/null', '-c', 'credential.helper='];

// The commit GitHub writes into each tarball it makes. A commit given by its first characters can name a branch too.
export function commitOf(file) {
  const r = spawnSync('bash', ['-c', 'gzip -dc -- "$1" 2>/dev/null | head -c 4096 | git get-tar-commit-id', '_', file], { encoding: 'utf8', timeout: 30_000 });
  return /^[0-9a-f]{40}$/.exec((r.stdout ?? '').trim())?.[0];
}

// Each commit as GitHub's two tarballs of it and, when the lockfile gives it whole, as a git repository, since npm,
// Yarn and Bun can ask for any of them. Says of each whether it is here: got, private or failed.
export function download(dir, wanted) {
  const until = Date.now() + 600_000;
  const left = () => Math.max(1, Math.min(180_000, until - Date.now()));
  return wanted.map(({ repo, commit }) => {
    const code = (kind) => {
      const to = join(dir, placeOf('codeload.github.com', `/${repo}/${kind}/${commit}`));
      mkdirSync(dirname(to), { recursive: true });
      const r = run('curl', ['-sS', '--proto', '=https', '--max-filesize', '209715200', '-o', `${to}.part`, '-w', '%{http_code}', `https://codeload.github.com/${repo}/${kind}/${commit}`], left());
      const right = r.status === 0 && r.stdout === '200' && commitOf(`${to}.part`)?.startsWith(commit);
      if (right) renameSync(`${to}.part`, to);
      else rmSync(`${to}.part`, { force: true });
      return right || (r.status === 0 && r.stdout !== '200') ? r.stdout : 'failed';
    };
    const codes = [code('tar.gz'), code('legacy.tar.gz')];
    if (codes.includes('404')) return 'private';
    if (codes.some((c) => c !== '200')) return 'failed';
    if (commit.length === 40) {
      const bare = join(dir, 'git', `${repo}.git`);
      mkdirSync(dirname(bare), { recursive: true });
      const name = `refs/heads/locked-${commit}`;
      const made = [['init', '-q', '--bare', bare], ['-C', bare, 'fetch', '-q', '--depth=1', '--no-tags', `https://github.com/${repo}.git`, `${commit}:${name}`], ['-C', bare, 'symbolic-ref', 'HEAD', name]].every((args) => run('git', [...GIT, ...args], left()).status === 0);
      if (!made) return 'failed';
    }
    return 'got';
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, dir, arg] = process.argv.slice(2);
  if (mode === 'serve') {
    const tls = identity();
    mirror(dir, tls).listen(Number(arg ?? 443), '127.0.0.1', () => writeFileSync(join(dir, 'mirror.crt'), tls.cert));
  } else for (const [i, said] of download(dir, JSON.parse(readFileSync(arg, 'utf8')).github).entries()) if (said !== 'got') console.error(`guest: github ${i} ${said}`);
}
