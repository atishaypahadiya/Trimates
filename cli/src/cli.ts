#!/usr/bin/env node
import { parse, USAGE } from './args.js';
import { version } from './version.js';

// The same codes the inspectors use (sysexits.h). Kept here rather than imported, so --version loads nothing else.
const EXIT_USAGE = 64;
const fail = (what: string, tryThis: string) => {
  const color = process.stderr.isTTY && !process.env.NO_COLOR;
  process.stderr.write(color ? `\x1b[38;2;248;81;73m✗\x1b[39m ${what}\n  \x1b[2m${tryThis}\x1b[22m\n` : `✗ ${what}\n  ${tryThis}\n`);
  process.exitCode = EXIT_USAGE;
};

const command = parse(process.argv.slice(2), process.env);

switch (command.kind) {
  case 'version':
    process.stdout.write(`trimates ${version()}\n`);
    break;
  case 'check': {
    // A second one must not end it either while the hooks run, as it would after once().
    // Left to themselves these end it without its exit hooks, which stop the inspectors and clear away their reports.
    for (const [name, n] of [['SIGHUP', 1], ['SIGINT', 2], ['SIGTERM', 15]] as const) process.on(name, () => process.exit(128 + n));
    const { lines, exit } = await (await import('./check.js')).check();
    process.stdout.write(`${lines.join('\n')}\n`);
    process.exitCode = exit;
    break;
  }
  case 'usage':
    fail(command.problem, USAGE);
    break;
  case 'chat':
    // Ink needs raw input from a terminal; piped input would fail inside Ink with a less useful error.
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      fail('The chat needs a terminal.', 'Run trimates in a terminal window, not with its input or output piped.');
      break;
    }
    process.exitCode = await (await import('./launch.js')).launch(version(), { resume: command.resume });
    break;
  case 'gallery':
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      fail('The gallery needs a terminal.', 'Run it in a terminal window, not with its input or output piped.');
      break;
    }
    await (await import('./launch.js')).gallery();
    break;
}
