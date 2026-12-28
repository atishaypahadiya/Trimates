import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_INSPECTORS } from '../inspectors/locate.js';

// JavaScript and TypeScript as a tree, by the parser Kerckhoffs ships. The code is read and never run.
export type Node = { type: string; loc?: { start: { line: number } } } & Record<string, any>;

// Packed beside dist/ in the npm package, and beside cli/ in a source checkout.
let parse: ((text: string, options: object) => { program: Node }) | null | undefined;
function parser() {
  if (parse === undefined) {
    const path = [join(BUNDLED_INSPECTORS, 'kerckhoffs'), fileURLToPath(new URL('../../../packages/kerckhoffs/', import.meta.url))].map((d) => join(d, 'vendor/babel-parser/index.cjs')).find((p) => existsSync(p));
    parse = path ? (createRequire(import.meta.url)(path) as { parse: NonNullable<typeof parse> }).parse : null;
  }
  return parse;
}

export function programOf(file: string, text: string): Node | undefined {
  const read = parser();
  if (!read) return undefined;
  const plugins = ['decorators-legacy', ...(/\.(?:[jt]sx|m?js)$/i.test(file) ? ['jsx'] : []), ...(/\.[cm]?tsx?$/i.test(file) ? ['typescript'] : [])];
  try {
    return read(text, { sourceType: 'unambiguous', allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, plugins }).program;
  } catch {
    return undefined;
  }
}

// Every node with those above it, nearest last. False when there were too many to visit them all.
const MAX_NODES = 200_000;
export function walk(root: Node, visit: (n: Node, above: Node[]) => void): boolean {
  const left: { node: Node; above: Node[] }[] = [{ node: root, above: [] }];
  for (let n = 0; left.length; n++) {
    if (n >= MAX_NODES) return false;
    const { node, above } = left.pop()!;
    visit(node, above);
    const next = [...above, node];
    for (const [k, v] of Object.entries(node)) {
      if (k === 'loc' || !v || typeof v !== 'object') continue;
      for (const x of Array.isArray(v) ? v : [v]) if (x && typeof x === 'object' && typeof x.type === 'string') left.push({ node: x as Node, above: next });
    }
  }
  return true;
}
