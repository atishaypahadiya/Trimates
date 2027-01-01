import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_INSPECTORS } from '../inspectors/locate.js';

// TypeScript's own parser, from the copy that ships inside the bundled Erlang: as much of it as Trimates uses.
export type Node = { kind: number; pos: number; end: number; parent?: Node; getStart(s: Source): number; getText(s: Source): string; text?: string } & { [child: string]: unknown };
export type Source = Node & { parseDiagnostics?: unknown[] };
export type Parser = { version: string; SyntaxKind: Record<string, number>; createSourceFile(name: string, text: string, target: number, parents: boolean, kind: number): Source; forEachChild(node: Node, each: (child: Node) => void): void };

const VERSION = '6.0.3';
// It runs in Trimates' own process, so it is only ever Trimates' own copy, never one that a setting or a project names.
const PLACES = [join(BUNDLED_INSPECTORS, 'erlang'), fileURLToPath(new URL('../../../packages/erlang/', import.meta.url))];
let loaded: Parser | null | undefined;
export function codeParser(): Parser | undefined {
  if (loaded === undefined) {
    loaded = null;
    const file = PLACES.map((p) => join(p, 'node_modules', 'typescript', 'lib', 'typescript.js')).find((p) => existsSync(p));
    try {
      const found = file && (createRequire(import.meta.url)(file) as Parser);
      if (found && found.version === VERSION) loaded = found;
    } catch {}
  }
  return loaded ?? undefined;
}
