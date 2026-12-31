import { spawn } from 'node:child_process';

// The text goes to pbcopy on its standard input, so it never sits in an argument list. pbcopy reads
// bytes in the locale's encoding, and a terminal started without one would get accents and emoji mangled.
export function copyWith(argv: [string, ...string[]], text: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), { stdio: ['pipe', 'ignore', 'pipe'], env: { ...env, LC_CTYPE: 'UTF-8' } });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || `${argv[0]} stopped with code ${code}`))));
    // A command that stops early breaks this pipe; its exit code and its own words say why.
    child.stdin.on('error', () => {});
    child.stdin.end(text);
  });
}

export const pbcopy = (text: string) => copyWith(['pbcopy'], text);
