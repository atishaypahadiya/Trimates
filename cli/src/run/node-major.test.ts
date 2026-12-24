import { describe, expect, it } from 'vitest';
import { meets, nodeMajor } from './node-major.js';

describe('the Node a project asks for', () => {
  it('reads engines ranges as npm does', () => {
    expect(meets([26, 15, 1], '^26.5.1')).toBe(true);
    expect(meets([24, 24, 0], '^26.5.1')).toBe(false);
    expect(meets([22, 24, 0], '>=20')).toBe(true);
    expect(meets([22, 24, 0], '>= 24')).toBe(false);
    expect(meets([24, 24, 0], '>=20 <23 || 24.x')).toBe(true);
    expect(meets([22, 24, 0], '~22.10')).toBe(false);
    expect(meets([22, 24, 0], '22')).toBe(true);
    expect(meets([24, 24, 0], '20 - 22')).toBe(false);
    expect(meets([22, 24, 0], '20 - 22')).toBe(true);
    expect(meets([24, 24, 0], '>22')).toBe(true);
    expect(meets([22, 24, 0], '>22')).toBe(false);
    expect(meets([22, 24, 0], 'lts/*')).toBeUndefined();
  });

  it('chooses the lowest pinned major that meets it, the file first, and leaves the default when nothing says', () => {
    expect(nodeMajor(undefined, '^26.5.1')).toBe('26');
    expect(nodeMajor('26.15.1\n', '>=18')).toBe('26');
    expect(nodeMajor('v24', undefined)).toBe('24');
    expect(nodeMajor('20', undefined)).toBe('22');
    expect(nodeMajor('25', undefined)).toBe('26');
    expect(nodeMajor(undefined, '>=18')).toBe('22');
    expect(nodeMajor('lts/*', undefined)).toBeUndefined();
    expect(nodeMajor(undefined, 'please use 26')).toBeUndefined();
    expect(nodeMajor(undefined, undefined)).toBeUndefined();
    expect(nodeMajor(undefined, '<18')).toBeUndefined();
  });
});
