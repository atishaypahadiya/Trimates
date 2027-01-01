import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hidingShapes } from '../inspectors/env-examples.js';
import { ITTEN_PAGES } from '../inspectors/itten.js';
import { reportText } from '../inspectors/runner.js';
import type { InspectorAdapter, InspectorResult } from '../inspectors/types.js';
import { codePages } from '../run/code-pages.js';
import { bothLooks, editsThatFit } from '../run/design.js';
import { type ProjectFiles, serverDir } from '../run/dev-server.js';
import { placed } from '../run/ready.js';
import type { ToolContext } from './types.js';

const MAX_BYTES = 4 * 1024 * 1024;

// A file of folder as it is now, reached through no link; undefined when it cannot be read as one.
function fileIn(folder: string, file: string): string | undefined {
  try {
    const at = placed(folder, file);
    return 'at' in at && at.there && lstatSync(at.at).size <= MAX_BYTES ? readFileSync(at.at, 'utf8') : undefined;
  } catch {
    return undefined;
  }
}

export type OnPages = { adapter: InspectorAdapter; path: string; url: string; send?: { name: string; value: string }; folder: string; also?: readonly string[]; files?: readonly string[] };
export type PagesToRead = {
  close: { adapter: InspectorAdapter; path: string };
  script: string;
  page: { url: string; port: number };
  // The person's own folder, which their app runs from, and the run's checkout of its last commit, where there is one.
  target: string;
  checkout?: string;
  // What git has committed of the folder; left out, no code is read and no edit is told.
  committed?: ProjectFiles;
  // The folders, within target, of the apps whose built pages the app in a folder serves.
  held?: (dir: string) => string[];
};

// The whole running app, then the closer look at its first page: one browser at a time, on the person's own computer.
export async function lookAtApp(p: PagesToRead, look: (on: OnPages) => Promise<InspectorResult>, ctx: ToolContext): Promise<InspectorResult> {
  const { committed, page, target } = p;
  const here = (file: string) => fileIn(target, file);
  // Without a checkout the files are read as they are now, so one that is gone is none that could not be read.
  const files = committed && (p.checkout ? [...committed.files] : committed.files.filter((f) => lstatSync(join(target, f), { throwIfNoEntry: false })));
  const dir = committed && (await serverDir(target, page.port, ctx.signal, ctx.inspectors!.lsof));
  const also = committed ? codePages(committed, dir, dir === undefined ? [] : p.held?.(dir)) : [];
  const app = await look({ adapter: ITTEN_PAGES, path: p.script, url: page.url, folder: p.checkout ?? target, also, ...(files ? { files } : {}) });
  if (app.ended === 'stopped' || ctx.signal.aborted) return app;
  const safe = (text: string) => {
    const shown = text.replace(/[\t\n\r]/g, ' ');
    return hidingShapes(reportText(shown, ctx.env)) === shown;
  };
  const fitting = app.status === 'error' ? app : editsThatFit(app, p.checkout ? committed!.read : here, here, safe);
  const close = await look({ ...p.close, url: page.url, folder: target });
  const both = bothLooks(fitting, close);
  return files || !both.pages ? both : { ...both, pages: { ...both.pages, noCode: true } };
}
