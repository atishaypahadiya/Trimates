import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { gitEnv } from '../tools/shell.js';

// The files of one commit, read from git's objects and never from the folder: what a run asks the person to agree to
// is read here, and the VM is given that commit, so an edit not yet committed can put no other command on the screen.
// A link is no file here, nor is anything in a submodule, which the checkout does not hold either.
export type CommitFiles = {
  top: string;
  files: string[];
  read: (rel: string) => string | undefined;
  // Reads many at once, for a caller that will read each: one git, where read() alone starts one a file.
  load: (rels: string[]) => void;
  // A file the commit holds that git could not give, as in a partial clone: not the same as one that is not there.
  missed: () => boolean;
  // Whether it keeps code in another repository, of which it names only the commit.
  missing?: boolean;
};

const MAX_BYTES = 4 * 1024 * 1024;
const BATCH_BYTES = 32 * 1024 * 1024;

export function commitFiles(root: string, commit: string): CommitFiles | undefined {
  let top: string;
  try {
    top = realpathSync(root);
  } catch {
    return undefined;
  }
  // Replace refs would have git read another commit's tree in place of this one's.
  const git = (args: string[], input?: string) => {
    const r = spawnSync('git', ['--no-pager', '--no-optional-locks', ...args], { cwd: top, env: gitEnv({ GIT_NO_REPLACE_OBJECTS: '1' }), stdio: ['pipe', 'pipe', 'ignore'], input: input ?? '', timeout: 20_000, maxBuffer: 256 * 1024 * 1024 });
    return r.status === 0 ? r.stdout : undefined;
  };
  const listed = git(['ls-tree', '-r', '-l', '-z', '--full-tree', commit]);
  if (listed === undefined) return undefined;
  const blobs = new Map<string, { id: string; size: number }>();
  for (const entry of listed.toString('utf8').split('\0')) {
    const m = /^100(?:644|755) blob ([0-9a-f]{40,64}) +(\d+)\t([\s\S]+)$/.exec(entry);
    if (m) blobs.set(m[3]!, { id: m[1]!, size: Number(m[2]) });
  }
  const texts = new Map<string, string | undefined>();
  let missed = false;
  const take = (rels: string[]) => {
    const out = git(['cat-file', '--batch'], `${rels.map((r) => blobs.get(r)!.id).join('\n')}\n`);
    let at = 0;
    for (const rel of rels) {
      texts.set(rel, undefined);
      const end = out ? out.indexOf(10, at) : -1;
      const size = end < 0 ? undefined : / blob (\d+)$/.exec(out!.toString('latin1', at, end))?.[1];
      if (size === undefined) {
        missed = true;
        if (end >= 0) at = end + 1;
        continue;
      }
      texts.set(rel, out!.toString('utf8', end + 1, end + 1 + Number(size)));
      at = end + 1 + Number(size) + 1;
    }
  };
  const load = (rels: string[]) => {
    let batch: string[] = [];
    let bytes = 0;
    for (const rel of new Set(rels)) {
      const blob = blobs.get(rel);
      if (!blob || texts.has(rel) || blob.size > MAX_BYTES) continue;
      if (bytes + blob.size > BATCH_BYTES && batch.length) {
        take(batch);
        batch = [];
        bytes = 0;
      }
      batch.push(rel);
      bytes += blob.size;
    }
    if (batch.length) take(batch);
  };
  return {
    top,
    files: [...blobs.keys()],
    read: (rel) => {
      load([rel]);
      return texts.get(rel);
    },
    load,
    missed: () => missed,
    missing: /(?:^|\0)160000 /.test(listed.toString('latin1')),
  };
}

// The files of a folder as they stand, for code nobody has committed: those listed, over a commit's when there is one. A
// file listed and not there is one the person took away.
export function standingFiles(root: string, listed: string[], over?: CommitFiles): CommitFiles {
  const stat = (rel: string) => lstatSync(join(root, rel), { throwIfNoEntry: false });
  const changed = new Map(listed.map((rel) => [rel, stat(rel)?.isFile() === true]));
  return {
    top: root,
    files: [...(over?.files.filter((f) => !changed.has(f)) ?? []), ...[...changed].flatMap(([rel, there]) => (there ? [rel] : []))],
    read: (rel) => {
      if (!changed.has(rel)) return over?.read(rel);
      const s = stat(rel);
      return s?.isFile() && s.size <= MAX_BYTES ? readFileSync(join(root, rel), 'utf8') : undefined;
    },
    load: (rels) => over?.load(rels.filter((r) => !changed.has(r))),
    missed: () => over?.missed() ?? false,
  };
}
