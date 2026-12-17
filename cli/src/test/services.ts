import { MemoryConfigStore, type UserConfig } from '../config/store.js';
import type { Services } from '../ui/app.js';

export const FOLDER = '/Users/someone/projects/shop';

export function services(config: Partial<UserConfig> = {}): Services & { config: MemoryConfigStore } {
  return { config: new MemoryConfigStore({ trustedFolders: [FOLDER], ...config }) };
}
