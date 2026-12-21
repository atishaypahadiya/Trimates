// Which issuer a key of a shared shape belongs to, and whether a Google API
// key is a secret, decided from the project around the key (SEC-03).
//
// Stripe and Clerk both issue pk_ and sk_ keys, test and live, and both sign
// webhooks with whsec_ secrets [S35][S74][S86][S87]. A key of those shapes
// is decided by, in order: its variable's name (CLERK_, STRIPE_), the
// file's imports (@clerk/*; stripe or @stripe/*), and the dependencies in
// the nearest package.json. When none of them points one way, or they
// point both ways, the finding names both issuers and how to replace the
// key with each. Fingerprints keep the shape's issuer, so they do not move
// when a project adds a dependency.
//
// A Google API key (AIza...) is a secret in a project that uses the Gemini
// API: one that depends on @google/genai or @google/generative-ai, calls
// generativelanguage.googleapis.com, or names GEMINI or GOOGLE_AI in its
// code or environment files. Enabling the Gemini API in a Google Cloud
// project lets every unrestricted key in it call Gemini [S88][S89].
// Elsewhere it is public, as Firebase documents its web keys [S78], and
// checks/google-api-key.js reports one in a Firebase config as info.
//
// Read once per scan: every package.json, and the code and environment
// files, under the scan root. The project is the scan root: a Google Cloud
// project spans the apps of a monorepo.

import { readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { walk, isEnvFile } from './env.js';
import { currentScan } from './scope.js';
import { decode } from './isolate.js';

const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/;
const GEMINI_DEPS = ['@google/genai', '@google/generative-ai'];
const GEMINI_HOST = 'generativelanguage.googleapis.com';
const GEMINI_NAME = /\b[A-Z0-9_]*(?:GEMINI|GOOGLE_AI(?![A-Z0-9]))[A-Z0-9_]*\b/;
const CLERK_IMPORT = /(?:\bfrom\s*|\brequire\(\s*|\bimport\(\s*)['"]@clerk\//;
const STRIPE_IMPORT = /(?:\bfrom\s*|\brequire\(\s*|\bimport\(\s*)['"](?:stripe|@stripe\/[^'"]+)['"]/;
const SHARED = new Set(['secret key', 'publishable key', 'webhook signing secret']);
const MAX = 1024 * 1024;
// Resend signs webhooks with whsec_ secrets too [S92]: its name or import
// decides it, before Stripe and Clerk are weighed.
const RESEND_IMPORT = /(?:\bfrom\s*|\brequire\(\s*|\bimport\(\s*)['"]resend['"]/;
const cache = new WeakMap();

function readProject(root) {
  const packages = [];
  let gemini = null;
  for (const file of walk(root, (n) => n === 'package.json')) {
    let pkg;
    try { pkg = JSON.parse(decode(readFileSync(join(root, file)))); } catch { continue; }
    const names = Object.keys({ ...pkg?.dependencies, ...pkg?.devDependencies, ...pkg?.peerDependencies, ...pkg?.optionalDependencies });
    const dir = posix.dirname(file) === '.' ? '' : posix.dirname(file);
    packages.push({ dir, clerk: names.some((n) => n.startsWith('@clerk/')), stripe: names.some((n) => n === 'stripe' || n.startsWith('@stripe/')) });
    const dep = !gemini && GEMINI_DEPS.find((d) => names.includes(d));
    if (dep) gemini = `${file} depends on ${dep}`;
  }
  if (!gemini) {
    for (const file of walk(root, (n) => CODE.test(n) || isEnvFile(n))) {
      let text;
      try { if (statSync(join(root, file)).size > MAX) continue; text = decode(readFileSync(join(root, file))); } catch { continue; }
      if (text.includes(GEMINI_HOST)) { gemini = `${file} calls ${GEMINI_HOST}`; break; }
      const m = text.match(GEMINI_NAME);
      if (m) { gemini = `${file} names ${m[0]}`; break; }
    }
  }
  packages.sort((a, b) => b.dir.length - a.dir.length);
  return { packages, gemini };
}

function project(root) {
  const scan = currentScan();
  if (!scan) return readProject(root);
  if (!cache.has(scan)) cache.set(scan, readProject(root));
  return cache.get(scan);
}

const oneOf = (clerk, stripe) => (clerk && !stripe ? 'clerk' : stripe && !clerk ? 'stripe' : null);

// A resolver for keys found under root: (key, { file, variable, text }) =>
// the key, with by (the issuers it may be from, when the shape is shared)
// or with public set from the project (a Google API key).
export function resolver(root) {
  const p = project(root);
  return (key, { file = '', variable = null, text = '' } = {}) => {
    if (key.issuer === 'google') return p.gemini ? { ...key, public: false, gemini: p.gemini } : key;
    if (key.issuer !== 'stripe' || !SHARED.has(key.kind)) return key;
    if (key.kind === 'webhook signing secret' && ((variable && /RESEND/i.test(variable)) || RESEND_IMPORT.test(text))) return { ...key, by: ['resend'] };
    const pkg = p.packages.find((x) => !x.dir || file === x.dir || file.startsWith(`${x.dir}/`));
    const by = (variable && oneOf(/CLERK/i.test(variable), /STRIPE/i.test(variable)))
      || oneOf(CLERK_IMPORT.test(text), STRIPE_IMPORT.test(text))
      || (pkg && oneOf(pkg.clerk, pkg.stripe));
    return { ...key, by: by ? [by] : ['stripe', 'clerk'] };
  };
}
