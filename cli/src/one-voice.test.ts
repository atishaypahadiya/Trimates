import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('.', import.meta.url));
// A sample of the screens for whoever works on them, seen in no run.
const SAMPLES = new Set(['ui/gallery.tsx']);
const ACTS = /\b(?:Itten|Kerckhoffs|Erlang)(?:['’]s?)? [a-z]\S*/g;
// A name that is acted on, listed or part of what a file is called does nothing itself.
const ACTED_ON = / (?:and|are|script|bundled|after)$/;
const NAME_THEN_WORD = /\$\{(?:adapter\.name|p\.adapter\.name|INSPECTORS\[[^\]]+\]\.name)\}(?:['’]s?)? [a-z]\S*/g;

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith('test/') && !SAMPLES.has(f));

describe('what a person reads', () => {
  it('has Trimates as the one who acts, and the name of a trade only as a label', () => {
    const acting = files.flatMap((f) =>
      readFileSync(join(SRC, f), 'utf8')
        .split('\n')
        .flatMap((line, i) => {
          const code = line.replace(/(^|\s)\/\/ .*$/, '');
          return [...(code.match(ACTS) ?? []), ...(code.match(NAME_THEN_WORD) ?? [])].filter((said) => !ACTED_ON.test(said)).map((said) => `${relative('.', f)}:${i + 1} ${said}`);
        }),
    );
    expect(acting).toEqual([]);
  });
});
