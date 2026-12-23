# Babel's parser (pinned copy)

`index.cjs` is `lib/index.js` of `@babel/parser` 7.29.21, byte for byte, renamed so Node loads it as CommonJS. `LICENSE` is the package's own.

- Source: https://registry.npmjs.org/@babel/parser/-/parser-7.29.21.tgz
- npm integrity: `sha512-PBD4t1z/yythmTKxpfqMBzoILri96GfWiGk/oB9N6D9dRdX+8MRgv7SWuS2JKGMgqzPv8OmCRjQndxa0y9km7Q==`
- SHA-256 of `index.cjs`: `7ff2ef65832fdeeea57dea92c6b4fb0667fe0a12bfdee8d92efd5480373bd2d6`
- Licence: MIT

## Audit

The file is one module that requires nothing. Every name it uses without declaring it is a plain JavaScript built-in (`Array`, `BigInt`, `Infinity`, `JSON`, `Map`, `Number`, `Object`, `RegExp`, `Set`, `String`, the error types, `parseInt`, `parseFloat`, `hasOwnProperty`) or `exports`: it cannot reach the file system, the network, the environment or `eval`. `scripts/app-test.js` checks the hash and that list of names.

## Why this parser

It reads TypeScript, JSX, enums, decorators and generic calls in one pass and keeps every position. On 22,448 source files from 45 open-source apps, 22,404 of which TypeScript 5.9.3 itself accepts as written, it read the same calls, functions, strings, members, operators and line numbers as TypeScript in all but 42; those are `.js` files with Flow types, which `lib/parse.js` reads by asking for Flow when the first try is refused. acorn with `@sveltejs/acorn-typescript` refused 89 of them. Node's own type stripping has no TSX and is missing from the first Node 22 releases.

## Use

`lib/parse.js` loads it, only when a project uses a framework that is read this way, and with error recovery off: a file it refuses is reported as not read. To update, replace the file, the version, both hashes and the audit list here.
