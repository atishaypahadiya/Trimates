// What each needs to run, and nothing else: no tests, fixtures, docs or research. Kerckhoffs' and Itten's lists
// are the ones their Agent Skills carry (scripts/skill.js in each), less the docs written for an agent to read.
export const INSPECTORS = {
  kerckhoffs: { files: ['LICENSE', 'package.json', 'bin', 'checks', 'core', 'lib', 'schema', 'vendor', 'data', 'reference'], pinned: {} },
  erlang: { files: ['LICENSE', 'package.json', 'package-lock.json', 'bin', 'lib', 'core', 'checks', 'schema'], install: ['--omit=dev'], pinned: { typescript: '6.0.3' } },
  // Playwright is a devDependency of Itten's own repository, which installs it with npm ci; it is what Itten runs.
  itten: { files: ['LICENSE', 'package.json', 'package-lock.json', 'inspector', 'protocol', 'schema', 'scripts/lib/schema.js'], install: [], pinned: { playwright: '1.65.1' } },
};
