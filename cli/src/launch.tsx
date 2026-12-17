import { realpathSync } from 'node:fs';
import { totalmem } from 'node:os';
import { render } from 'ink';
import { apiBrain, localBrain } from './brain/providers.js';
import { FileConfigStore, trimatesHome } from './config/store.js';
import { KeychainStore } from './keys/keys.js';
import { detectAt, detectDefaults } from './local/detect.js';
import { scanDisk } from './local/disk.js';
import { findLlamaServer, startLlamaServer } from './local/start.js';
import type { Services } from './services.js';
import { App } from './ui/app.js';

export async function launch(version: string): Promise<void> {
  const services: Services = {
    config: new FileConfigStore(trimatesHome()),
    keys: new KeychainStore(),
    env: process.env,
    apiBrain,
    localBrain,
    local: {
      detect: () => detectDefaults(),
      detectAt: (url) => detectAt(url),
      scanDisk: () => scanDisk(),
      llamaServer: findLlamaServer(),
      start: startLlamaServer,
      totalMemory: totalmem(),
    },
  };
  const folder = realpathSync(process.cwd());
  const app = render(<App version={version} folder={folder} services={services} />);
  await app.waitUntilExit();
}
