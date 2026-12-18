import type { ConfigStore } from './store.js';

export function isTrusted(store: ConfigStore, folder: string): boolean {
  return store.read().trustedFolders.includes(folder);
}

export function trust(store: ConfigStore, folder: string): void {
  const config = store.read();
  if (!config.trustedFolders.includes(folder)) config.trustedFolders.push(folder);
  store.write(config);
}
