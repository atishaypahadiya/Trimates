import { posix } from 'node:path';

// Which folder a server of the project serves and which folder an app's build writes, read from the project's files.
// Where either cannot be read for certain nothing is said, and the two stay apps of their own.
type Files = { files: string[]; read: (rel: string) => string | undefined };
type Scripts = Record<string, string>;

// What is commented out does nothing.
export const uncommented = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`\\])\/\/.*$/gm, '$1');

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
  for (let k = i; k < text.length; k++) {
    const c = text[k]!;
    // A line that goes on, by its end or by how the next begins, does not end there.
    const goesOn = c === '\n' && (/(?:^|[=?:&|+,])\s*$/.test(text.slice(i, k)) || /^\s*[.?:&|+]/.test(text.slice(k + 1, k + 200)));
    if (ends.includes(c) && !goesOn) return text.slice(i, k);
    if (c === '"' || c === "'" || c === '`') {
      for (k++; k < text.length && text[k] !== c; k++) if (text[k] === '\\') k++;
    } else if ('([{'.includes(c)) k = closes(text, k);
    else if (')]}'.includes(c)) return text.slice(i, k);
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
// The relative paths an expression can come to, through the names it uses.
function pathsIn(text: string, expr: string, depth = 0): string[] {
  const out: string[] = [];
  const named = (id: string): string | undefined => {
    const m = new RegExp(`\\b(?:const|let|var)\\s+${id.replace(/\$/g, '\\$')}\\b[^=;\\n]*=(?!=)`).exec(text);
    return m ? upTo(text, m.index + m[0].length, ';\n').trim() : undefined;
  };
  const place = (arg: string): string[] | undefined => {
    const literal = /^(['"`])((?:(?!\1)[^\\\n])*)\1$/.exec(arg)?.[2];
    if (literal !== undefined) return literal.includes('${') ? undefined : [literal];
    if (/^[A-Za-z_$][\w$]*$/.test(arg) && arg !== '__dirname' && arg !== '__filename') {
      const init = depth < 4 ? named(arg) : undefined;
      return init === undefined ? undefined : place(init);
    }
    const call = /^(?:[\w$]+\.)?(?:join|resolve)\s*\(/.exec(arg);
    if (call && closes(arg, call[0].length - 1) === arg.length - 1) return joined(arg.slice(call[0].length, -1));
    if (/['"`]/.test(arg)) return undefined;
    if (THIS_FILE.test(arg)) return [/\bdirname\s*\(/.test(arg) ? '.' : 'this-file'];
    return HERE.test(arg) ? ['.'] : undefined;
  };
  const joined = (args: string): string[] | undefined => {
    let all = [''];
    for (const a of split(args).filter(Boolean)) {
      const p = place(a);
      if (!p?.length) return undefined;
      all = all.flatMap((x) => p.map((y) => posix.join(x, y))).slice(0, 20);
    }
    return all;
  };
  let rest = expr;
  for (let m; (m = /\b(?:join|resolve|URL)\s*\(/.exec(rest)); ) {
    const open = m.index + m[0].length - 1;
    const end = closes(rest, open);
    const args = rest.slice(open + 1, end);
    const url = m[0].startsWith('URL');
    out.push(...((url ? (/import\.meta\.url/.test(args) ? place(split(args)[0]!) : undefined) : joined(args)) ?? []));
    rest = `${rest.slice(0, m.index)} ${rest.slice(end + 1)}`;
  }
  rest = rest.replace(/(['"`])((?:(?!\1)[^\\\n])*)\1/g, (_all, _q: string, s: string, i: number) => {
    const after = s.replace(/^\$\{(?:__dirname|process\.cwd\(\)|import\.meta\.dir(?:name)?)\}\/?/, '');
    if (!after.includes('${')) out.push(after !== s || /(?:__dirname|process\.cwd\(\))\s*\+\s*$/.test(rest.slice(0, i)) ? after.replace(/^\/+/, '') : after);
    return ' ';
  });
  if (depth < 4)
    for (const id of new Set([...rest.matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*(?!\s*:)/g)].map((m) => m[0]))) {
      const init = named(id);
      if (init !== undefined) out.push(...pathsIn(text, init, depth + 1));
    }
  return [...new Set(out)].slice(0, 50);
}

const SERVES = "(?:serve-static|koa-static|sirv|@fastify/static|fastify-static|@hono/node-server/serve-static|hono/(?:bun|deno)|@nestjs/serve-static|@elysiajs/static)";
const IMPORTS = new RegExp(`(?:\\bimport\\s+([^;'"()]+?)\\s+from\\s*|\\b(?:const|let|var)\\s+([^=;]+?)\\s*=\\s*require\\(\\s*)['"]${SERVES}['"]\\s*\\)?(?:\\.\\w+)?`, 'g');
// production: the file asks for the mode, so the folder may be served in production alone.
export type ServedFolders = { folders: { dir: string; production: boolean }[]; unsure: boolean };

// The folders the code of the app in dir serves as files. unsure: it also serves one that could not be read.
export function servedFolders(repo: Files, dir: string, sources: string[]): ServedFolders {
  const out: ServedFolders = { folders: [], unsure: false };
  for (const f of sources) {
    const raw = repo.read(f);
    if (!raw || raw.length > 512 * 1024 || !/static|sirv/i.test(raw)) continue;
    let text = uncommented(raw);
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
    const production = /\bNODE_ENV\b|\bisProd/i.test(text);
    const places = [dirOf(f), dir, '', at(dir, `dist/${posix.relative(dir || '.', dirOf(f) || '.')}`)];
    for (const call of calls)
      for (const m of text.matchAll(new RegExp(call, 'g'))) {
        const i = m.index + m[0].length;
        const arg = text[i] === '(' ? text.slice(i + 1, closes(text, i)) : upTo(text, i + 1, '');
        const paths = pathsIn(text, arg).map((p) => p.replace(/(?:^|\/)index\.html$/, '')).filter((p) => p && p !== '/' && !p.startsWith('/'));
        if (!paths.length) out.unsure = true;
        for (const p of paths) for (const d of places) {
          const folder = fromTop(d, p);
          if (folder !== undefined && !out.folders.some((x) => x.dir === folder && x.production === production)) out.folders.push({ dir: folder, production });
        }
      }
  }
  return out;
}

const config = (repo: Files, dir: string, name: string) => uncommented(['ts', 'mts', 'js', 'mjs', 'cjs', 'cts'].map((x) => repo.read(at(dir, `${name}.config.${x}`)) ?? '').join('\n'));
// Its build's text with that of the scripts it names.
const buildText = (scripts: Scripts) => {
  const build = scripts.build ?? '';
  return [build, scripts.postbuild ?? '', ...build.split(/[\s;&|]+/).filter((w) => w !== 'build' && Object.hasOwn(scripts, w)).map((w) => scripts[w]!)].join('\n');
};

// The folders, from the top, in which an app's build script leaves the files of a page, the real one first; none when
// it builds a server, or something Trimates cannot read.
export function pagesBuilt(repo: Files, dir: string, scripts: Scripts, deps: ReadonlySet<string>): string[] {
  const text = buildText(scripts);
  const own = (re: RegExp) => repo.files.some((f) => (!dir || f.startsWith(`${dir}/`)) && re.test(dir ? f.slice(dir.length + 1) : f));
  const among = (...folders: string[]) => folders.flatMap((f) => fromTop(dir, f) ?? []);
  // A folder set in the command or the config, or else the tool's own.
  const set = (conf: string, key: string, flag: RegExp, usual: string): string[] => {
    const said = flag.exec(text)?.[1];
    if (said !== undefined) return among(said);
    const m = new RegExp(`\\b${key}\\s*:`).exec(conf);
    if (!m) return among(usual);
    const paths = pathsIn(conf, upTo(conf, m.index + m[0].length, ','));
    return paths.length === 1 ? among(paths[0]!) : [];
  };
  const OUT = /--out-?[dD]ir[=\s]+([\w./@-]+)/;
  if (/\bnux(?:t|i)\s+generate\b/.test(text)) return /\bpublicDir\b|\bbuildDir\b/.test(config(repo, dir, 'nuxt')) || own(/^(?:src\/)?server\/.+\.[cm]?[jt]s$/) ? [] : among('.output/public', 'dist');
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
    const said = [...(repo.read(at(dir, 'angular.json')) ?? '').matchAll(/"outputPath"\s*:\s*"([^"]+)"/g)].map((m) => m[1]!);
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
