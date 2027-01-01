import { describe, expect, it } from 'vitest';
// @ts-expect-error a script without types
import { wrongWith } from '../../scripts/test-part.js';

describe('the two parts of the suite', () => {
  it('run every test file once, or say which one they do not', () => {
    expect(wrongWith({ 1: ['a.test.ts'], 2: ['b.test.ts'] }, ['a.test.ts', 'b.test.ts'])).toEqual([]);
    expect(wrongWith({ 1: ['a.test.ts'], 2: [] }, ['a.test.ts', 'new.test.ts'])).toEqual(['new.test.ts is in no part: add it to cli/test-parts.json']);
    expect(wrongWith({ 1: ['a.test.ts'], 2: ['a.test.ts'] }, ['a.test.ts'])).toEqual(['a.test.ts is listed twice']);
    expect(wrongWith({ 1: ['gone.test.ts'] }, [])).toEqual(['gone.test.ts is listed and not there']);
  });
});
