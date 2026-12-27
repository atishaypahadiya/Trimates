// Files that are kept beside an app and never run as part of it.

const TESTS = /(?:^|\/)(?:tests?|__tests__|spec|specs|__?fixtures?_*|fixtures?|[\w-]*e2e|cypress|mocks?|__mocks__|stories|bench(?:marks?)?)\/|[._-](?:test|tests|spec|e2e|bench|stories|mock)\.[a-z]+$|\.d\.[cm]?ts$/i;
// app/api/tests/route.ts, pages/api/stories.ts: Next.js serves these, and the
// folders below app/ are the words of an address.
export const served = (file) => file.replace(/(^|\/)(?:app\/(?:[^/]+\/)*(route\.[cm]?[jt]sx?)|pages\/api\/(?:[^/]+\/)*([^/]+))$/, '$1$2$3');
export const outsideRoutes = (names) => ({ test: (file) => names.test(served(file)) });
export const isTest = (file) => TESTS.test(served(file));

// .yarn/releases, .agents/skills: tools a repository carries for the people
// who work on it. A documentation site keeps its own config under a dot.
const SITES = /^\.(?:vitepress|vuepress|well-known)$/;
export const isTool = (file) => file.split('/').slice(0, -1).some((d) => /^\.[^.]/.test(d) && !SITES.test(d));

export const isAside = (file) => isTest(file) || isTool(file);

// A bundle or a library's own build: whoever wrote the app did not write it.
export const isMinified = (file, text) => /\.[cm]?js$/.test(file) && (/[.-]min\.[cm]?js$/.test(file) || text.length > 2000 && text.length / text.split('\n').length > 400);

// What is said of a report on such a file: its folder is a sign and no proof.
export const ASIDE = 'by its path it is a test, a fixture or a tool that the repository carries, and whether it is ever served was not seen';
