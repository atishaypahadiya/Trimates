import { posix } from 'node:path';

// Which folder a server of the project serves and which folder an app's build writes, read from the project's files.
// Where either cannot be read for certain nothing is said, and the two stay apps of their own.
type Files = { files: string[]; read: (rel: string) => string | undefined };
type Scripts = Record<string, string>;

// What is commented out does nothing. Looked for once where a comment never closes: again for each would take the
// square of the file's length.
export function uncommented(s: string): string {
  // A route such as /api/* opens no comment.
  const marks = /(?<![\w'"`*/.)\]-])\/\*|(?<![:'"`\\])\/\/.*$/gm;
  let out = '';
  let from = 0;
  for (let m; (m = marks.exec(s)); ) {
    const end = m[0] === '/*' ? s.indexOf('*/', m.index + 2) : m.index + m[0].length - 2;
    if (end < 0) break;
    out += s.slice(from, m.index);
    marks.lastIndex = from = end + 2;
  }
  return out + s.slice(from);
}

// The project's files are anyone's, so what reading one may cost is bounded. Past it nothing is said of the app.
class TooLong extends Error {}
const MOST_READ = 8_000_000;
const MAX_FILE = 256 * 1024;
const MAX_SCRIPT = 4000;
type Budget = { left: number };
const spend = (b: Budget, n: number) => {
  if ((b.left -= n + 20) < 0) throw new TooLong();
};
const within = <T>(read: (b: Budget) => T, unread: T): T => {
  try {
    return read({ left: MOST_READ });
  } catch (error) {
    if (error instanceof TooLong) return unread;
    throw error;
  }
};

const at = (dir: string, rel: string) => (dir ? `${dir}/${rel}` : rel);
const dirOf = (f: string) => (posix.dirname(f) === '.' ? '' : posix.dirname(f));
const PLAIN = /^(?=.{1,120}$)[A-Za-z0-9._@-]+(?:\/[A-Za-z0-9._@-]+)*$/;
const fromTop = (dir: string, rel: string): string | undefined => {
  const p = posix.normalize(posix.join(dir || '.', rel)).replace(/\/+$/, '');
  return p === '..' || p.startsWith('../') || !PLAIN.test(p) || p === '.' ? undefined : p;
};

// Where what opens at i ends, strings passed over, or the end of the text.
function closes(text: string, i: number): number {
  let depth = 0;
  for (let k = i; k < text.length; k++) {
    const c = text[k]!;
    if (c === '"' || c === "'" || c === '`') {
      for (k++; k < text.length && text[k] !== c; k++) if (text[k] === '\\') k++;
    } else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth <= 0) return k;
  }
  return text.length;
}
// The text from i to the first of ends outside every bracket and string, or to the bracket around it.
function upTo(text: string, i: number, ends: string): string {
  // The last character that is no space: a line that goes on, by its end or by how the next begins, does not end there.
  let last = '';
  for (let k = i; k < text.length; k++) {
    const c = text[k]!;
    if (ends.includes(c) && !(c === '\n' && (last === '' || '=?:&|+,'.includes(last) || /^\s*[.?:&|+]/.test(text.slice(k + 1, k + 200))))) return text.slice(i, k);
    if (c === '"' || c === "'" || c === '`') {
      for (k++; k < text.length && text[k] !== c; k++) if (text[k] === '\\') k++;
    } else if ('([{'.includes(c)) k = closes(text, k);
    else if (')]}'.includes(c)) return text.slice(i, k);
    if (c.trim()) last = c;
  }
  return text.slice(i);
}
const split = (args: string): string[] => {
  const out: string[] = [];
  for (let i = 0; i < args.length; ) {
    const one = upTo(args, i, ',');
    out.push(one.trim());
    i += one.length + 1;
  }
  return out;
};

const HERE = /__dirname|process\.cwd\(\)|import\.meta\.dir(?:name)?\b/;
// The file itself, whose own name one .. takes away.
const THIS_FILE = /__filename|import\.meta\.url/;
const MAX_PATH = 300;
// Reads the relative paths an expression in text can come to, through the names it uses. Each name is read once.
function pathReader(text: string, budget: Budget): (expr: string) => string[] {
  spend(budget, text.length);
  const starts = new Map<string, number>();
  for (const m of text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)[^=;\n\w$][^=;\n]{0,200}=(?!=)|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)=(?!=)/g)) {
    const id = (m[1] ?? m[2])!;
    if (!starts.has(id)) starts.set(id, m.index + m[0].length);
  }
  const inits = new Map<string, string | undefined>();
  const named = (id: string): string | undefined => {
    if (inits.has(id)) return inits.get(id);
    const at = starts.get(id);
    const init = at === undefined ? undefined : upTo(text, at, ';\n');
    spend(budget, init?.length ?? 0);
    inits.set(id, init?.trim());
    return inits.get(id);
  };
  // Nothing for a name while it is being read, as one that names itself.
  const places = new Map<string, string[] | undefined>();
  const paths = new Map<string, string[]>();
  const place = (arg: string, depth: number): string[] | undefined => {
    spend(budget, arg.length);
    if (depth > 50) throw new TooLong();
    const literal = /^(['"`])((?:(?!\1)[^\\\n])*)\1$/.exec(arg)?.[2];
    if (literal !== undefined) return literal.includes('${') || literal.length > MAX_PATH ? undefined : [literal];
    if (/^[A-Za-z_$][\w$]*$/.test(arg) && arg !== '__dirname' && arg !== '__filename') {
      if (places.has(arg)) return places.get(arg);
      places.set(arg, undefined);
      const init = named(arg);
      const p = init === undefined ? undefined : place(init, depth + 1);
      places.set(arg, p);
      return p;
    }
    const call = /^(?:[\w$]+\.)?(?:join|resolve)\s*\(/.exec(arg);
    if (call && closes(arg, call[0].length - 1) === arg.length - 1) return joined(arg.slice(call[0].length, -1), depth + 1);
    if (/['"`]/.test(arg)) return undefined;
    if (THIS_FILE.test(arg)) return [/\bdirname\s*\(/.test(arg) ? '.' : 'this-file'];
    return HERE.test(arg) ? ['.'] : undefined;
  };
  const joined = (args: string, depth: number): string[] | undefined => {
    let all = [''];
    for (const a of split(args).filter(Boolean)) {
      const p = place(a, depth);
      if (!p?.length || all.length * p.length > 50) return undefined;
      spend(budget, all.length * p.length * MAX_PATH);
      all = all.flatMap((x) => p.map((y) => posix.join(x, y)));
      if (all.some((x) => x.length > MAX_PATH)) return undefined;
    }
    return all;
  };
  const read = (expr: string, depth: number): string[] => {
    spend(budget, expr.length);
    if (depth > 50) throw new TooLong();
    const out = new Set<string>();
    let rest = '';
    let from = 0;
    const calls = /\b(?:join|resolve|URL)\s*\(/g;
    for (let m; (m = calls.exec(expr)); ) {
      const open = m.index + m[0].length - 1;
      const end = closes(expr, open);
      const args = expr.slice(open + 1, end);
      const url = m[0].startsWith('URL');
      for (const p of (url ? (/import\.meta\.url/.test(args) ? place(split(args)[0] ?? '', depth) : undefined) : joined(args, depth)) ?? []) out.add(p);
      rest += `${expr.slice(from, m.index)} `;
      calls.lastIndex = from = end + 1;
    }
    rest += expr.slice(from);
    const whole = rest;
    rest = whole.replace(/(['"`])((?:(?!\1)[^\\\n])*)\1/g, (_all, _q: string, s: string, i: number) => {
      const after = s.replace(/^\$\{(?:__dirname|process\.cwd\(\)|import\.meta\.dir(?:name)?)\}\/?/, '');
      if (s.length <= MAX_PATH && !after.includes('${')) out.add(after !== s || /(?:__dirname|process\.cwd\(\))\s?\+\s?$/.test(whole.slice(Math.max(0, i - 40), i)) ? after.replace(/^\/+/, '') : after);
      return ' ';
    });
    for (const id of new Set([...rest.matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*(?!\s*:)/g)].map((m) => m[0]))) {
      if (!paths.has(id)) {
        paths.set(id, []);
        const init = named(id);
        if (init !== undefined) paths.set(id, read(init, depth + 1));
      }
      for (const p of paths.get(id)!) out.add(p);
      spend(budget, paths.get(id)!.length);
    }
    // More than one could look through by hand says nothing for certain.
    if (out.size > 200) throw new TooLong();
    return [...out];
  };
  return (expr) => read(expr, 0);
}

const SERVES = "(?:serve-static|koa-static|sirv|@fastify/static|fastify-static|@hono/node-server/serve-static|hono/(?:bun|deno)|@nestjs/serve-static|@elysiajs/static)";
const IMPORTS = new RegExp(`(?:\\bimport\\s+([^;'"()]{1,500}?)\\s+from\\s*|\\b(?:const|let|var)\\s+([^=;]{1,500}?)\\s*=\\s*require\\(\\s*)['"]${SERVES}['"]\\s*\\)?(?:\\.\\w+)?`, 'g');
// production: the file asks for the mode, so the folder may be served in production alone.
// unread: reading it took too long, so it may serve any folder.
export type ServedFolders = { folders: { dir: string; production: boolean }[]; unsure: boolean; unread?: true };

// The folders the code of the app in dir serves as files. unsure: it also serves one that could not be read.
export const servedFolders = (repo: Files, dir: string, sources: string[]): ServedFolders => within((b) => foldersServed(repo, dir, sources, b), { folders: [], unsure: false, unread: true });
function foldersServed(repo: Files, dir: string, sources: string[], budget: Budget): ServedFolders {
  const found = new Map<string, { dir: string; production: boolean }>();
  let unsure = false;
  for (const f of sources) {
    const raw = repo.read(f);
    if (!raw || !/static|sirv/i.test(raw)) continue;
    if (raw.length > MAX_FILE) throw new TooLong();
    spend(budget, raw.length);
    // Runs of spaces are made one, so that no pattern below goes over them again and again.
    let text = uncommented(raw).replace(/[^\S\n]+/g, ' ').replace(/(?: ?\n)+ ?/g, '\n');
    const names = new Set<string>();
    text = text.replace(IMPORTS, (_all, a?: string, b?: string) => {
      for (const part of (a ?? b)!.replace(/[{}*]/g, ',').split(',')) {
        const name = /([\w$]+)\s*$/.exec(part.replace(/:/, ' as '))?.[1];
        if (name) names.add(name);
      }
      return ' ';
    });
    const calls = [
      ...(/['"]express['"]/.test(raw) ? ['(?<![\\w$])\\w+\\.static\\s*(?=\\()'] : []),
      ...[...names].map((n) => `(?<![\\w$.])${n.replace(/\$/g, '\\$')}(?:\\.forRoot)?\\s*(?=[(,])`),
      `\\b(?:import|require)\\(\\s*['"]${SERVES}['"]\\s*\\)(?:\\.\\w+)?\\s*(?=[(,])`,
    ];
    const paths = pathReader(text, budget);
    const production = /\bNODE_ENV\b|\bisProd/i.test(text);
    const places = [dirOf(f), dir, '', at(dir, `dist/${posix.relative(dir || '.', dirOf(f) || '.')}`)];
    for (const call of calls) {
      spend(budget, text.length);
      for (const m of text.matchAll(new RegExp(call, 'g'))) {
        const i = m.index + m[0].length;
        const arg = text[i] === '(' ? text.slice(i + 1, closes(text, i)) : upTo(text, i + 1, '');
        const named = paths(arg).map((p) => p.replace(/(?:^|\/)index\.html$/, '')).filter((p) => p && !p.startsWith('/'));
        if (!named.length) unsure = true;
        spend(budget, named.length * places.length * 100);
        for (const p of named) for (const d of places) {
          const folder = fromTop(d, p);
          if (folder !== undefined) found.set(`${folder}\n${production}`, { dir: folder, production });
        }
      }
    }
  }
  return { folders: [...found.values()], unsure };
}

function config(repo: Files, dir: string, name: string): string {
  const text = ['ts', 'mts', 'js', 'mjs', 'cjs', 'cts'].map((x) => repo.read(at(dir, `${name}.config.${x}`)) ?? '').join('\n');
  if (text.length > MAX_FILE) throw new TooLong();
  return uncommented(text);
}
// Its build's text with that of the scripts it names.
const buildText = (scripts: Scripts) => {
  const build = scripts.build ?? '';
  if (build.length > MAX_SCRIPT) return '';
  const text = [build, scripts.postbuild ?? '', ...new Set(build.split(/[\s;&|]+/).filter((w) => w !== 'build' && Object.hasOwn(scripts, w)).map((w) => scripts[w]!))].join('\n');
  return text.length > MAX_SCRIPT ? '' : text;
};

// The folders, from the top, in which an app's build script leaves the files of a page, the real one first; none when
// it builds a server, or something Trimates cannot read.
export const pagesBuilt = (repo: Files, dir: string, scripts: Scripts, deps: ReadonlySet<string>): string[] => within((b) => foldersBuilt(repo, dir, scripts, deps, b), []);
function foldersBuilt(repo: Files, dir: string, scripts: Scripts, deps: ReadonlySet<string>, budget: Budget): string[] {
  const text = buildText(scripts);
  const own = (re: RegExp) => repo.files.some((f) => (!dir || f.startsWith(`${dir}/`)) && re.test(dir ? f.slice(dir.length + 1) : f));
  const among = (...folders: string[]) => folders.flatMap((f) => fromTop(dir, f) ?? []);
  // A folder set in the command or the config, or else the tool's own.
  const set = (conf: string, key: string, flag: RegExp, usual: string): string[] => {
    const said = flag.exec(text)?.[1];
    if (said !== undefined) return among(said);
    const m = new RegExp(`\\b${key}\\s*:`).exec(conf);
    if (!m) return among(usual);
    const paths = pathReader(conf, budget)(upTo(conf, m.index + m[0].length, ','));
    return paths.length === 1 ? among(paths[0]!) : [];
  };
  const OUT = /--out-?[dD]ir[=\s]+([\w./@-]+)/;
  if (/\bnux(?:t|i)\s+generate\b/.test(text)) {
    const conf = config(repo, dir, 'nuxt');
    if (/\bbuildDir\s*:|\boutput\s*:\s*\{[^}]*\bdir\s*:/.test(conf) || own(/^(?:src\/)?server\/.+\.[cm]?[jt]s$/)) return [];
    return /\bpublicDir\s*:/.test(conf) ? set(conf, 'publicDir', /(?!)/, '') : among('.output/public', 'dist');
  }
  if (/\bnext\s+build\b/.test(text)) {
    const conf = config(repo, dir, 'next');
    return /\boutput\s*:\s*['"`]export['"`]/.test(conf) && !/\bdistDir\b/.test(conf) ? among('out') : [];
  }
  if (/\bastro\s+build\b/.test(text)) {
    const conf = config(repo, dir, 'astro');
    return /\boutput\s*:\s*['"`](?:server|hybrid)['"`]|\badapter\s*:/.test(conf) ? [] : set(conf, 'outDir', OUT, 'dist');
  }
  if (/\breact-scripts\s+build\b/.test(text)) return /\bBUILD_PATH\b/.test(text) ? [] : among('build');
  if (/\bvue-cli-service\s+build\b/.test(text)) return set(config(repo, dir, 'vue'), 'outputDir', /--dest[=\s]+([\w./@-]+)/, 'dist');
  if (/\bng\s+build\b/.test(text)) {
    const said = [...(repo.read(at(dir, 'angular.json')) ?? '').slice(0, MAX_FILE).matchAll(/"outputPath"\s*:\s*"([^"]+)"/g)].map((m) => m[1]!);
    return said.length === 1 && !deps.has('@angular/ssr') ? among(said[0]!, `${said[0]!}/browser`) : [];
  }
  if (/\bvite\s+build\b/.test(text)) {
    const conf = config(repo, dir, 'vite');
    if (deps.has('@sveltejs/kit')) return /adapter-static/.test(config(repo, dir, 'svelte')) && !/\bpages\s*:/.test(config(repo, dir, 'svelte')) ? among('build') : [];
    const serves = ['@react-router/dev', '@remix-run/dev', '@tanstack/react-start', '@tanstack/solid-start', '@tanstack/start', '@solidjs/start', 'solid-start', '@builder.io/qwik-city', '@qwik.dev/router', 'vike', 'vite-plugin-ssr'];
    if (serves.some((d) => deps.has(d)) || /--ssr\b/.test(text) || /\broot\s*:|@cloudflare\/vite-plugin|\bssr\s*:|\blib\s*:/.test(conf)) return [];
    return set(conf, 'outDir', OUT, 'dist');
  }
  return [];
}

// The folders a build script copies whole, each with where it may come to lie. A script that changes folder first is not read.
export function copiesIn(dir: string, scripts: Scripts): { from: string; to: string[] }[] {
  const text = buildText(scripts);
  if (/(?:^|[\s;&|])(?:cd|pushd)\s/.test(text)) return [];
  return [...text.matchAll(/(?:^|[\s;&|])cp\s+-\w*[rRa]\w*\s+(['"]?)([^\s'";&|]+)\1\s+(['"]?)([^\s'";&|]+)\3(?=\s*(?:$|[;&|\n]))/g)].flatMap((m) => {
    const from = fromTop(dir, m[2]!.replace(/\/(?:\*|\.)?$/, ''));
    const to = fromTop(dir, m[4]!);
    return from === undefined || to === undefined ? [] : [{ from, to: /\/[*.]$/.test(m[2]!) ? [to] : [to, `${to}/${posix.basename(from)}`] }];
  });
}
