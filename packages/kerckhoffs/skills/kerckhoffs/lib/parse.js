// A source file as a syntax tree, from the parser in vendor/babel-parser/.
// Error recovery stays off: a file that does not parse whole is reported as
// not read, never half read.

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decode, Plain } from './isolate.js';

// Loaded on first use: most scans read no file this way.
let babel = null;
const parser = () => (babel ??= createRequire(import.meta.url)('../vendor/babel-parser/index.cjs'));

const OPTIONS = { sourceType: 'unambiguous', allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, allowImportExportEverywhere: true, allowSuperOutsideMethod: true, allowUndeclaredExports: true, allowNewTargetOutsideFunction: true };
const COMMON = ['decorators-legacy', 'decoratorAutoAccessors', 'explicitResourceManagement'];

// The program of a file's text; throws a Plain error that says what failed
// and where, without quoting the file.
export function parseText(file, text) {
  const ts = /\.[cm]?tsx?$/i.test(file);
  // JSX is read in a .js file too, where bundlers accept it. In a .ts file
  // <T>x is a cast.
  const plugins = [...COMMON, ...(/\.(?:[jt]sx|m?js)$/i.test(file) || !/\.\w+$/.test(file) ? ['jsx'] : [])];
  const tries = ts ? [[...plugins, 'typescript']] : [plugins, [...plugins, 'flow']];
  let first = null;
  for (const p of tries) {
    try { return parser().parse(text, { ...OPTIONS, sourceFilename: file, plugins: p }).program; } catch (e) { first ??= e; }
  }
  if (first?.loc) throw new Plain(`it does not parse at line ${first.loc.line}, column ${first.loc.column + 1}`);
  throw first;
}

export function parseFile(root, file) {
  const text = decode(readFileSync(join(root, file)));
  return { text, program: parseText(file, text) };
}
