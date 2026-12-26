// The code of a commit that Kerckhoffs has no reader for, by its files' names: with nothing said of it, a project
// written in Python and read for its three scripts would look as if it had come out clean.
export type UnreadCode = { languages: { name: string; files: number }[]; mostly: boolean };

const READ = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?)$/i;
const UNREAD: Record<string, string> = {
  py: 'Python', go: 'Go', php: 'PHP', rb: 'Ruby', rs: 'Rust', java: 'Java', kt: 'Kotlin', scala: 'Scala', cs: 'C#', swift: 'Swift', ex: 'Elixir', exs: 'Elixir', dart: 'Dart', c: 'C', cc: 'C++', cpp: 'C++', lua: 'Lua', pl: 'Perl',
};
const NOT_ITS_OWN = /(?:^|\/)(?:node_modules|vendor|third_party|fixtures|__fixtures__|testdata|\.venv|venv)\//;

export function unreadCode(files: string[], rel: string): UnreadCode | undefined {
  const own = files.filter((f) => (!rel || f.startsWith(`${rel}/`)) && !NOT_ITS_OWN.test(f));
  const count = new Map<string, number>();
  for (const f of own) {
    const name = UNREAD[/\.([a-z]+)$/i.exec(f)?.[1]?.toLowerCase() ?? ''];
    if (name) count.set(name, (count.get(name) ?? 0) + 1);
  }
  if (!count.size) return undefined;
  const languages = [...count].map(([name, n]) => ({ name, files: n })).sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));
  return { languages, mostly: languages.reduce((n, l) => n + l.files, 0) > own.filter((f) => READ.test(f)).length };
}

export const unreadSaid = (u: UnreadCode) => u.languages.map((l) => `${l.files} ${l.name} file${l.files === 1 ? '' : 's'}`);
