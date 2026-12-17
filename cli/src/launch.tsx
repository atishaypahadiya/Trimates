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
import { FOCUS_OFF, FOCUS_ON, MOUSE_OFF, MOUSE_ON, TerminalInput, writeNow } from './term/terminal.js';
import { App, type ExitReport } from './ui/app.js';
import { TerminalContext } from './ui/screen.js';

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
  const input = new TerminalInput(process.stdin);
  let report: ExitReport = { lines: [] };

  // Ink leaves the alternate screen itself, on unmount and on signals; the mouse and focus reports
  // are Trimates' own, so it turns them off on every way out, a crash included.
  const restore = () => writeNow(MOUSE_OFF + FOCUS_OFF);
  process.once('exit', restore);

  const app = render(
    <TerminalContext.Provider value={input}>
      <App version={version} folder={folder} services={services} onExit={(r) => (report = r)} />
    </TerminalContext.Provider>,
    {
      stdin: input as unknown as NodeJS.ReadStream,
      alternateScreen: true,
      incrementalRendering: true,
      kittyKeyboard: { mode: 'auto', flags: ['disambiguateEscapeCodes'] },
    },
  );
  writeNow(MOUSE_ON + FOCUS_ON);
  await app.waitUntilExit();
  restore();
  process.stdin.pause();
  if (report.lines.length) process.stdout.write(`${report.lines.join('\n')}\n`);
}
