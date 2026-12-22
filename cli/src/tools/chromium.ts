import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CHROMIUM_SIZE, chromiumFor, installChromium } from '../inspectors/chromium.js';
import { oneLine, tidy } from './paths.js';
import type { ToolContext } from './types.js';

export type NoChromium = { error: string; summary: string };

// Itten's browsers, before Itten runs: there already, or downloaded once with the person's yes. Read-only mode
// and a no download nothing, and say the command that would; so does a download that fails. When Trimates
// cannot tell, Itten runs and says itself what is missing.
export async function readyChromium(ctx: ToolContext, ittenScript: string): Promise<true | NoChromium> {
  const check = ctx.inspectors?.chromium?.check ?? chromiumFor;
  const install = ctx.inspectors?.chromium?.install ?? installChromium;
  const state = await check(ittenScript, ctx.env);
  if (state.status !== 'missing') return true;
  const command = `node ${tidy(state.cli, ctx.home)} install chromium`;
  const yourself = `To install it yourself: ${command}`;
  if (!ctx.permit) return { error: `Itten needs Chromium, which is not installed, and there is no one to ask here before downloading it. ${yourself}`, summary: 'no Chromium' };
  if (ctx.permit.rules.mode === 'read-only') return { error: `Itten needs Chromium, which is not installed, and read-only mode downloads nothing. ${yourself}`, summary: 'no Chromium' };
  let version = '';
  try {
    version = ` ${(JSON.parse(readFileSync(join(dirname(state.cli), 'package.json'), 'utf8')) as { version?: string }).version ?? ''}`.trimEnd();
  } catch {}
  const folder = tidy(dirname(state.folders[0]!), ctx.home);
  const decision = await ctx.permit.ask({
    title: 'Download Chromium for Itten',
    command,
    cwd: oneLine(folder),
    tier: 2,
    reason: `Itten measures pages in Chromium, which is not on this Mac yet. The Playwright${version} bundled with Trimates downloads it from Playwright's servers (cdn.playwright.dev) into ${folder}, where Playwright keeps its browsers: ${CHROMIUM_SIZE} on disk. Nothing in your project changes, and later runs use it without asking.`,
  });
  if (decision === 'no') {
    ctx.permit.declined();
    return { error: `The user said no, so Chromium was not downloaded and Itten was not run. ${yourself}`, summary: 'Chromium not downloaded' };
  }
  const done = await install(state.cli, ctx.env, ctx.signal);
  if ('error' in done) return { error: `Chromium could not be installed: ${done.error}. Itten was not run. To try again: ${command}`, summary: 'Chromium not installed' };
  const after = await check(ittenScript, ctx.env);
  if (after.status === 'missing') return { error: `Playwright finished, but Chromium is still not complete in ${folder}. Itten was not run. To try again: ${command}`, summary: 'Chromium not installed' };
  return true;
}
