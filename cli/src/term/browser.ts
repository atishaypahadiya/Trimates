import { spawn } from 'node:child_process';

// macOS open, with the address as one argument: nothing goes through a shell.
export function openBrowser(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('open', [url], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`open stopped with code ${code}`))));
  });
}
