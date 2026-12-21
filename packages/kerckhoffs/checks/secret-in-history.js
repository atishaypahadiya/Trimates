// secret-in-history (SEC-04): a key that was committed and is no longer in
// the files. Deleting it from the files leaves it in every clone, fork and
// cached copy of the repository; GitHub's own guidance is to "first revoke
// or rotate the secret" [S81].
//
// Reads the history in .git through lib/gitobjects.js (no git process; a
// .git file and objects/info/alternates are followed): every commit the
// branches, tags and remote branches reach, and every file in their trees
// that secret-in-repo would read by name, lockfiles included, once per
// distinct content. A key is reported at the oldest commit that has it, by
// path. Not reported: a key that is still in the files (secret-in-repo's),
// a public key, a test key under a test, fixture, example or docs path, and
// files the scan excludes.
//
// Pushed or not: a key that only commits no remote branch reaches hold has
// not left this clone, so the step is to rewrite the local commits before
// pushing. A key a remote branch reaches, or in a clone with no remote
// branches (where nobody can tell), is to be rotated.
//
// Two passes. The first walks every tree, which is cheap, and lists each
// version with the commit that introduced it; the second reads the versions
// newest first, so past a budget it is the oldest that go unread, and the
// reason names the commit where reading stopped. history.since in
// kerckhoffs.config.json (a commit or a date) leaves out the versions
// introduced before it, in a note: the owner chose it, so it is not a gap.
// A date is read from committer times, which anyone can write; a commit id
// is the form that cannot be gamed.
//
// Bounded: 20000 commits, 64 MB an object (a file version, a commit, a tree
// or a delta's base), 1 GB of lockfile versions and 256 MB of every other
// file's. Lockfiles get their own budget because they are most of a busy
// project's history (a monorepo measured 635 MB of package-lock.json
// against 183 MB of everything else), yet can hold a private registry's
// token in a resolved URL, so they are read, not skipped. A version is
// inflated no further than the size its header declares, and one over 1 MB
// is searched in overlapping windows (findKeysWindowed). A version over
// 64 MB is skipped without being inflated and named. An object the history
// names but .git does not hold is counted: in a partial clone, with how to
// fetch it; otherwise as damage. Past any bound the run is partial, naming
// it.
//
// secret-in-repo does not read a current file over 1 MB, so a key still in
// one is reported here, saying where it still is. A shallow clone's history
// ends where the clone does, and an info finding says so, with how to fetch
// the rest: the history that is there was read, so the run is not partial.

import { readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { walk, isEnvFile } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { findKeys, findKeysWindowed, keyPhrase, rotation, issuerOf } from '../lib/keys.js';
import { resolver } from '../lib/issuers.js';
import { open, parseCommit, parseTree, tagTarget, MAX_OBJECT } from '../lib/gitobjects.js';
import { excluded, readScope } from '../lib/scope.js';
import { decode } from '../lib/isolate.js';
import { TEXT, NAMED, TESTY } from './secret-in-repo.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const CHECK = 'secret-in-history';
const MAX_COMMITS = 20000;
const MAX_FILE = 1024 * 1024;
// Mutable so the unit test can exercise them without writing a gigabyte.
export const BUDGETS = { lockfiles: 1024 * 1024 * 1024, other: 256 * 1024 * 1024 };
export const LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock']);
const isLockfile = (path) => LOCKFILES.has(basename(path));
const size = (n) => (n >= 1024 ** 3 ? `${+(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 * 1024 ? `${+(n / 1024 / 1024).toFixed(1)} MB` : `${+(n / 1024).toFixed(1)} KB`);

const wanted = (path) => {
  const name = basename(path);
  return (TEXT.test(name) || NAMED.test(name) || isEnvFile(name) || LOCKFILES.has(name)) && !path.split('/').some((p) => OUTPUT_DIRS.has(p));
};

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const repo = open(root);
  if (repo.reason) {
    if (repo.gap) gaps.push(`${CHECK}: history not read: ${repo.reason}`);
    return { findings, run: { commits: 0, files: 0, notes: repo.gap ? [] : [`history not read: ${repo.reason}`] }, incomplete: gaps };
  }
  notes.push(...repo.notes);
  for (const m of repo.missing) gaps.push(`${CHECK}: ${m}, so the objects stored there were not read`);
  const resolve = resolver(root);
  const { since } = readScope(root);
  try {
    // Commits, from every ref.
    const commits = new Map();
    const queue = [];
    let missingParent = false;
    let tooMany = false;
    let missingObjects = 0;
    let oversized = 0;
    for (let id of repo.refs()) {
      let o = repo.read(id);
      while (o?.type === 'tag' && o.data) { id = tagTarget(o.data); o = id ? repo.read(id) : null; }
      if (o && !o.data) { oversized++; continue; }
      if (o?.type === 'commit' && !commits.has(id)) { commits.set(id, parseCommit(o.data)); queue.push(id); }
    }
    while (queue.length) {
      if (commits.size > MAX_COMMITS) { gaps.push(`${CHECK}: the history has more than ${MAX_COMMITS} commits; the oldest were not read`); tooMany = true; break; }
      for (const p of commits.get(queue.pop()).parents) {
        if (commits.has(p)) continue;
        const o = repo.read(p);
        if (!o) { if (repo.partial) missingObjects++; else if (!repo.shallow?.length) missingParent = true; continue; }
        if (!o.data) { oversized++; continue; }
        commits.set(p, parseCommit(o.data));
        queue.push(p);
      }
    }
    if (missingParent) gaps.push(`${CHECK}: a parent commit is not in .git and the clone is not marked shallow, so history before it was not read`);
    if (repo.shallow?.length) {
      const locations = [{ file: '.git/shallow' }];
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'info',
        fingerprint: fingerprint(CHECK, '.git/shallow'),
        message: `History was not read past ${repo.shallow.length === 1 ? 'the commit' : `the ${repo.shallow.length} commits`} in .git/shallow: this is a shallow clone, so its earlier commits were never fetched, and a key committed in them was not looked for. In CI, fetch the whole history (actions/checkout with fetch-depth: 0); in a local clone, run git fetch --unshallow.`,
        floor: 'security',
        detection: ['static'],
        rules: ['SEC-04'],
        where: { locations },
        extension: checked({
          strength: 'MUST',
          cwe: ['CWE-798', 'CWE-540'],
          asvs: ['v5.0.0-13.3.1'],
          top10: ['A07:2025', 'A01:2025'],
          fix: { kind: 'guided', locations, note: 'Fetch the whole history before the scan: with: fetch-depth: 0 on actions/checkout, or git fetch --unshallow.' },
        }, '.git/shallow'),
      }));
    }
    const order = [...commits].sort((a, b) => a[1].time - b[1].time || (a[0] < b[0] ? -1 : 1));

    // history.since: the commits before it are not read. For a commit, its
    // ancestors; for a date, the commits made before it.
    const before = new Set();
    if (since?.commit) {
      const start = commits.get(since.commit) ?? (() => { const o = repo.read(since.commit); return o?.data ? parseCommit(o.data) : null; })();
      const stack = [...(start?.parents ?? [])];
      while (stack.length) {
        const id = stack.pop();
        if (before.has(id) || !commits.has(id)) continue;
        before.add(id);
        stack.push(...commits.get(id).parents);
      }
    } else if (since?.time !== undefined) {
      // Committer times are whatever the committer wrote, so a commit counts
      // as before the date only when it and every ancestor are: a commit
      // backdated on top of newer history is still read.
      const done = new Map();
      for (const id of commits.keys()) {
        const stack = [id];
        while (stack.length) {
          const top = stack.at(-1);
          if (done.has(top)) { stack.pop(); continue; }
          const pending = commits.get(top).parents.filter((p) => commits.has(p) && !done.has(p));
          if (pending.length) { stack.push(...pending); continue; }
          stack.pop();
          done.set(top, commits.get(top).time < since.time && commits.get(top).parents.every((p) => !commits.has(p) || done.get(p)));
        }
      }
      for (const [id, isBefore] of done) if (isBefore) before.add(id);
    }
    if (since) notes.push(`history.since in kerckhoffs.config.json is ${since.label}: ${before.size} earlier commit${before.size === 1 ? '' : 's'} not read`);

    // What was pushed: the commits refs/remotes reaches, and the versions in
    // them. No remote branch, or one this clone cannot read: unknown, and a
    // key is treated as pushed.
    const remotes = repo.remoteRefs();
    let pushedVersions = null;
    if (remotes.length && remotes.every((id) => commits.has(id))) {
      const reached = new Set();
      const stack = [...remotes];
      while (stack.length) {
        const id = stack.pop();
        if (reached.has(id) || !commits.has(id)) continue;
        reached.add(id);
        stack.push(...commits.get(id).parents);
      }
      if (reached.size === commits.size) pushedVersions = 'all';
      else {
        pushedVersions = new Set();
        const trees = new Set();
        for (const id of reached) {
          if (pushedVersions === null) break;
          const stack2 = [commits.get(id).tree];
          while (stack2.length) {
            const tree = stack2.pop();
            if (!tree || trees.has(tree)) continue;
            trees.add(tree);
            const o = repo.read(tree);
            // A tree a remote branch reaches that cannot be read may hold
            // anything: nothing can then be said to be unpushed.
            if (!o?.data) { pushedVersions = null; break; }
            for (const e of parseTree(o.data)) if (e.mode === '40000') stack2.push(e.id); else pushedVersions.add(e.id);
          }
        }
      }
    }
    const pushed = (id) => (pushedVersions === null ? null : pushedVersions === 'all' || pushedVersions.has(id));

    // Every value still in the files: secret-in-repo reports those, except
    // in a file over 1 MB, which it does not read (unread: value -> file).
    const current = new Set();
    const unread = new Map();
    for (const file of walk(root, (n) => TEXT.test(n) || NAMED.test(n) || isEnvFile(n))) {
      try {
        const bytes = statSync(join(root, file)).size;
        if (bytes <= MAX_FILE) for (const k of findKeys(decode(readFileSync(join(root, file))))) current.add(k.value);
        else if (bytes <= MAX_OBJECT) for (const k of findKeysWindowed(decode(readFileSync(join(root, file))))) if (!unread.has(k.value)) unread.set(k.value, file);
      } catch { /* unreadable now: its history is still read */ }
    }

    // Pass 1: every version, with the commit that introduced it, oldest
    // first. Trees only, so it is cheap, and it is what lets pass 2 read
    // newest first and still name the oldest commit that has a key.
    const versions = [];
    const seenTrees = new Set();
    const seenBlobs = new Set();
    for (const [commit, c] of order) {
      const stack = [[c.tree, '']];
      while (stack.length) {
        const [tree, prefix] = stack.pop();
        if (!tree || seenTrees.has(tree)) continue;
        seenTrees.add(tree);
        const o = repo.read(tree);
        if (!o) { missingObjects++; continue; }
        if (!o.data) { oversized++; continue; }
        for (const e of parseTree(o.data)) {
          const path = `${prefix}${e.name}`;
          if (e.mode === '40000') { if (!excluded(join(root, path))) stack.push([e.id, `${path}/`]); continue; }
          if (!/^100(?:644|755)$/.test(e.mode) || seenBlobs.has(e.id) || !wanted(path) || excluded(join(root, path))) continue;
          seenBlobs.add(e.id);
          if (!before.has(commit)) versions.push({ id: e.id, path, commit, time: c.time });
        }
      }
    }

    // Pass 2: newest first, so past a budget it is the oldest versions that
    // go unread. A key keeps the oldest version that holds it.
    const used = { lockfiles: 0, other: 0 };
    const cut = { lockfiles: null, other: null };
    const notRead = { lockfiles: 0, other: 0 };
    const hits = new Map();
    let files = 0;
    const large = [];
    for (let i = versions.length - 1; i >= 0; i--) {
      const v = versions[i];
      const budget = isLockfile(v.path) ? 'lockfiles' : 'other';
      if (cut[budget]) { notRead[budget]++; continue; }
      const blob = repo.read(v.id, MAX_OBJECT);
      if (!blob) { missingObjects++; continue; }
      // Over 64 MB by its own size: named. Built on a base too large to
      // read, so its size is not known: a gap, as it may be small.
      if (!blob.data) { if (blob.size === null) oversized++; else large.push(`${v.path} (${v.commit.slice(0, 12)}, ${(blob.size / 1024 / 1024).toFixed(1)} MB)`); continue; }
      used[budget] += blob.data.length;
      if (used[budget] > BUDGETS[budget]) { cut[budget] = v; notRead[budget]++; continue; }
      files++;
      const text = decode(blob.data);
      for (const found of findKeysWindowed(text)) {
        const k = { ...found, key: resolve(found.key, { file: v.path, text }) };
        if (k.key.public || current.has(k.value)) continue;
        if (k.key.test && TESTY.test(v.path)) continue;
        const h = hits.get(k.value);
        const was = h ? h.pushed : false;
        const now = pushed(v.id);
        const any = was === true || now === true ? true : was === null || now === null ? null : false;
        if (!h || i < h.index) hits.set(k.value, { k, v, index: i, pushed: any });
        else h.pushed = any;
      }
    }

    // "Not pushed" leads to the weaker step (rewrite, not rotate), so it is
    // said only when every version was read: a version left unread may be
    // the pushed copy of the same key.
    const whole = !tooMany && !missingParent && !missingObjects && !oversized && !large.length && !before.size && !cut.lockfiles && !cut.other && !repo.missing.length;
    const counts = {};
    for (const { k, v, pushed: out } of [...hits.values()].sort((a, b) => a.index - b.index || a.k.index - b.k.index)) {
      const tag = `${k.key.issuer}-${k.key.kind}`;
      counts[`${v.path}|${tag}`] = (counts[`${v.path}|${tag}`] ?? 0) + 1;
      const date = new Date(v.time * 1000).toISOString().slice(0, 10);
      const at = v.commit.slice(0, 12);
      const locations = [{ file: v.path }];
      const where = unread.has(k.value) ? `still in ${unread.get(k.value)}, a file over 1 MB that secret-in-repo does not read` : 'no longer in the files';
      const held = `${v.path} held ${keyPhrase(k.key)}${k.key.test ? ' (a test key)' : ''} in commit ${at} (${date}), and the key is ${where}.`;
      const step = rotation(k.key).replace(/^./, (ch) => ch.toLowerCase());
      const local = out === false && whole;
      findings.push(finding({
        specialist: 'kerckhoffs',
        check: CHECK,
        severity: 'error',
        fingerprint: fingerprint(CHECK, v.path, tag, String(counts[`${v.path}|${tag}`])),
        message: local
          ? `${held} No remote branch in this clone has a commit that holds it, so it has not been pushed, as far as this clone knows. Take it out of the local commits before pushing: git commit --amend for the last commit, git rebase -i for an older one, then read the key from the environment. If the key left this machine any other way, ${step} too.`
          : `${held} It is still in the repository's history, so anyone with a clone, a fork, or the commit's id on the host can read it. ${rotation(k.key)}. Removing it from history does not undo the copies already made.`,
        floor: 'security',
        detection: ['static'],
        rules: ['SEC-04'],
        where: { locations },
        extension: checked({
          strength: 'MUST',
          cwe: ['CWE-798', 'CWE-540'],
          asvs: ['v5.0.0-13.3.1'],
          top10: ['A07:2025', 'A01:2025'],
          basis: 'value',
          commit: v.commit,
          secret: { issuer: issuerOf(k.key), kind: k.key.kind, ...(k.key.test !== undefined ? { test: k.key.test } : {}), ...(k.key.prefix ? { prefix: k.key.prefix } : {}), ...(k.key.role ? { role: k.key.role } : {}), length: k.length },
          fix: {
            kind: 'guided',
            locations,
            note: local
              ? `Before pushing, rewrite the local commits from ${at} on so none holds the key (git rebase -i ${at}^, edit that commit), and check with git log -p that it is gone. No remote branch has these commits, so rotating is needed only if the key was shared some other way.`
              : `Do this first: ${step}. The key was in commit ${at}, so every clone and fork has it. Then, if you want it out of history too, rewrite history (git filter-repo) and ask the host to drop cached views; that does not reach copies already made, which is why the key is replaced first.`,
          },
        }, v.path),
      }, { forbidden: [k.value] }));
    }

    const cutAt = (v) => `${v.commit.slice(0, 12)} (${new Date(v.time * 1000).toISOString().slice(0, 10)})`;
    if (cut.lockfiles) gaps.push(`${CHECK}: the lockfile budget (${size(BUDGETS.lockfiles)} of ${[...LOCKFILES].join(', ')} versions) was passed; history is read newest first, so ${notRead.lockfiles} lockfile version${notRead.lockfiles === 1 ? '' : 's'} from commit ${cutAt(cut.lockfiles)} and older were not read`);
    if (cut.other) gaps.push(`${CHECK}: the budget for files other than lockfiles (${size(BUDGETS.other)}) was passed; history is read newest first, so ${notRead.other} file version${notRead.other === 1 ? '' : 's'} from commit ${cutAt(cut.other)} and older were not read`);
    if (missingObjects) {
      gaps.push(repo.partial
        ? `${CHECK}: this is a partial clone (${repo.partial}), so ${missingObjects} object${missingObjects === 1 ? '' : 's'} it never fetched ${missingObjects === 1 ? 'was' : 'were'} not read; fetch them (remove the remote's partialclonefilter setting, then git fetch --refetch) or clone in full`
        : `${CHECK}: ${missingObjects} object${missingObjects === 1 ? '' : 's'} named by a commit or tree ${missingObjects === 1 ? 'is' : 'are'} not in .git, so what ${missingObjects === 1 ? 'it holds was' : 'they hold was'} not read; git fsck says which`);
    }
    if (oversized) gaps.push(`${CHECK}: ${oversized} object${oversized === 1 ? '' : 's'} not read: a commit or tree over 64 MB, or a file stored as a change to an object over 64 MB; what is below them is not read either`);
    if (large.length) gaps.push(`${CHECK}: ${large.length} file version${large.length === 1 ? '' : 's'} over 64 MB in history not read: ${large.slice(0, 10).join(', ')}${large.length > 10 ? `, and ${large.length - 10} more` : ''}`);
    return { findings, run: { commits: commits.size, files, notes }, incomplete: gaps };
  } finally {
    repo.close();
  }
}
