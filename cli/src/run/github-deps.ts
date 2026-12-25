// Dependencies kept in a repository on GitHub, as the lockfile pins them. A user of the VM's own downloads these
// exact commits before any of the project's code runs there, and that code never reaches GitHub, where anyone can
// post what it reads. left: those with no commit to fetch, each by its name.
export type GitHubDeps = { fetch: { repo: string; commit: string }[]; left: { name: string; why: 'no-commit' | 'not-a-commit' }[] };

const MAX = 40;
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const NAME = /^(?:@[a-z0-9._~-]{1,60}\/)?[A-Za-z0-9._~-]{1,100}$/;
const OF = String.raw`([A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,104}?)`;
const ON = String.raw`(?:(?:git\+)?(?:https|ssh|git):\/\/)?(?:git@)?(?<![\w.-])github\.com[/:]${OF}(?:\.git)?`;
const PINNED = [
  // A tarball, as npm, pnpm and Yarn 1 write one.
  new RegExp(String.raw`https:\/\/codeload\.github\.com\/${OF}\/(?:legacy\.)?tar\.gz\/([0-9a-f]{40})(?![\w.-])`, 'g'),
  new RegExp(String.raw`https:\/\/github\.com\/${OF}\/(?:archive|tarball)\/([0-9a-f]{40})(?:\.tar\.gz)?(?![\w.-])`, 'g'),
  // A git address with its commit after it: npm, Bun, Yarn 1, and Yarn 2 and later with commit= before it.
  new RegExp(String.raw`${ON}#(?:commit=)?([0-9a-f]{40})(?![\w.-])`, 'g'),
  // Bun's own form, which can hold only the commit's first characters.
  new RegExp(String.raw`@github:${OF}#([0-9a-f]{7,40})(?![\w.-])`, 'g'),
  new RegExp(String.raw`\brepo:\s*['"]?${ON}['"]?\s*[,\n]\s*commit:\s*['"]?([0-9a-f]{40})(?![\w.-])`, 'g'),
];
const COMMIT_FIRST = new RegExp(String.raw`\bcommit:\s*['"]?([0-9a-f]{40})['"]?\s*[,\n]\s*repo:\s*['"]?${ON}(?=['"\s,}])`, 'g');
const LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock'];

// GitHub's own hosts, which no code of a project's reaches from the VM. Its package registry is not one: a lockfile
// names it as it names any other registry, and the person is shown it.
const HOSTS = String.raw`(?!npm\.pkg\.github\.com)(?:[a-z0-9.-]{1,200}\.)?github\.com|(?:[a-z0-9.-]{1,200}\.)?githubusercontent\.com`;
const GITHUB_HOST = new RegExp(`^(?:${HOSTS})$`, 'i');
const GITHUB_URL = new RegExp(`^https?:\\/\\/(?:${HOSTS})\\/`, 'i');
// Google's storage and Playwright's sites, open in the VM only to the user that downloads a browser.
const BROWSER_HOST = /^(?:(?:[a-z0-9.-]{1,200}\.)?storage\.googleapis\.com|cdn\.playwright\.dev|playwright\.download\.prss\.microsoft\.com)$/i;
export const keptFrom = (host: string): boolean => GITHUB_HOST.test(host) || BROWSER_HOST.test(host);

export function gitHubDeps(read: (name: string) => string | undefined): GitHubDeps {
  const locks = LOCKS.flatMap((f) => read(f) ?? []);
  const fetch = new Map<string, { repo: string; commit: string }>();
  const add = (repo: string, commit: string) => {
    const r = repo.replace(/\.git$/, '');
    if (REPO.test(r)) fetch.set(`${r}#${commit}`, { repo: r, commit });
  };
  for (const text of locks) {
    for (const re of PINNED) for (const m of text.matchAll(re)) add(m[1]!, m[2]!);
    for (const m of text.matchAll(COMMIT_FIRST)) add(m[2]!, m[1]!);
  }
  const left: GitHubDeps['left'] = [];
  let pkg: Record<string, unknown> | null = null;
  try {
    pkg = JSON.parse(read('package.json') ?? 'null') as Record<string, unknown> | null;
  } catch {
    // The install says what is wrong with it.
  }
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies'])
    for (const [name, v] of Object.entries((pkg?.[k] ?? {}) as Record<string, unknown>)) {
      const wanted = String(v);
      const repo = new RegExp(String.raw`^(?:github:${OF}|${ON}|([\w-]{1,39}\/[\w.-]{1,104}?)(?:\.git)?)(?:#.*)?$`).exec(wanted);
      const at = repo?.[1] ?? repo?.[2] ?? repo?.[3];
      if (at && ![...fetch.values()].some((f) => f.repo.toLowerCase() === at.toLowerCase())) left.push({ name: NAME.test(name) ? name : 'a dependency', why: 'no-commit' });
      else if (!at && GITHUB_URL.test(wanted) && !/\/(?:archive|tarball)\/[0-9a-f]{40}/.test(wanted)) left.push({ name: NAME.test(name) ? name : 'a dependency', why: 'not-a-commit' });
    }
  const all = [...fetch.values()].sort((a, b) => a.repo.localeCompare(b.repo) || a.commit.localeCompare(b.commit));
  return { fetch: all.slice(0, MAX), left: [...left, ...all.slice(MAX).map((f) => ({ name: f.repo, why: 'not-a-commit' as const }))].slice(0, 20) };
}

// What the person can do about one the VM does not have, in one line.
export function gitHubLeftSaid(left: GitHubDeps['left']): string | undefined {
  const first = left[0];
  if (!first) return undefined;
  const which = left.length > 1 ? `${first.name} and ${left.length - 1} more are` : `${first.name} is`;
  return first.why === 'no-commit'
    ? `${which} installed from GitHub with no commit in a lockfile, and the VM downloads only a commit that is written down; run your install, commit the lockfile it writes and run again`
    : `${which} on GitHub as a file and not as a commit of a repository, which the VM does not download; depend on a published version`;
}
export const gitHubPrivateSaid = (repo: string): string => `a dependency is in ${repo} on GitHub, which cannot be downloaded without signing in: it is private, or the commit is gone; the VM has no sign-in of yours, so depend on a published version to have this app proved`;
