import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CHROMIUM_SIZE, chromiumFor, installChromium } from '../inspectors/chromium.js';
import { oneLine, tidy } from './paths.js';
import type { ToolContext } from './types.js';

export type NoChromium = { error: string; summary: string };
// Chromium is missing and the person can be asked: what the question says, and what a yes runs.
export type ChromiumNeed = { cli: string; command: string; folder: string; script: string; disclosure: string };

// Whether Itten can measure a page now. Nothing to do when Chromium is there, or when Trimates cannot tell
// (Itten then says itself what is missing). Read-only mode, or no one to ask, downloads nothing and says the
// command that would.
export async function chromiumNeeded(ctx: ToolContext, ittenScript: string): Promise<undefined | NoChromium | ChromiumNeed> {
  const check = ctx.inspectors?.chromium?.check ?? chromiumFor;
  const state = await check(ittenScript, ctx.env);
  if (state.status !== 'missing') return undefined;
  const command = `node ${tidy(state.cli, ctx.home)} install chromium`;
  const yourself = `To install it yourself: ${command}`;
  if (!ctx.permit) return { error: `The design check (Itten) needs Chromium, which is not installed, and there is no one to ask here before downloading it. ${yourself}`, summary: 'no Chromium' };
  if (ctx.permit.rules.mode === 'read-only') return { error: `The design check (Itten) needs Chromium, which is not installed, and read-only mode downloads nothing. ${yourself}`, summary: 'no Chromium' };
  let version = '';
  try {
    version = ` ${(JSON.parse(readFileSync(join(dirname(state.cli), 'package.json'), 'utf8')) as { version?: string }).version ?? ''}`.trimEnd();
  } catch {}
  const folder = tidy(dirname(state.folders[0]!), ctx.home);
  return {
    cli: state.cli,
    command,
    folder,
    script: ittenScript,
    disclosure: `For the design check (Itten), Trimates measures pages in Chromium, which is not on this Mac yet. The Playwright${version} bundled with Trimates downloads it from Playwright's servers (cdn.playwright.dev) into ${folder}, where Playwright keeps its browsers: ${CHROMIUM_SIZE} on disk. Nothing in your project changes, and later runs use it without asking.`,
  };
}

// The download a yes agreed to, then a look that it finished.
export async function installNeeded(ctx: ToolContext, need: ChromiumNeed): Promise<true | NoChromium> {
  const check = ctx.inspectors?.chromium?.check ?? chromiumFor;
  const install = ctx.inspectors?.chromium?.install ?? installChromium;
  const done = await install(need.cli, ctx.env, ctx.signal);
  if ('error' in done) return { error: `Chromium could not be installed: ${done.error}. The design check (Itten) was not run. To try again: ${need.command}`, summary: 'Chromium not installed' };
  const after = await check(need.script, ctx.env);
  if (after.status === 'missing') return { error: `Playwright finished, but Chromium is still not complete in ${need.folder}. The design check (Itten) was not run. To try again: ${need.command}`, summary: 'Chromium not installed' };
  return true;
}

// run_inspector's way: Chromium, when missing, gets a question of its own after the one about the page.
export async function readyChromium(ctx: ToolContext, ittenScript: string): Promise<true | NoChromium> {
  const need = await chromiumNeeded(ctx, ittenScript);
  if (need === undefined) return true;
  if ('error' in need) return need;
  const decision = await ctx.permit!.ask({ title: 'Download Chromium for the design check (Itten)', command: need.command, cwd: oneLine(need.folder), tier: 2, reason: need.disclosure });
  if (decision === 'no') {
    ctx.permit!.declined();
    return { error: `The user said no, so Chromium was not downloaded and the design check (Itten) was not run. To install it yourself: ${need.command}`, summary: 'Chromium not downloaded' };
  }
  return installNeeded(ctx, need);
}
