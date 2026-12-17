#!/usr/bin/env node
import { parse, USAGE } from './args.js';
import { version } from './version.js';

// The same code the inspectors use for an invocation they do not accept (EX_USAGE).
const EXIT_USAGE = 64;

const command = parse(process.argv.slice(2));

switch (command.kind) {
  case 'version':
    process.stdout.write(`trimates ${version()}\n`);
    break;
  case 'usage':
    process.stderr.write(`${command.problem}\n${USAGE}\n`);
    process.exitCode = EXIT_USAGE;
    break;
  case 'chat':
    // Ink needs raw input from a terminal; piped input would fail inside Ink with a less useful error.
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      process.stderr.write('trimates: the chat needs a terminal; run trimates in one\n');
      process.exitCode = EXIT_USAGE;
      break;
    }
    await (await import('./launch.js')).launch(version());
    break;
}
