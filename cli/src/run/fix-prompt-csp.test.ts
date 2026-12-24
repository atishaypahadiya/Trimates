import { describe, expect, it } from 'vitest';
import type { Finding } from '../inspectors/types.js';
import { fixPrompt } from './fix-loop.js';

const finding: Finding = { rule: 'csp-missing', severity: 'medium', file: 'apps/web/public/_headers', line: 26, message: 'apps/web serves HTML, and its header configuration sets no Content-Security-Policy.' };
const brief = {
  pages: ['GET /', 'GET /project/'],
  loads: [
    { kind: 'script' as const, url: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', file: 'apps/web/public/project/project.js', line: 144 },
    { kind: 'connect' as const, file: 'apps/web/public/widget.js', line: 4 },
  ],
};

describe('what the agent is told before it writes a Content-Security-Policy', () => {
  it('lists every page the policy covers and every outside origin the code loads, by the directive that governs it', () => {
    const p = fixPrompt(finding, undefined, brief);
    expect(p).toContain('The policy will be sent with every page of the app, these included: /, /project/.');
    expect(p).toContain('script-src: https://challenges.cloudflare.com, which apps/web/public/project/project.js:144 loads');
    expect(p).toContain("connect-src: apps/web/public/widget.js:4 loads from an address built at run time, which Trimates can't read");
    expect(p.indexOf('challenges.cloudflare.com')).toBeGreaterThan(p.indexOf('<<<'));
  });

  it('says nothing of pages or loads for a finding that is not about the policy', () => {
    const p = fixPrompt({ ...finding, rule: 'nosniff' }, undefined, brief);
    expect(p).not.toContain('challenges.cloudflare.com');
    expect(p).not.toContain('/project/');
  });
});
