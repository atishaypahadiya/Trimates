export const USAGE = 'usage: trimates [--continue] | trimates check | trimates --version';

export type Command = { kind: 'chat'; resume: boolean } | { kind: 'version' } | { kind: 'check' } | { kind: 'gallery' } | { kind: 'usage'; problem: string };

// gallery is for development: it exists only with TRIMATES_DEV=1, and is not in the usage line.
export function parse(argv: readonly string[], env: NodeJS.ProcessEnv = {}): Command {
  if (argv.length === 0) return { kind: 'chat', resume: false };
  const [first] = argv;
  if (argv.length === 1 && (first === '--version' || first === '-v')) return { kind: 'version' };
  if (argv.length === 1 && (first === '--continue' || first === '-c')) return { kind: 'chat', resume: true };
  if (argv.length === 1 && first === 'check') return { kind: 'check' };
  if (argv.length === 1 && first === 'gallery' && env.TRIMATES_DEV === '1') return { kind: 'gallery' };
  return { kind: 'usage', problem: `trimates does not take ${argv.join(' ')}` };
}
