// Docker Compose files, read with the YAML subset reader (lib/yaml.js): for
// each service, its environment, the env_file entries it names and its
// build, as the Compose file reference defines them [S100].
//
// Paths in a compose file are relative to the file's own directory. Docker
// says a relative context is resolved from the project directory, which is
// that directory unless several compose files from different places are
// combined, or --project-directory says otherwise. A build
// context that is a URL (a Git repository) is not on this machine and is
// left out with a note; so is any path that leads outside the scan root.

import { readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk, within } from './env.js';
import { OUTPUT_DIRS } from './refs.js';
import { decode } from './isolate.js';
import { parse, get } from './yaml.js';

export const COMPOSE = /^(?:docker-)?compose(?:[.-][\w-]+)*\.ya?ml$/;
const MAX = 1024 * 1024;
const REMOTE = /^(?:[a-z][a-z0-9+.-]*:\/\/|git@)|\.git(?:#.*)?$/i;

export const composeFiles = (root) => walk(root, (n) => COMPOSE.test(n)).filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)));

// Names from the file reach notes and messages only in the shape Compose
// and the shell allow them, so no other text from the file is ever quoted.
const SERVICE = /^[A-Za-z0-9._-]{1,128}$/;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/;
const named = (key) => (SERVICE.test(key) ? key : 'a service');

const str = (node) => (node?.kind === 'scalar' && !node.empty ? node.value : null);

// NAME: value entries and NAME=value items, as { name, value, line, node },
// where node is the YAML node they come from: the same node under two
// services (through an anchor) is the same variable written once. A name
// outside the shell's shape is left out with a note, never quoted.
function variables(node, file, notes) {
  let out = [];
  if (node?.kind === 'map') out = node.entries.map((e) => ({ name: e.key, value: e.value.kind === 'scalar' ? e.value.value : null, line: e.line, node: e }));
  if (node?.kind === 'seq') {
    out = node.items.filter((i) => i.kind === 'scalar' && !i.empty).map((i) => {
      const eq = i.value.indexOf('=');
      return { name: eq < 0 ? i.value : i.value.slice(0, eq), value: eq < 0 ? null : i.value.slice(eq + 1), line: i.line, node: i };
    });
  }
  for (const v of out) if (!VARIABLE.test(v.name)) notes.push(`${file}:${v.line}: a variable whose name is not a shell name, not judged by its name`);
  return out.filter((v) => VARIABLE.test(v.name));
}

// The line on which a service opens a port to other machines: a port mapped on
// every address. 0 for none, or for one on this machine alone.
function published(service) {
  if (str(get(service, 'network_mode')?.value) === 'host') return get(service, 'network_mode').line ?? service.line;
  const ports = get(service, 'ports')?.value;
  if (ports?.kind !== 'seq') return 0;
  const LOOPBACK = /^(?:127\.|localhost$|\[?::1\]?)/;
  const open = ports.items.find((p) => (p.kind === 'map' ? !LOOPBACK.test(str(get(p, 'host_ip')?.value) ?? '') : !LOOPBACK.test(str(p) ?? '')));
  return open ? open.line ?? service.line : 0;
}

// A path the compose file names, as a root-relative path, or null when it
// leads outside the root.
function resolve(dir, p) {
  if (p.startsWith('/')) return null;
  const out = posix.normalize(posix.join(dir || '.', p)).replace(/\/+$/, '');
  return out === '..' || out.startsWith('../') ? null : out === '.' ? '' : out;
}

// One compose file: { services, secrets, notes } or { error }, the gap to
// report for a file the reader does not take (the same text from every
// check that reads it, so the report names it once).
export function readCompose(root, file) {
  if (statSync(join(root, file)).size > MAX) return { services: [], secrets: false, notes: [`${file}: over 1 MB, not read`] };
  const { value, error } = parse(decode(readFileSync(join(root, file))), { tags: ['reset', 'override'] });
  if (error) return { error: `${file}:${error.line}: not read: ${error.message}, which Kerckhoffs's YAML reader does not take` };
  const dir = posix.dirname(file) === '.' ? '' : posix.dirname(file);
  const notes = [];
  const services = [];
  for (const s of get(value, 'services')?.value.entries ?? []) {
    const name = named(s.key);
    // What !reset clears is still written in the file, so it is still read
    // for secrets; for env_file and build it means nothing is used.
    const env = get(s.value, 'environment')?.value;
    const svc = { name, line: s.line, environment: variables(env?.reset || env, file, notes), envFiles: [], build: null, image: str(get(s.value, 'image')?.value), published: published(s.value) };
    const envFile = get(s.value, 'env_file');
    const entries = envFile?.value.kind === 'seq' ? envFile.value.items : envFile ? [envFile.value] : [];
    for (const e of entries) {
      const p = str(e) ?? str(get(e, 'path')?.value);
      if (!p) continue;
      const at = resolve(dir, p);
      if (at === null) notes.push(`${file}:${e.line}: an env_file outside the scan root, not read`);
      else svc.envFiles.push({ path: at, line: e.line });
    }
    const build = get(s.value, 'build');
    // build: !reset (or an empty build:) builds nothing.
    if (build && !build.value.empty) {
      const context = str(build.value) ?? str(get(build.value, 'context')?.value) ?? '.';
      const dockerfile = str(get(build.value, 'dockerfile')?.value) ?? 'Dockerfile';
      const ctx = REMOTE.test(context) ? undefined : resolve(dir, context);
      if (ctx === undefined) notes.push(`${file}:${build.line}: the build context of ${name} is remote, not read`);
      else if (ctx === null) notes.push(`${file}:${build.line}: the build context of ${name} is outside the scan root, not read`);
      // A context that is a link could lead the walk of it outside the root.
      else if (ctx !== '' && !within(root, join(root, ctx), 'dir')) notes.push(`${file}:${build.line}: the build context of ${name} is not a directory under the scan root, not read`);
      else if (get(build.value, 'dockerfile_inline')) notes.push(`${file}:${build.line}: ${name} has an inline Dockerfile, not read`);
      else {
        const df = resolve(ctx, dockerfile);
        if (df === null) notes.push(`${file}:${build.line}: the Dockerfile of ${name} is outside the scan root, not read`);
        else if (!within(root, join(root, df))) notes.push(`${file}:${build.line}: ${name} names a Dockerfile that is not here`);
        else svc.build = { context: ctx, dockerfile: df, line: build.line, target: str(get(build.value, 'target')?.value), args: variables(get(build.value, 'args')?.value, file, notes) };
      }
    }
    services.push(svc);
  }
  return { services, secrets: Boolean(get(value, 'secrets')), notes };
}
