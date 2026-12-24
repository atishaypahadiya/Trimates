import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Two apps, each missing a header the other sets, started by a command that builds one and serves the other:
// apps/api answers, so only its findings can be judged. identity: a git name for fixes to be committed under.
export function twoApps({ identity = false } = {}): { root: string; project: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'trimates-real-two-')));
  const project = join(root, 'two');
  const write = (path: string, text: string) => {
    mkdirSync(join(project, path, '..'), { recursive: true });
    writeFileSync(join(project, path), text);
  };
  const serve = (headers: string[], name: string) =>
    ["const http = require('node:http');", 'http.createServer((req, res) => {', "  res.setHeader('content-type', 'text/html');", ...headers, `  res.end('<!doctype html><title>${name}</title><h1>${name}</h1>');`, '}).listen(Number(process.env.PORT), process.env.HOSTNAME);', ''].join('\n');
  write('package.json', JSON.stringify({ name: 'two', private: true, workspaces: ['apps/*'], scripts: { start: 'npm run build -w apps/web && node apps/api/server.js' } }));
  write('apps/api/package.json', JSON.stringify({ name: '@two/api', private: true, scripts: { start: 'node server.js' } }));
  // Referrer-Policy set plainly; nosniff under a name the code does not spell out, so only the running app shows it.
  write('apps/api/server.js', serve(["  res.setHeader('referrer-policy', 'no-referrer');", "  res.setHeader(['x-content', 'type', 'options'].join('-'), 'nosniff');"], 'api'));
  write('apps/web/package.json', JSON.stringify({ name: '@two/web', private: true, scripts: { build: 'node build.js', start: 'node server.js' } }));
  write('apps/web/build.js', "require('node:fs').mkdirSync('dist', { recursive: true });\nrequire('node:fs').writeFileSync('dist/index.html', '<!doctype html><title>web</title>');\n");
  write('apps/web/server.js', serve(["  res.setHeader('content-security-policy', \"default-src 'self'; frame-ancestors 'none'\");"], 'web'));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: project, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'two');
  if (identity) {
    git('config', 'user.name', 'Pat Person');
    git('config', 'user.email', 'pat@example.com');
  }
  return { root, project };
}
