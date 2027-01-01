import type { ProvedFinding } from './types.js';
import { wroteSaid } from './written.js';

// What a copy showed while something of it was not the app's own. It is told as seen and never as proved, and every
// setting that may have had a part is named: a person who reads "some settings" has nothing to look up.

const DID: Record<string, string> = {
  'unsafe-url-scheme': 'sent the browser to another site',
  'redirect-filter': 'sent the browser to another site',
  'served-dotfiles': "gave out a file of the project's own",
  'cookie-flags': 'set a cookie without all the flags that protect it',
  'cors-origin': 'let another site read its answer',
  'error-detail': 'told inner details of the app in an error',
  'unauthenticated-write': 'did its work for somebody not signed in',
  'object-ownership': "gave one account another account's record",
  'mass-assignment': 'stored a field that the caller should not set',
  'client-derived-value': 'took the amount that the request gave',
  'input-bounds': 'took a value below zero',
  ssrf: 'fetched an address that the request named',
  csrf: 'took a request that another site sent',
  'auth-rate-limit': 'was not seen to stop repeated attempts',
  'limiter-spoofable-key': 'counted attempts by a header that the caller writes',
  'csp-missing': 'answered without a Content-Security-Policy',
  'csp-unsafe': 'answered with a Content-Security-Policy that lets unsafe code run',
  'frame-ancestors': 'answered without saying which sites may frame it',
  nosniff: 'answered without X-Content-Type-Options',
  'referrer-policy': 'answered without a Referrer-Policy',
  'stack-headers': 'told in a header what the app is built with',
};
const MOST_ROUTES = 3;
const list = (all: string[]) => (all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`);

export function whatWasSeen(f: Pick<ProvedFinding, 'rule' | 'wrote'>, routes: string[]): string {
  if (f.wrote?.length) return `Seen on the copy: ${wroteSaid(f.wrote).replace(/^In the copy, /, '')}.`;
  const on = [...new Set(routes)];
  const named = on.length > MOST_ROUTES ? [...on.slice(0, MOST_ROUTES), `${on.length - MOST_ROUTES} more`] : on;
  const did = Object.hasOwn(DID, f.rule) ? DID[f.rule]! : `showed what this check (${f.rule}) looks for`;
  return `Seen on the copy: ${list(named) || 'the app'} ${did}.`;
}

// from: where its value came from. A value of the project's own sample file was not made up, and is not said to be.
export type Ground = { name: string; from: string };
export function onWhatGrounds(grounds: Ground[], say: (s: string) => string): string {
  const mode = grounds.some((g) => g.name === 'NODE_ENV');
  const settings = grounds.filter((g) => g.name !== 'NODE_ENV');
  const taken = settings.filter((g) => g.from.startsWith('from '));
  const model = settings.filter((g) => g.from === 'chosen by a model');
  const standIns = settings.filter((g) => /\ba stand-in for\b/.test(g.from));
  const made = settings.filter((g) => ![...taken, ...model, ...standIns].includes(g));
  const files = [...new Set(taken.map((g) => g.from.slice('from '.length)))];
  const these = (all: Ground[], were: string) => `${all.length === 1 ? 'This setting was' : 'These settings were'} ${were}: ${all.map((g) => say(g.name)).join(', ')}.`;
  return [
    ...(made.length ? [these(made, 'made up there')] : []),
    ...(model.length ? [these(model, 'chosen by a model')] : []),
    ...(standIns.length ? [these(standIns, 'set for stand-ins that Trimates ran there')] : []),
    ...files.map((file) => these(taken.filter((g) => g.from === `from ${file}`), `taken from ${say(file)}`)),
    ...(mode ? ['The copy ran without NODE_ENV=production.'] : []),
    settings.length ? `Whether ${settings.length === 1 ? 'yours stops' : 'yours stop'} it, Trimates can't tell.` : "Whether your live app does the same, Trimates can't tell.",
  ].join(' ');
}
