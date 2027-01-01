import { randomBytes } from 'node:crypto';
import { INSPECTORS, type Inspector } from '../ui/theme.js';
import { PHASES, type RunPlan } from './types.js';

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
// 8 base32 characters carry 40 bits: after 10,000 runs the chance that any two share an id is about
// 1 in 20,000, where 8 hex characters (32 bits) would already be about 1 in 90.
const ID_BYTES = 5;
const ID = /^[a-z2-7]{8}$/;

export function shortId(random: () => Uint8Array = () => randomBytes(ID_BYTES)): string {
  const bytes = random();
  if (bytes.length < ID_BYTES) throw new Error(`a run id needs ${ID_BYTES} random bytes, got ${bytes.length}`);
  let bits = 0n;
  for (let i = 0; i < ID_BYTES; i++) bits = (bits << 8n) | BigInt(bytes[i]!);
  let id = '';
  for (let shift = 35n; shift >= 0n; shift -= 5n) id += BASE32[Number((bits >> shift) & 31n)];
  return id;
}

// The id is checked against the exact shape shortId makes, not merely against git's rules, so nothing a
// model or a user types can reach a ref name.
export function branchName(inspector: Inspector, id: string): string {
  if (!Object.hasOwn(INSPECTORS, inspector)) throw new Error(`not an inspector: ${JSON.stringify(inspector)}`);
  if (!ID.test(id)) throw new Error(`not a run id: ${JSON.stringify(id)}`);
  const name = `trimates/${inspector}/${id}`;
  if (!isSafeRef(name)) throw new Error(`not a safe branch name: ${JSON.stringify(name)}`);
  return name;
}

// The branch of a run, which holds what all its inspectors found and was fixed.
export function fixBranch(id: string): string {
  if (!ID.test(id)) throw new Error(`not a run id: ${JSON.stringify(id)}`);
  return `trimates/${id}`;
}

// git check-ref-format --branch. A lone "@" passes it: rule 9 forbids "@" as a whole ref, and a branch
// name is checked as refs/heads/<name>.
export function isSafeRef(name: string): boolean {
  if (name === '' || name === 'HEAD' || name.startsWith('-')) return false;
  if (name.includes('..') || name.includes('@{') || name.includes('//')) return false;
  if (name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false;
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(name)) return false;
  return name.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'));
}

export function planFor(inspectors: Inspector[], scope: string, id = shortId()): RunPlan {
  const unique = [...new Set(inspectors)];
  if (unique.length === 0) throw new Error('a run needs at least one inspector');
  return { id, scope, parts: unique.map((inspector) => ({ inspector, branch: branchName(inspector, id) })), phases: PHASES };
}
