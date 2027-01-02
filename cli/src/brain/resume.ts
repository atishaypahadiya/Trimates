import { ChatGPTSession, chatgptBrain, savedCredential } from '../auth/chatgpt.js';
import { findKey } from '../keys/keys.js';
import type { Services } from '../services.js';
import type { ServerKind } from '../local/detect.js';
import type { Brain } from './brain.js';
import { noModel } from './no-model.js';

// The brain chosen last time, if its key can still be found (a server Trimates started is started
// again by the setup screens instead). Not checked with the provider here:
// the first message shows any problem, so launch does not wait on the network.
export function resumeBrain(services: Services): Brain | undefined {
  const choice = services.config.read().brain;
  if (choice?.kind === 'none') return noModel;
  if (choice?.kind === 'local') return choice.file ? undefined : services.localBrain(choice.server as ServerKind, choice.url, choice.model);
  if (choice?.kind === 'chatgpt') {
    const credential = savedCredential(services.keys);
    const { endpoints } = services.chatgpt;
    return credential ? chatgptBrain(choice.model, new ChatGPTSession(credential, { endpoints, keys: services.keys }), endpoints) : undefined;
  }
  if (choice?.kind === 'claude-code') {
    try {
      return services.claudeCode?.brain(choice.model);
    } catch {
      return undefined;
    }
  }
  if (choice?.kind !== 'api') return undefined;
  const id = choice.provider as Parameters<typeof findKey>[0];
  const found = findKey(id, services.keys, services.env);
  return found ? services.apiBrain(id, choice.model, found.key) : undefined;
}
