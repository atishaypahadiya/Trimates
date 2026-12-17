export const USAGE = 'usage: trimates [--continue] | trimates --version';

export type Command = { kind: 'chat'; resume: boolean } | { kind: 'version' } | { kind: 'usage'; problem: string };

export function parse(argv: readonly string[]): Command {
  if (argv.length === 0) return { kind: 'chat', resume: false };
  const [first] = argv;
  if (argv.length === 1 && (first === '--version' || first === '-v')) return { kind: 'version' };
  if (argv.length === 1 && (first === '--continue' || first === '-c')) return { kind: 'chat', resume: true };
  return { kind: 'usage', problem: `trimates does not take ${argv.join(' ')}` };
}
