export const USAGE = 'usage: trimates | trimates --version';

export type Command = { kind: 'chat' } | { kind: 'version' } | { kind: 'usage'; problem: string };

export function parse(argv: readonly string[]): Command {
  if (argv.length === 0) return { kind: 'chat' };
  const [first] = argv;
  if (argv.length === 1 && (first === '--version' || first === '-v')) return { kind: 'version' };
  return { kind: 'usage', problem: `trimates: not an invocation trimates accepts: ${argv.join(' ')}` };
}
