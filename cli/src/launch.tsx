import { render } from 'ink';
import { App } from './ui/app.js';

export async function launch(version: string): Promise<void> {
  const app = render(<App version={version} />);
  await app.waitUntilExit();
}
