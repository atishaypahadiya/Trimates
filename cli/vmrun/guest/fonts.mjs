// Answers for a build that stopped at Google Fonts, whose address stays closed in the VM: Next's own switch for its
// tests, NEXT_FONT_GOOGLE_MOCKED_RESPONSES, names a module that gives the CSS for each address in place of Google.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ANSI = /\x1b\[[0-9;]*m/g;
const STOPPED = /Failed to fetch .{1,80} from Google Fonts/;
const ASKED = /https:\/\/fonts\.googleapis\.com\/css2\?[\w+:;,@.&=%~-]{1,1000}/g;
const MAX_ASKED = 200;

// The addresses the build's log names, or undefined when it did not stop at a font.
export function fontsAsked(log) {
  const text = log.replace(ANSI, '');
  return STOPPED.test(text) ? [...new Set(text.match(ASKED) ?? [])].slice(0, MAX_ASKED) : undefined;
}

// webpack looks each address up in the module, so a Proxy answers any. Turbopack takes the module as JSON first and
// finds only what is listed: the addresses its first build named. It would also fetch a font file the CSS names,
// switch or not, so the CSS names none.
export const answersFor = (asked) => `const css = (url) => {
  const family = (/[?&]family=([\\w+]{1,80})/.exec(url)?.[1] ?? '').replaceAll('+', ' ');
  return \`@font-face {\\n  font-family: '\${family}';\\n  src: local('Arial');\\n}\\n\`;
};
const listed = Object.fromEntries(${JSON.stringify(asked)}.map((url) => [url, css(url)]));
module.exports = new Proxy(listed, {
  get: (known, url) => known[url] ?? (typeof url === 'string' && url.startsWith('https://fonts.googleapis.com/') ? css(url) : undefined),
});
`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const asked = fontsAsked(readFileSync(process.argv[2], 'utf8'));
  if (!asked) process.exit(1);
  mkdirSync(process.argv[3], { recursive: true });
  writeFileSync(join(process.argv[3], 'answers.js'), answersFor(asked), { mode: 0o644 });
}
