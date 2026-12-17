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
    break;
}
