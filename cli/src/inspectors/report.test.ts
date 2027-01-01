import { expect, it } from 'vitest';
import { whyOnce } from './report.js';

it('says a reason that several live checks share once, and leaves every other reason as it is', () => {
  const late = 'no usable answer (no complete answer in 10 s), so it is not judged';
  expect(whyOnce(`2 routes were left; live served-dotfiles GET /.git/HEAD: ${late}; live GET /: ${late}; live cors-origin /sign: answered 500`)).toBe(`2 routes were left; 2 live checks, served-dotfiles GET /.git/HEAD among them: ${late}; live cors-origin /sign: answered 500`);
  expect(whyOnce('a: b; a: b; c')).toBe('a: b; c');
  expect(whyOnce(undefined)).toBeUndefined();
});
