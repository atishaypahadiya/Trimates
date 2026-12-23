import { homedir } from 'node:os';
import { realpathSync } from 'node:fs';
import { totalmem } from 'node:os';
import { render } from 'ink';
import { CHATGPT } from './auth/chatgpt.js';
import { onPath } from './agents/detect.js';
import { claudeCodeService } from './brain/claude-code.js';
import { apiBrain, localBrain } from './brain/providers.js';
import { FileSessionStore } from './config/sessions.js';
import { FileConfigStore, trimatesHome } from './config/store.js';
import { KeychainStore } from './keys/keys.js';
import { detectAt, detectDefaults } from './local/detect.js';
import { scanDisk } from './local/disk.js';
import { findLlamaServer, startLlamaServer } from './local/start.js';
import type { Services } from './services.js';
import { openBrowser } from './term/browser.js';
import { pbcopy } from './term/clipboard.js';
import { dimLine, errorLines, errorMessage, EXIT, writeLog } from './term/errors.js';
import { AUTOWRAP_OFF, AUTOWRAP_ON, CLEAR_HOME, ENTER_ALT, FOCUS_OFF, FOCUS_ON, MOUSE_OFF, MOUSE_ON, TerminalInput, writeNow } from './term/terminal.js';
import { App, type ExitReport } from './ui/app.js';
import { Gallery } from './ui/gallery.js';
import { TerminalContext } from './ui/screen.js';

const SIGTERM_EXIT = 128 + 15;

// Resolves with the exit code once the terminal is back as it was.
export async function launch(version: string, { resume }: { resume: boolean }): Promise<number> {
  const home = trimatesHome();
  const config = new FileConfigStore(home);
  const claudeCode = claudeCodeService(process.env, home, config.read().claudeCode === false, (env) => onPath('claude', env));
  const services: Services = {
    config,
    sessions: new FileSessionStore(home),
    keys: new KeychainStore(),
    env: process.env,
    home: homedir(),
    trimatesHome: home,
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
    clipboard: pbcopy,
    chatgpt: { endpoints: CHATGPT, openBrowser },
    ...(claudeCode ? { claudeCode } : {}),
  };
  const folder = realpathSync.native(process.cwd());
  const input = new TerminalInput(process.stdin);
  let report: ExitReport = { lines: [] };
  let crash: unknown;
  let code = 0;

  // Ink leaves the alternate screen itself, on unmount and on signals; the mouse and focus reports
  // are Trimates' own, so it turns them off on every way out, a crash included, and only then gives
  // up raw mode, so a report the terminal sends late is never echoed into the shell.
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    writeNow(MOUSE_OFF + FOCUS_OFF + AUTOWRAP_ON);
  };
  process.once('exit', () => {
    restore();
    input.release();
  });
  input.hold();
  // Cleared and homed before anything is drawn, so row 0 starts at column 0.
  writeNow(ENTER_ALT + CLEAR_HOME);
  // Asked here, in raw mode, rather than by Ink, which asks before its input hooks turn raw mode on.
  const kitty = process.stdin.isTTY && process.stdout.isTTY ? await input.kittyKeyboard() : false;
  writeNow(MOUSE_ON + FOCUS_ON + AUTOWRAP_OFF);

  const app = render(
    <TerminalContext.Provider value={input}>
      <App
        version={version}
        folder={folder}
        services={services}
        resume={resume}
        dev={process.env.TRIMATES_DEV === '1'}
        onReport={(r) => (report = r)}
        onCrash={(error) => fail(error)}
      />
    </TerminalContext.Provider>,
    {
      stdin: input as unknown as NodeJS.ReadStream,
      alternateScreen: true,
      incrementalRendering: true,
      exitOnCtrlC: false,
      patchConsole: true,
      kittyKeyboard: { mode: kitty ? 'enabled' : 'disabled', flags: ['disambiguateEscapeCodes'] },
    },
  );

  function fail(error: unknown) {
    if (crash !== undefined) return;
    crash = error ?? new Error('unknown error');
    code = EXIT.internal;
    app.unmount();
  }
  const onTerm = () => {
    code = SIGTERM_EXIT;
    app.unmount();
  };
  // Trimates takes these over from Ink's exit hook, so it can print the resume line before it goes.
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);
  process.on('SIGTERM', onTerm);

  try {
    await app.waitUntilExit();
  } catch (error) {
    fail(error);
  }
  restore();
  // A report already on its way still arrives in raw mode and is dropped.
  await new Promise((resolve) => setTimeout(resolve, 50));
  input.release();
  process.stdin.pause();
  if (crash !== undefined) {
    let where: string;
    try {
      where = `The details are in ${writeLog(home, crash)}.`;
    } catch {
      where = 'Its details could not be written to ~/.trimates/logs.';
    }
    process.stderr.write(errorLines(`Trimates stopped on an internal error: ${errorMessage(crash)}`, `${where} Please report it with that file.`));
  }
  for (const line of report.lines) process.stdout.write(line.dim ? dimLine(line.text) : `${line.text}\n`);
  process.off('SIGTERM', onTerm);
  if (code === SIGTERM_EXIT) process.exit(code);
  return code;
}

export async function gallery(): Promise<void> {
  const app = render(<Gallery />, { alternateScreen: true, exitOnCtrlC: false, kittyKeyboard: { mode: 'auto', flags: ['disambiguateEscapeCodes'] } });
  await app.waitUntilExit();
}
