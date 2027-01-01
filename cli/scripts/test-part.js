// One of the two parts of the suite: node scripts/test-part.js <1|2>
// run.test.ts takes about 10 of the suite's 13 minutes on GitHub, and no runner can share one file, so the parts are
// listed by what they take and not by folder.
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// What is wrong with the lists: a file that no part runs would be a test nobody misses.
export function wrongWith(parts, files) {
  const listed = Object.values(parts).flat();
  return [
    ...files.filter((f) => !listed.includes(f)).map((f) => `${f} is in no part: add it to cli/test-parts.json`),
    ...[...new Set(listed.filter((f, i) => listed.indexOf(f) !== i))].map((f) => `${f} is listed twice`),
    ...listed.filter((f) => !files.includes(f)).map((f) => `${f} is listed and not there`),
  ];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cli = join(dirname(fileURLToPath(import.meta.url)), '..');
  const parts = JSON.parse(readFileSync(join(cli, 'test-parts.json'), 'utf8'));
  // As vitest finds them, wherever in the package they are.
  const files = globSync('**/*.{test,spec}.?(c|m)[jt]s?(x)', { cwd: cli, exclude: (f) => /(?:^|\/)(?:node_modules|dist|\.git)$/.test(typeof f === 'string' ? f : f.name) }).sort();
  const wrong = wrongWith(parts, files);
  if (wrong.length) {
    console.error(wrong.join('\n'));
    process.exit(1);
  }
  const mine = Object.hasOwn(parts, process.argv[2]) ? parts[process.argv[2]] : [];
  if (!mine.length) {
    console.error(`there is no part ${process.argv[2] ?? ''} in cli/test-parts.json`);
    process.exit(1);
  }
  console.log(`part ${process.argv[2]}: ${mine.length} of ${files.length} test files`);
  process.exit(spawnSync('vitest', ['run', ...mine], { cwd: cli, stdio: 'inherit' }).status ?? 1);
}
