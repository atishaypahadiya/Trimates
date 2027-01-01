// Secrets put into a container image (SEC-10). Docker: "Build arguments
// and environment variables are inappropriate for passing secrets ...
// because they persist in the final image" [S79]; a file copied in is in a
// layer of the image, for anyone who pulls it to read.
//
// dockerfile-copies-env (error): a COPY or ADD that puts an environment
// file (.env, .env.production; not .env.example, .sample, .template, .dist
// or .defaults) into the image: by naming it, or by copying a directory
// that holds one (COPY . .) while the .dockerignore does not exclude it.
// The .dockerignore read is <Dockerfile>.dockerignore beside the Dockerfile
// if there is one, else .dockerignore at the build context's root [S80],
// with Docker's rules: patterns from the context root, * and ? within one
// path segment, ** across them, ! to re-include, the last match winning, a
// directory's match covering what is in it. An environment file with no
// value set in it is not counted.
//
// secret-build-arg (warning): an ARG whose name says it holds a secret
// (SECRET, PASSWORD, TOKEN, API_KEY, ACCESS_KEY, PRIVATE_KEY, CREDENTIALS,
// DATABASE_URL), the concern of Docker's own SecretsUsedInArgOrEnv check
// [S84], with a word list of Kerckhoffs's own; not
// a name under a prefix that makes it public (NEXT_PUBLIC_, VITE_ ...), one
// that says publishable, anon or public, a switch (ENABLE_, ALLOW_ ...),
// or one that names something about a secret (_ID, _FILE, _PATH, _URL,
// _NAME). Its value is kept in the image's history. A warning: only the
// name says it is secret.
//
// In a compose file [S100], a service's build: names the context and the
// Dockerfile, which is judged against that context; its build args with
// secret names are reported where the compose file passes them.
//
// A Dockerfile with more than one FROM ships its last stage, and whatever
// stage a compose file names as target (lib/stages.js). An environment file
// that a copied directory puts in another stage is reported when a later COPY
// --from, or Next.js's standalone output, takes it into the shipped one. An
// ARG of a stage that is not shipped is reported when a workflow or a script
// here passes it: the build cache and the provenance record keep it. What
// only a stage that is built by name would hold is left to a person.
//
// Read: files named Dockerfile, Dockerfile.<name>, <name>.Dockerfile and
// Containerfile, and any Dockerfile a compose file names. The build context
// of a Dockerfile no compose file names is taken to be its directory, and
// the run notes that; a build command that names another context is not
// read. COPY --from (a copy from another stage or image) is not a copy from
// the context.

import { readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { composeFiles, readCompose } from '../lib/compose.js';
import { walk, within, isEnvFile, parse } from '../lib/env.js';
import { OUTPUT_DIRS } from '../lib/refs.js';
import { globMatcher } from '../lib/git.js';
import { perFile, decode } from '../lib/isolate.js';
import { stagesOf } from '../lib/stages.js';
import { byHand } from '../lib/by-hand.js';
import { keepReason } from '../lib/reasons.js';
import { aside, proved } from '../lib/quiet.js';
import { finding, fingerprint } from '../core/finding.js';
import { checked } from '../lib/extension.js';

export const COPIES_ENV = 'dockerfile-copies-env';
export const BUILD_ARG = 'secret-build-arg';
export const CHECKS = [COPIES_ENV, BUILD_ARG];

const DOCKERFILE = /^(?:Dockerfile(?:\.[\w.-]+)?|[\w.-]+\.Dockerfile|Containerfile)$/;
const EXAMPLE = /\.(?:example|sample|template|dist|defaults?)$/i;
const PUBLIC_PREFIX = /^(?:VITE_|NEXT_PUBLIC_|REACT_APP_|EXPO_PUBLIC_|PUBLIC_|VUE_APP_|NUXT_PUBLIC_|GATSBY_)/;
const PLACEHOLDER = /^(?:|change[-_ ]?me|your[-_ ].*|<.*>|\$\{.*\}|x{3,}|\*{3,})$/i;
const VARIABLE = /\$/;
const VARIABLES = /\$(?:(\w+)|\{(\w+)[^}]*\})/g;
const MAX = 1024 * 1024;
const ARG_SECRET = [['SECRET'], ['SECRETS'], ['PASSWORD'], ['PASSWD'], ['PRIVATE', 'KEY'], ['TOKEN'], ['API', 'KEY'], ['APIKEY'], ['ACCESS', 'KEY'], ['CREDENTIAL'], ['CREDENTIALS'], ['DATABASE', 'URL']];
const ARG_SAFE = ['PUBLISHABLE', 'ANON', 'PUBLIC'];
const ARG_FLAG = ['ENABLE', 'DISABLE', 'ALLOW', 'REQUIRE', 'FEATURE', 'FLAG', 'USE', 'SKIP'];
const ARG_ABOUT = ['ID', 'FILE', 'PATH', 'URL', 'URI', 'NAME', 'TYPE', 'HEADER', 'ENDPOINT'];

// The secret words in a build argument's name, or null.
function secretArg(name) {
  const words = name.toUpperCase().split(/_+/).filter(Boolean);
  const hit = ARG_SECRET.find((seq) => words.some((_, i) => seq.every((w, j) => words[i + j] === w)));
  if (!hit || ARG_SAFE.some((w) => words.includes(w)) || ARG_FLAG.includes(words[0])) return null;
  if (hit.join('_') !== 'DATABASE_URL' && ARG_ABOUT.includes(words.at(-1))) return null;
  return hit.join('_');
}
const POSTHOG = "its name says that it is PostHog's project key, which only sends events and is meant to be public, and whether it holds the personal key, which is a secret, was not seen";
const isPostHog = (name) => /POSTHOG/i.test(name) && !/PERSONAL/i.test(name) && /API_KEY/i.test(name);
const BASE = { cwe: ['CWE-538'], asvs: ['v5.0.0-13.3.1'], top10: ['A02:2025'] };

// Instructions with their first line: continuation lines (a trailing \)
// joined, comments and blank lines dropped.
function instructions(text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(?:#|$)/.test(lines[i])) continue;
    const line = i + 1;
    let body = lines[i];
    while (/\\\s*$/.test(body) && i + 1 < lines.length) {
      body = body.replace(/\\\s*$/, ' ');
      i++;
      if (!/^\s*#/.test(lines[i])) body += lines[i];
    }
    const m = body.match(/^\s*([A-Za-z]+)\s+([\s\S]*)$/);
    if (m) out.push({ op: m[1].toUpperCase(), args: m[2].trim(), line });
  }
  return out;
}

// COPY and ADD arguments: { flags, sources }. The JSON form
// (COPY ["a", "b"]) and the shell form; the last argument is the
// destination.
function copyArgs(args) {
  let words;
  const flags = {};
  const rest = args.replace(/^(?:--[\w-]+(?:=\S*)?\s+)*/, (f) => { for (const m of f.matchAll(/--([\w-]+)(?:=(\S*))?/g)) (flags[m[1]] ??= []).push(m[2] ?? ''); return ''; });
  if (rest.startsWith('[')) { try { words = JSON.parse(rest); } catch { words = []; } } else words = rest.split(/\s+/).filter(Boolean);
  return { flags, sources: words.slice(0, -1).filter((w) => !/^[a-z]+:\/\//i.test(w)), dest: words.at(-1) ?? '.' };
}

const clean = (p) => posix.normalize(p.replace(/^\/+/, '')).replace(/\/+$/, '').replace(/^\.$/, '');

// The .dockerignore as a test on a context-relative path.
function ignoreRules(text) {
  const rules = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    const pattern = clean(negate ? line.slice(1).trim() : line);
    if (pattern) rules.push({ negate, test: globMatcher(pattern) });
  }
  return (path) => {
    let hit = false;
    const parts = path.split('/');
    for (const r of rules) {
      for (let k = 1; k <= parts.length; k++) if (r.test(parts.slice(0, k).join('/'))) { hit = !r.negate; break; }
    }
    return hit;
  };
}

// Whether a COPY source (context-relative, possibly a glob) takes path.
function covers(source, path) {
  const s = clean(source);
  if (!s) return true;
  if (path === s || path.startsWith(`${s}/`)) return true;
  if (!/[*?[]/.test(s)) return false;
  const test = globMatcher(s);
  const parts = path.split('/');
  for (let k = 1; k <= parts.length; k++) if (test(parts.slice(0, k).join('/'))) return true;
  return false;
}

// COPY .env.$APP_ENV .env: 'yes' when it is an environment file whatever the
// variable holds, 'unnamed' when it may be an example, null when nothing says so.
function envByVariable(source, dest, before) {
  const name = posix.basename(clean(source));
  const filled = name.replace(VARIABLES, (whole, a, b) => {
    const set = before.findLast((o) => /^(?:ARG|ENV)$/.test(o.op) && new RegExp(`(?:^|\\s)${a ?? b}=`).test(o.args));
    return set?.args.match(new RegExp(`(?:^|\\s)${a ?? b}=["']?([\\w.-]+)`))?.[1] ?? 'x';
  });
  if (/^\.env\b/.test(name) && isEnvFile(filled)) return EXAMPLE.test(filled) ? 'unnamed' : 'yes';
  return isEnvFile(posix.basename(clean(dest))) && !EXAMPLE.test(dest) && !EXAMPLE.test(name) ? 'unnamed' : null;
}

export function run(root) {
  const findings = [];
  const notes = [];
  const gaps = [];
  const seen = new Set();
  let passes = null;
  const push = (f) => { if (!seen.has(f.fingerprint)) { seen.add(f.fingerprint); findings.push(f); } };
  // The contexts compose files build each Dockerfile with.
  const builds = new Map();
  for (const compose of composeFiles(root)) perFile(gaps, compose, () => {
    const c = readCompose(root, compose);
    if (c.error) { gaps.push(c.error); return; }
    notes.push(...c.notes);
    const argsSeen = new Set();
    for (const svc of c.services) {
      if (!svc.build) continue;
      builds.set(svc.build.dockerfile, [...(builds.get(svc.build.dockerfile) ?? []), { context: svc.build.context, compose, line: svc.build.line, target: svc.build.target }]);
      for (const a of svc.build.args) {
        if (argsSeen.has(a.node) || !/^[A-Za-z_]\w*$/.test(a.name) || PUBLIC_PREFIX.test(a.name)) continue;
        argsSeen.add(a.node);
        const token = secretArg(a.name);
        if (!token) continue;
        const built = svc.build.dockerfile && perFile([], svc.build.dockerfile, () => instructions(decode(readFileSync(join(root, svc.build.dockerfile)))), null);
        const f = buildArg(compose, a.line, a.name, token, svc.name, null, built && atStart(built, a.name, svc.build.dockerfile));
        push(isPostHog(a.name) ? aside(f, POSTHOG) : f);
      }
    }
  });
  const files = [...new Set([...walk(root, (n) => DOCKERFILE.test(n)), ...builds.keys()])].filter((f) => !f.split('/').some((p) => OUTPUT_DIRS.has(p)));
  for (const file of files) perFile(gaps, file, () => {
    if (statSync(join(root, file)).size > MAX) { notes.push(`${file}: over 1 MB, not read`); return; }
    const text = decode(readFileSync(join(root, file)));
    const own = posix.dirname(file) === '.' ? '' : posix.dirname(file);
    const ops = instructions(text);
    const contexts = builds.get(file) ?? [{ context: own, compose: null }];
    const stages = stagesOf(ops, copyArgs, contexts.flatMap((c) => c.target ?? []));
    for (const { context: dir, compose, line: composeLine } of contexts) {
      const at = (p) => (dir ? `${dir}/${p}` : p);
      notes.push(compose ? `${file}: built with the context ${dir || 'the scan root'}, from ${compose}:${composeLine}` : `${file}: the build context is taken to be ${dir || 'the scan root'}`);
      let ignored = () => false;
      let ignoreFile = null;
      // Docker reads <Dockerfile>.dockerignore beside the Dockerfile before
      // the context's .dockerignore [S80].
      for (const p of [`${file}.dockerignore`, at('.dockerignore')]) {
        if (!within(root, join(root, p))) continue;
        try { ignored = ignoreRules(decode(readFileSync(join(root, p)))); ignoreFile = p; break; } catch { /* not there: try the next name */ }
      }
      // Environment files in the context that set a value.
      const envFiles = walk(join(root, dir || '.'), isEnvFile).filter((f) => !EXAMPLE.test(f)).filter((f) => {
        try { return parse(decode(readFileSync(join(root, at(f))))).some((v) => !PLACEHOLDER.test(v.value)); } catch { return false; }
      });
      for (const op of ops) {
        if (op.op === 'COPY' || op.op === 'ADD') {
          const { flags, sources, dest } = copyArgs(op.args);
          if (flags.from) continue;
          const excluded = (flags.exclude ?? []).map((p) => globMatcher(clean(p)));
          const named = sources.filter((s) => isEnvFile(posix.basename(clean(s))) && !EXAMPLE.test(s));
          const taken = new Map(named.map((s) => [clean(s), 'yes']));
          for (const s of sources.filter((x) => VARIABLE.test(x))) {
            const says = envByVariable(s, sources.length === 1 ? dest : '', ops.slice(0, ops.indexOf(op)));
            const ships = says && stages.file(op, clean(s), clean(s));
            if (!says || ships === 'no' && proved({ check: COPIES_ENV, file, line: op.line }, 'only the last stage is shipped, and it takes nothing from this copy', { file, line: ops.findLast((o) => o.op === 'FROM')?.line })) continue;
            named.push(s);
            taken.set(clean(s), ships === 'yes' ? says : ships);
          }
          for (const env of envFiles) {
            if (taken.has(env) || ignored(env) || excluded.some((x) => x(env))) continue;
            const by = sources.filter((s) => covers(s, env)).map((s) => stages.file(op, clean(s), env));
            const ships = by.find((x) => x === 'yes') ?? by.find((x) => x === 'other');
            if (ships) taken.set(env, ships);
            else if (by.length) proved({ check: COPIES_ENV, file, line: op.line }, 'only the last stage is shipped, and it takes nothing from this copy', { file, line: ops.findLast((o) => o.op === 'FROM')?.line });
          }
          for (const [env, ships] of taken) {
            const byName = named.map(clean).includes(env);
            const locations = [{ file, line: op.line }, ...(compose ? [{ file: compose, line: composeLine }] : [])];
            const f = finding({
              specialist: 'kerckhoffs',
              check: COPIES_ENV,
              severity: 'error',
              fingerprint: compose && dir !== own ? fingerprint(COPIES_ENV, file, at(env)) : fingerprint(COPIES_ENV, file, env),
              message: byName
                ? `${file}:${op.line} copies ${at(env)} into the image by name (${op.op} ${op.args}). Every value in it is in a layer of the image, for anyone who can pull the image to read. Remove it from the ${op.op}, and pass the values when the container runs (docker run --env-file, or the host's secret settings); a value the build itself needs goes in as a build secret (RUN --mount=type=secret).`
                : `${file}:${op.line} copies the build context${compose ? ` (${dir || 'the scan root'}, set in ${compose}:${composeLine})` : ''} into the image (${op.op} ${op.args}), and ${at(env)} is in it: ${ignoreFile ? `${ignoreFile} does not exclude it` : 'there is no .dockerignore'}. Every value in it is in a layer of the image, for anyone who can pull the image to read. Add ${env === posix.basename(env) ? '.env*' : `${posix.dirname(env)}/.env*`} to ${ignoreFile ?? at('.dockerignore')} (with !.env.example if the image needs the example), and pass the values when the container runs.`,
              floor: 'security',
              detection: ['config'],
              rules: ['SEC-10'],
              where: { locations: envFiles.includes(env) ? [...locations, { file: at(env) }] : locations },
              extension: checked({
                strength: 'MUST',
                ...BASE,
                fix: { kind: 'guided', locations, note: byName ? `Take ${env} out of the ${op.op}; give the container its values at run time, and the build any it needs as a build secret.` : `Exclude environment files from the build context in ${ignoreFile ?? at('.dockerignore')}. If an image was already pushed with ${env} in it, rotate every secret the file holds.` },
              }, file),
            });
            push(/\.exemple$/i.test(env) ? aside(f, 'by its name it is an example') : ships === 'yes' ? keepReason(f, `what the values in ${env} open, and whether the image is given to anyone, was not seen`) : ships === 'unnamed' ? byHand(f, 'which file it is depends on a variable of the build, and it may be an example') : byHand(f, 'it is copied into a stage that the last stage does not take it from, and whether that stage is ever built and shipped on its own was not seen'));
          }
        }
      }
    }
    for (const op of ops) {
      if (op.op !== 'ARG') continue;
      for (const decl of op.args.split(/\s+/)) {
        const [name] = decl.split('=');
        if (!/^[A-Za-z_]\w*$/.test(name) || PUBLIC_PREFIX.test(name)) continue;
        const token = secretArg(name);
        if (!token) continue;
        const ships = stages.history(op);
        const passedIn = ships === 'yes' ? null : (passes ??= passesArgs(root))(name);
        if (ships === 'no' && !passedIn && proved({ check: BUILD_ARG, file, line: op.line }, 'only the last stage is shipped, with its own history', { file, line: ops.findLast((o) => o.op === 'FROM')?.line })) continue;
        const f = buildArg(file, op.line, name, token, null, passedIn && { by: passedIn, stage: stages.name(op) }, atStart(ops, name, file));
        push(isPostHog(name) ? aside(f, POSTHOG) : ships === 'yes' || passedIn ? f : byHand(f, 'it is declared in a stage that is not part of the last one, and whether that stage is ever built and shipped on its own was not seen'));
      }
    }
  });
  return { findings, run: { read: files.length, notes }, incomplete: gaps };
}

// Which workflow, script or Makefile passes a build argument by its name, or null.
const BUILDS = /^(?:.+\.(?:ya?ml|sh|bash|mk|json|toml|hcl)|Makefile|Justfile|justfile)$/;
function passesArgs(root) {
  const texts = [];
  for (const file of walk(root, (n) => BUILDS.test(n))) {
    if (file.split('/').some((p) => OUTPUT_DIRS.has(p))) continue;
    try {
      if (statSync(join(root, file)).size > MAX) continue;
      const text = decode(readFileSync(join(root, file)));
      if (/build-?args?\b/i.test(text)) texts.push([file, text]);
    } catch { /* unreadable: it names nothing */ }
  }
  return (name) => texts.find(([file, text]) => new RegExp(`--build-arg[\\s=]+["']?${name}\\b`).test(text) || (/\.ya?ml$/.test(file) && new RegExp(`^\\s*(?:-\\s*)?["']?${name}\\s*[=:]`, 'm').test(text.slice(text.search(/build-?args/i)))))?.[0] ?? null;
}

// The ENV that an argument ends in, where no RUN comes after it: nothing of the
// build needs the value, and only the program that starts reads it.
function atStart(ops, name, file) {
  const at = ops.findIndex((o) => o.op === 'ENV' && new RegExp(`\\$(?:${name}\\b|\\{${name}\\b)`).test(o.args));
  return at >= 0 && !ops.slice(at).some((o) => o.op === 'RUN') && !ops.some((o) => o.op === 'RUN' && o.args.includes(name)) ? { file, line: ops[at].line, variable: ops[at].args.match(new RegExp(`(\\w+)(?:=|\\s+)["']?\\$\\{?${name}\\b`))?.[1] ?? name } : null;
}

// A build argument with a secret name: declared by an ARG in a Dockerfile,
// or passed by a compose file's build args for a service.
function buildArg(file, line, name, token, service = null, elsewhere = null, start = null) {
  const locations = [{ file, line }];
  const said = `a name that says ${token.replace(/_/g, ' ').toLowerCase()}`;
  return finding({
    specialist: 'kerckhoffs',
    check: BUILD_ARG,
    severity: 'warning',
    fingerprint: service ? fingerprint(BUILD_ARG, file, service, name) : fingerprint(BUILD_ARG, file, name),
    message: start
      ? `${file}:${line} ${service ? `passes the build argument ${name} to the image build of ${service}` : `declares the build argument ${name}`}, ${said}, and ${start.file}:${start.line} writes it into the environment of the image as ${start.variable}. The value is then in the image, where anyone who can pull the image reads it. Nothing in the build uses it, so if it is a secret, leave it out of the image and give ${start.variable} its value when the container starts (environment: or env_file: in a compose file, docker run --env-file).`
      : service
      ? `${file}:${line} passes the build argument ${name} to the image build of ${service}, ${said}. A build argument's value is kept in the image's history, where anyone who can pull the image reads it. If it is a secret, pass it as a build secret instead: list it under build: secrets: for ${service} and as a top-level secrets: entry, and read it in the Dockerfile with RUN --mount=type=secret,id=${name}.`
      : elsewhere
      ? `${file}:${line} declares the build argument ${name}, ${said}, and ${elsewhere.by} passes it. The stage it is in${elsewhere.stage ? ` (${elsewhere.stage})` : ''} is not in the final image, but an exported build cache keeps its value, and the provenance record that docker buildx attaches to a pushed image can hold build arguments. If it is a secret, pass it as a build secret instead: RUN --mount=type=secret,id=${name} in the Dockerfile, and docker build --secret id=${name},env=${name}.`
      : `${file}:${line} declares the build argument ${name}, ${said}. A build argument's value is kept in the image's history, where anyone who can pull the image reads it. If it is a secret, pass it as a build secret instead: RUN --mount=type=secret,id=${name} in the Dockerfile, and docker build --secret id=${name},env=${name}.`,
    floor: 'security',
    detection: ['config'],
    rules: ['SEC-10'],
    where: { locations },
    extension: checked({
      strength: 'MUST',
      ...BASE,
      variable: name,
      basis: 'name',
      token,
      fix: { kind: 'guided', locations, note: start ? `Take ARG ${name} and the ENV that holds it out of the Dockerfile, and the argument out of whatever passes it; set ${start.variable} on the container when it starts. If an image was pushed with the value, rotate it.` : service ? `Take ${name} out of build: args for ${service}; declare it as a top-level secret (secrets: ${name}: environment: ${name}), list it under the service's build: secrets:, and mount it on the RUN that needs it (RUN --mount=type=secret,id=${name},env=${name} ...). If an image was pushed with the value, rotate it.` : `Replace ARG ${name} with a secret mount on the RUN that needs it (RUN --mount=type=secret,id=${name},env=${name} ...), and pass it with docker build --secret. If an image was pushed with the value, rotate it.` },
    }, file),
  });
}
