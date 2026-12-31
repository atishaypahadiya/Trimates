import type { Source } from './coverage.js';

// What a look can read of code and still say what it saw: each turn sends again all that came before it, so in round A
// a look cost about four times what it read.
const READABLE = 400_000;

type Kind = 'door' | 'data' | 'page' | 'rest';
const DOOR = /\.(?:get|post|put|patch|delete|all|use|route|ws)\(\s*['"`]\/|^['"]use server['"]|\bexport\s+(?:async\s+)?(?:const\s+|function\s+)?(?:GET|POST|PUT|PATCH|DELETE)\b|\bjwt\b|\bsession\b|\bcookies?\b|\bwebhook/i;
const DATA = /\bselect\b.+\bfrom\b|\binsert\s+into\b|\b(?:find(?:Many|All|One|First|Unique)?|aggregate|query|execute)\(|\bfetch\(|\baxios\b|\bcron\b|\bqueue\b|\bsetInterval\(|\breadFile|\bwriteFile/i;
const SCHEMA = /\.(?:sql|prisma)$/;
const SHOWS = /\.(?:[jt]sx|vue|svelte|astro|html)$/;

const hits = (s: Source, sign: RegExp) => s.lines.reduce((n, l) => n + (sign.test(l) ? 1 : 0), 0);
const sizeOf = (files: readonly Source[]) => files.reduce((n, s) => n + s.lines.reduce((m, l) => m + l.length + 1, 0), 0);

export const tooLarge = (files: readonly Source[]) => sizeOf(files) > READABLE;

// The same files begun from three sides. Where all of an app can be read, only the order differs; where it cannot, the
// three together read more of it than one order read three times.
export function ordersOf(files: readonly Source[]): string[][] {
  const known = files.map((s) => {
    const [door, data] = [hits(s, DOOR), hits(s, DATA) + (SCHEMA.test(s.file) ? 1 : 0)];
    const kind: Kind = SHOWS.test(s.file) && door <= 1 ? 'page' : door && door >= data ? 'door' : data ? 'data' : SHOWS.test(s.file) ? 'page' : 'rest';
    return { file: s.file, kind, weight: door + data };
  });
  const of = (kind: Kind) => known.filter((k) => k.kind === kind).sort((a, b) => b.weight - a.weight).map((k) => k.file);
  const [door, data, page, rest] = [of('door'), of('data'), of('page'), of('rest')];
  return [[...door, ...data, ...page, ...rest], [...data, ...door, ...page, ...rest], [...page, ...door, ...data, ...rest]];
}
