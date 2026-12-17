import { realpathSync } from 'node:fs';
import { render } from 'ink';
import { apiBrain } from './brain/providers.js';
import { FileConfigStore, trimatesHome } from './config/store.js';
import { KeychainStore } from './keys/keys.js';
import type { Services } from './services.js';
import { App } from './ui/app.js';

export async function launch(version: string): Promise<void> {
  const services: Services = {
    config: new FileConfigStore(trimatesHome()),
    keys: new KeychainStore(),
    env: process.env,
    apiBrain,
  };
  const folder = realpathSync(process.cwd());
  const app = render(<App version={version} folder={folder} services={services} />);
  await app.waitUntilExit();
}
