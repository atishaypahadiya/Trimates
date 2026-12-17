import { realpathSync } from 'node:fs';
import { render } from 'ink';
import { FileConfigStore, trimatesHome } from './config/store.js';
import { App } from './ui/app.js';

export async function launch(version: string): Promise<void> {
  const services = { config: new FileConfigStore(trimatesHome()) };
  const folder = realpathSync(process.cwd());
  const app = render(<App version={version} folder={folder} services={services} />);
  await app.waitUntilExit();
}
