import { readFileSync } from 'node:fs';

// Read at run time from the installed package.json, so the version printed is the one npm installed.
export function version(): string {
  const url = new URL('../package.json', import.meta.url);
  const pkg = JSON.parse(readFileSync(url, 'utf8')) as { version: string };
  return pkg.version;
}
