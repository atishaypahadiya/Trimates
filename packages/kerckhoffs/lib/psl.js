// Public suffixes, from the pinned Public Suffix List in
// vendor/publicsuffix/ (ICANN and private sections; MPL-2.0; one private
// entry removed for this repository's hygiene rules: README there).
// Read from disk, never fetched.
//
// isPublicSuffix(domain): whether the domain is a public suffix by the
// list's algorithm: an exception rule (!www.ck) makes it not one; an exact
// rule (co.uk, vercel.app) or a wildcard rule over its parent (*.ck) makes
// it one; and a single label is one by the list's default rule (*).
// section(domain): 'icann' or 'private' for the rule that made it one, or
// null (the default rule, or not a suffix).

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { domainToUnicode } from 'node:url';

export const PSL_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'publicsuffix', 'public_suffix_list.dat');

let rules = null;

function load() {
  if (rules) return rules;
  rules = { exact: new Map(), wild: new Map(), except: new Set() };
  let section = null;
  for (const raw of readFileSync(PSL_FILE, 'utf8').split('\n')) {
    const line = raw.trim();
    if (line.includes('===BEGIN ICANN DOMAINS===')) section = 'icann';
    else if (line.includes('===BEGIN PRIVATE DOMAINS===')) section = 'private';
    if (!line || line.startsWith('//')) continue;
    const rule = line.split(/\s/)[0].toLowerCase();
    if (rule.startsWith('!')) rules.except.add(rule.slice(1));
    else if (rule.startsWith('*.')) rules.wild.set(rule.slice(2), section);
    else rules.exact.set(rule, section);
  }
  return rules;
}

const normal = (domain) => {
  const d = domain.toLowerCase().replace(/\.$/, '');
  const u = domainToUnicode(d);
  return u || d;
};

export function section(domain) {
  const r = load();
  const d = normal(domain);
  if (!d || r.except.has(d)) return null;
  if (r.exact.has(d)) return r.exact.get(d);
  const parent = d.includes('.') ? d.slice(d.indexOf('.') + 1) : null;
  if (parent !== null && r.wild.has(parent)) return r.wild.get(parent);
  return null;
}

// The section of a wildcard rule over the domain itself (*.ck over ck,
// *.compute.amazonaws.com over compute.amazonaws.com), or null: every name
// one label under it is a public suffix, so names two labels under it are
// anyone's to register.
export function wildcardRuleOver(domain) {
  const d = normal(domain);
  const r = load();
  return d && r.wild.has(d) ? r.wild.get(d) : null;
}

export function isPublicSuffix(domain) {
  const d = normal(domain);
  if (!d || load().except.has(d)) return false;
  return section(d) !== null || !d.includes('.');
}
