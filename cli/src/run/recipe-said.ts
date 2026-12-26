import { posix } from 'node:path';

// The commands and settings a line of a project's own file says, read as the tool that runs that file reads it.
// Anything read here only in part, such as a quote that never closes, says nothing: a piece of a command is another
// command.

// from and to are the lines it is on, and first the line its whole instruction starts on. cd: the folder the line
// itself moves to before it.
export type Said = { run: string; first: number; from: number; to: number; cd?: string };
export type SaidKind = 'package' | 'docker' | 'compose' | 'ci' | 'readme' | 'procfile';

// Text put together from more than one line, with the line each character came from.
type Joined = { text: string; at: number[] };

const MAX_LINE = 2000;
const MAX_LINES = 5000;
export const linesOf = (text: string) => text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
// The repository writes these files, and the cost of reading one grows faster than its lines and their length.
const readable = (text: string) => linesOf(text).slice(0, MAX_LINES).map((l) => (l.length > MAX_LINE ? '' : l));
const on = (text: string, line: number): Joined => ({ text, at: Array.from({ length: text.length }, () => line) });
const from = (j: Joined, start: number): Joined => ({ text: j.text.slice(start), at: j.at.slice(start) });
const indent = (l: string) => l.length - l.trimStart().length;
const blank = (l: string) => /^\s*(?:#|$)/.test(l);

export function saidKind(file: string): SaidKind | undefined {
  const name = posix.basename(file);
  if (name === 'package.json') return 'package';
  if (/^(?:Dockerfile|Containerfile)(?:[._-].*)?$|\.Dockerfile$/i.test(name)) return 'docker';
  if (/^(?:docker-)?compose(?:[._-].*)?\.ya?ml$/.test(name)) return 'compose';
  if (/^(?:\.github\/(?:workflows\/[^/]+|actions\/.+\/action)|\.circleci\/config|\.gitlab-ci|azure-pipelines)\.ya?ml$/.test(file)) return 'ci';
  if (/^README(?:[._-].*)?$/i.test(name)) return 'readme';
  return name === 'Procfile' ? 'procfile' : undefined;
}

export type Scanned = { whole: string; commented: boolean; parts: { text: string; from: number; to: number }[] };

// One shell line, its spaces outside quotes made single and its comment dropped. parts: what stands between its &&,
// and none where another operator, or a command inside a quote, could make a part mean something else alone.
export function scan(text: string): Scanned | undefined {
  let out = '';
  const at: number[] = [];
  let quote = '';
  let gap = false;
  let depth = 0;
  let split = true;
  let commented = false;
  const cuts: number[] = [];
  const put = (s: string, i: number) => {
    if (gap && out) {
      out += ' ';
      at.push(i);
    }
    gap = false;
    for (let k = 0; k < s.length; k++) at.push(i + k);
    out += s;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const next = text[i + 1];
    if (quote === "'") {
      put(c, i);
      if (c === quote) quote = '';
    } else if (c === '\\') {
      if (next === undefined) return undefined;
      put(c + next, i++);
    } else if (quote) {
      if (c === '`' || (c === '$' && next === '(')) split = false;
      put(c, i);
      if (c === quote) quote = '';
    } else if (c === ' ' || c === '\t') gap = true;
    else if (c === '#' && (!out || gap || ';&|()'.includes(out.at(-1)!))) {
      commented = true;
      break;
    } else if (c === '<' && next === '<') return undefined;
    else {
      const redirect = c === '&' && ('<>'.includes(out.at(-1) ?? ' ') || next === '>');
      if (c === '"' || c === "'" || c === '`') {
        quote = c;
        if (c === "'" && out.endsWith('$') && !gap) split = false;
      } else if (c === '(') depth++;
      else if (c === ')' && --depth < 0) return undefined;
      else if (depth === 0 && (c === '&' || c === '|') && next === c) {
        put(c + c, i++);
        if (c === '&') cuts.push(out.length);
        else split = false;
        continue;
      } else if (depth === 0 && (c === ';' || c === '\n' || (c === '&' && !redirect))) split = false;
      put(c, i);
    }
  }
  if (quote || depth || !out) return undefined;
  const parts: Scanned['parts'] = [];
  if (split && cuts.length) {
    let start = 0;
    for (const end of [...cuts, out.length + 2]) {
      const piece = out.slice(start, end - 2);
      const lead = indent(piece);
      const t = piece.trim();
      if (t) parts.push({ text: t, from: at[start + lead]!, to: at[start + lead + t.length - 1]! });
      start = end;
    }
  }
  return { whole: out, commented, parts };
}

function commandsIn(j: Joined, cd?: string, first = j.at[0]!): Said[] {
  const s = scan(j.text);
  if (!s) return [];
  const out: Said[] = [{ run: s.whole, first, from: j.at[0]!, to: j.at.at(-1)!, ...(cd !== undefined ? { cd } : {}) }];
  let where = cd;
  for (const p of s.parts) {
    const to = /^cd (["']?)([\w./@-]+)\1$/.exec(p.text)?.[2];
    if (to !== undefined && !to.startsWith('/') && !to.startsWith('-')) {
      where = posix.join(where ?? '', to);
      continue;
    }
    // Moved to a folder that cannot be told: what follows runs in no folder that can be checked.
    if (/^(?:cd|pushd|popd)(?: |$)/.test(p.text)) break;
    out.push({ run: p.text, first, from: j.at[p.from]!, to: j.at[p.to]!, ...(where !== undefined ? { cd: where } : {}) });
  }
  return out;
}

const shellWord = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
const isWords = (x: unknown): x is string[] => Array.isArray(x) && x.length > 0 && x.every((w) => typeof w === 'string');

function wordsIn(text: string): string[] | undefined {
  try {
    const x = JSON.parse(text) as unknown;
    return isWords(x) ? x : undefined;
  } catch {
    return undefined;
  }
}

// A command longer than this is refused wherever it is named, so a longer list is not put together.
const MAX_ARGV = 1000;
// The words of one list, each on a line from first to last: any of those lines says the whole of it.
function argvSays(words: string[], line: number, last = line): Said[] {
  if (words.length > MAX_ARGV || words.reduce((n, w) => n + w.length + 1, 0) > MAX_ARGV) return [];
  const inner = words.length === 3 && /^(?:\/bin\/)?(?:ba)?sh$/.test(words[0]!) && /^-l?c$/.test(words[1]!) ? commandsIn(on(words[2]!, line)) : [];
  return [...commandsIn(on(words.map(shellWord).join(' '), line)), ...inner].map((s) => ({ ...s, to: last }));
}

// Lines, each put together with those a backslash at its end carries it on to. A Dockerfile's comments and blank
// lines inside an instruction are no part of it, where a shell would end the command at them.
function carriedOn(lines: string[], start: number, end: number, docker = false): Joined[] {
  const out: Joined[] = [];
  let cur: Joined | undefined;
  for (let i = start; i < end; i++) {
    const raw = docker ? lines[i]!.trimEnd() : lines[i]!;
    if ((docker || !cur) && blank(raw)) continue;
    const more = /\\*$/.exec(raw)![0].length % 2 === 1;
    const body = more ? raw.slice(0, -1) : raw;
    cur ??= { text: '', at: [] };
    cur.text += body;
    for (let k = 0; k < body.length; k++) cur.at.push(i + 1);
    if (!more) {
      if (cur.text.trim()) out.push(cur);
      cur = undefined;
    }
  }
  return out;
}

type Instruction = { word: string; first: number; rest: Joined };
function instructionsIn(text: string): Instruction[] {
  const lines = readable(text);
  return carriedOn(lines, 0, lines.length, true).flatMap((j) => {
    const m = /^\s*([A-Za-z]+)\s+(?=\S)/.exec(j.text);
    return m ? [{ word: m[1]!.toUpperCase(), first: j.at[0]!, rest: from(j, m[0].length) }] : [];
  });
}

function dockerSays(text: string): Said[] {
  const out: Said[] = [];
  let entry: { words: string[]; line: number } | undefined;
  for (const { word, first, rest } of instructionsIn(text)) {
    if (word === 'FROM') entry = undefined;
    if (word !== 'RUN' && word !== 'CMD' && word !== 'ENTRYPOINT') continue;
    const body = word === 'RUN' ? from(rest, /^(?:--[\w-]+=\S+\s+)*/.exec(rest.text)![0].length) : rest;
    if (!body.text.trim()) continue;
    const words = body.text.startsWith('[') ? wordsIn(body.text) : undefined;
    if (!words) {
      out.push(...commandsIn(body, undefined, first));
      continue;
    }
    const line = body.at[0]!;
    out.push(...argvSays(words, line));
    if (word === 'ENTRYPOINT') entry = { words, line };
    // Docker runs the two as one command.
    if (word === 'CMD' && entry) for (const l of [entry.line, line]) out.push(...argvSays([...entry.words, ...words], l));
  }
  return out;
}

// A YAML value on one line, as its text; nothing for one that goes on, or that is more than text.
function scalar(raw: string): string | undefined {
  const v = raw.trim();
  if (v.startsWith('"')) {
    const m = /^("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/.exec(v);
    try {
      return m ? (JSON.parse(m[1]!) as string) : undefined;
    } catch {
      return undefined;
    }
  }
  if (v.startsWith("'")) return /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(v)?.[1]?.replace(/''/g, "'");
  if (/^[[{&*!|>%@`#]/.test(v)) return undefined;
  return v.replace(/\s#.*$/, '').trim() || undefined;
}

const BLOCK = /^([|>])[-+\d]*\s*(?:#.*)?$/;
const YAML_KEY = /^(\s*(?:-\s+)*)(["']?)([\w.-]+)\2\s*:(?:\s+(.*))?$/;

function yamlSays(text: string, keys: ReadonlySet<string>, argv: boolean): Said[] {
  const lines = readable(text);
  const out: Said[] = [];
  const endOf = (start: number, col: number) => {
    let end = start;
    while (end < lines.length && (!lines[end]!.trim() || indent(lines[end]!) > col)) end++;
    return end;
  };
  const block = (style: string, start: number, end: number, cd?: string) => {
    if (style === '|') return carriedOn(lines, start, end).flatMap((j) => commandsIn(j, cd));
    const j: Joined = { text: '', at: [] };
    for (let i = start; i < end; i++) {
      const t = `${lines[i]!.trim()} `;
      j.text += t;
      for (let k = 0; k < t.length; k++) j.at.push(i + 1);
    }
    return j.text.trim() ? commandsIn(j, cd) : [];
  };
  // Each line that gives a folder, read once: a step is walked for each command in it, and a hostile one is long.
  const folders = new Map<number, { col: number; dir: string }>();
  const indents = lines.map(indent);
  lines.forEach((l, j) => {
    const m = l.includes('working-directory') ? YAML_KEY.exec(l) : null;
    const dir = m?.[3] === 'working-directory' ? scalar(m[4] ?? '') : undefined;
    if (dir !== undefined) folders.set(j, { col: m![1]!.length, dir });
  });
  const depths = new Set([...folders.values()].map((f) => f.col));
  // The folder a workflow's step says it runs in, wherever in the step it says so.
  const folderOf = (i: number, col: number) => {
    if (!depths.has(col)) return undefined;
    const said = (j: number) => (folders.get(j)?.col === col ? folders.get(j)!.dir : undefined);
    for (let j = i; j >= 0 && (indents[j]! >= col || j === i || !lines[j]!.trim() || /^\s*-/.test(lines[j]!)); j--) {
      const d = said(j);
      if (d !== undefined) return d;
      if (indents[j]! < col && /^\s*-\s/.test(lines[j]!)) break;
    }
    for (let j = i + 1; j < lines.length && (indents[j]! >= col || !lines[j]!.trim()); j++) {
      const d = said(j);
      if (d !== undefined) return d;
    }
    return undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const m = blank(lines[i]!) ? null : YAML_KEY.exec(lines[i]!);
    if (!m) continue;
    const col = m[1]!.length;
    const rest = (m[4] ?? '').trim();
    const wanted = keys.has(m[3]!);
    const style = BLOCK.exec(rest)?.[1];
    if (style) {
      const end = endOf(i + 1, col);
      if (wanted) out.push(...block(style, i + 1, end, folderOf(i, col)));
      // Text under another key, such as a description, is no step however it reads.
      i = end - 1;
      continue;
    }
    if (!wanted) continue;
    if (!rest || rest.startsWith('#')) {
      const words: { text: string; line: number }[] = [];
      let whole = true;
      for (let j = i + 1; j < lines.length; j++) {
        if (blank(lines[j]!)) continue;
        const item = /^(\s*)-\s+(.*)$/.exec(lines[j]!);
        if (!item || item[1]!.length < (/-/.test(m[1]!) ? col : indent(lines[i]!))) break;
        const itemStyle = BLOCK.exec(item[2]!)?.[1];
        if (itemStyle && !argv) {
          const end = endOf(j + 1, item[1]!.length);
          out.push(...block(itemStyle, j + 1, end));
          j = end - 1;
          continue;
        }
        const t = scalar(item[2]!);
        if (t === undefined) whole = false;
        else words.push({ text: t, line: j + 1 });
      }
      if (!argv) for (const w of words) out.push(...commandsIn(on(w.text, w.line)));
      else if (words.length && whole) out.push(...argvSays(words.map((w) => w.text), i + 1, words.at(-1)!.line));
      continue;
    }
    if (rest.startsWith('[')) {
      const words = wordsIn(rest.replace(/\s+#.*$/, '')) ?? wordsIn(rest.replace(/'([^'"\\]*)'/g, '"$1"'));
      if (words) out.push(...(argv ? argvSays(words, i + 1) : words.flatMap((w) => commandsIn(on(w, i + 1)))));
      continue;
    }
    const next = lines.slice(i + 1, i + 20).find((l) => !blank(l));
    // A plain value the next line carries on: this line is only the start of the command.
    if (next !== undefined && indent(next) > col) continue;
    const t = scalar(rest);
    if (t !== undefined) out.push(...commandsIn(on(t, i + 1), folderOf(i, col)));
  }
  return out;
}

const SHELL_FENCE = /^(?:|sh|bash|shell|zsh|console|terminal|shell-session|shellsession|text|txt|dotenv|env)$/i;

// What a README shows as commands: its fenced blocks and its inline code. What an HTML comment holds is left out, as
// a reader of the page never sees it.
function shownCode(text: string): { blocks: Joined[]; inline: Joined[] } {
  const lines = readable(text);
  const blocks: Joined[] = [];
  const inline: Joined[] = [];
  let hidden = false;
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i]!;
    if (hidden) {
      const end = l.indexOf('-->');
      if (end < 0) continue;
      hidden = false;
      l = l.slice(end + 3);
    }
    const fence = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/.exec(l);
    if (fence) {
      const mark = fence[1]!;
      let end = i + 1;
      while (end < lines.length && !(lines[end]!.trim().startsWith(mark) && /^(?:`+|~+)$/.test(lines[end]!.trim()))) end++;
      if (end < lines.length && SHELL_FENCE.test(fence[2]!)) blocks.push(...carriedOn(lines, i + 1, end).map((j) => from(j, /^\s*(?:\$\s+)?/.exec(j.text)![0].length)));
      i = end;
      continue;
    }
    l = l.replace(/<!--.*?-->/g, ' ');
    const open = l.indexOf('<!--');
    if (open >= 0) {
      hidden = true;
      l = l.slice(0, open);
    }
    for (const m of l.matchAll(/(?<!`)`([^`]+)`(?!`)/g)) inline.push(on(m[1]!.trim().replace(/^\$\s+/, ''), i + 1));
  }
  return { blocks: blocks.filter((j) => j.text.trim()), inline: inline.filter((j) => j.text) };
}

const COMPOSE_KEYS = new Set(['command', 'entrypoint']);
const CI_KEYS = new Set(['run', 'command', 'script', 'before_script', 'bash']);

export function commandsSaid(kind: Exclude<SaidKind, 'package'>, text: string): Said[] {
  if (kind === 'docker') return dockerSays(text);
  if (kind === 'compose') return yamlSays(text, COMPOSE_KEYS, true);
  if (kind === 'ci') return yamlSays(text, CI_KEYS, false);
  if (kind === 'procfile') return readable(text).flatMap((l, i) => commandsIn(on(/^[\w-]+:\s*(.*)$/.exec(l)?.[1] ?? '', i + 1)));
  const { blocks, inline } = shownCode(text);
  return [...blocks, ...inline].flatMap((j) => commandsIn(j));
}

export type Script = { body: string; line: number };

// Each script of a package.json with the line its name is on; of a name written twice, the last, as npm reads it.
export function scriptsIn(text: string): Map<string, Script> | undefined {
  let bodies: Record<string, unknown>;
  try {
    const j = JSON.parse(text) as { scripts?: unknown } | null;
    if (!j || typeof j !== 'object' || Array.isArray(j)) return undefined;
    bodies = j.scripts && typeof j.scripts === 'object' && !Array.isArray(j.scripts) ? (j.scripts as Record<string, unknown>) : {};
  } catch {
    return undefined;
  }
  const at = new Map<string, number>();
  let line = 1;
  let depth = 0;
  let top = '';
  let last: { text: string; line: number } | undefined;
  for (const [t] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:,]|\n/g)) {
    if (t === '\n') line++;
    else if (t.startsWith('"')) last = { text: t, line };
    else {
      if (t === '{' || t === '[') depth++;
      else if (t === '}' || t === ']') depth--;
      else if (t === ':' && last) {
        const key = JSON.parse(last.text) as string;
        if (depth === 1) {
          top = key;
          if (key === 'scripts') at.clear();
        } else if (depth === 2 && top === 'scripts') at.set(key, last.line);
      }
      last = undefined;
    }
  }
  return new Map([...at].flatMap(([name, l]) => (Object.hasOwn(bodies, name) && typeof bodies[name] === 'string' ? [[name, { body: bodies[name], line: l }] as const] : [])));
}

export const scriptSays = (s: Script): Said[] => commandsIn(on(s.body, s.line));

const unquoted = (v: string) => {
  const t = v.trim();
  const q = /^(["'])(.*?)\1\s*(?:#.*)?$/.exec(t);
  return q ? q[2]! : t.replace(/(?:^|\s)#.*$/, '').trim();
};

// The value a line gives a setting, or nothing when that line gives it none.
export function settingSaid(kind: SaidKind | 'example', text: string, line: number, name: string): string | undefined {
  const l = readable(text)[line - 1];
  if (l === undefined || blank(l)) return undefined;
  const assigned = (s: string) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=(.*)$/.exec(s);
    return m?.[1] === name ? unquoted(m[2]!) : undefined;
  };
  if (kind === 'example') return assigned(l);
  if (kind === 'docker') {
    for (const { word, rest } of instructionsIn(text)) {
      if ((word !== 'ENV' && word !== 'ARG') || !rest.at.includes(line)) continue;
      const pairs = [...rest.text.matchAll(/([A-Za-z_]\w*)=("(?:[^"\\]|\\.)*"|'[^']*'|\S*)/g)];
      const pair = pairs.find((m) => m[1] === name && rest.at[m.index] === line);
      if (pair) return unquoted(pair[2]!);
      const spaced = word === 'ENV' && !pairs.length ? /^([A-Za-z_]\w*)\s+(.*)$/.exec(rest.text) : null;
      if (spaced?.[1] === name) return unquoted(spaced[2]!);
    }
    return undefined;
  }
  if (kind === 'compose' || kind === 'ci') {
    const m = YAML_KEY.exec(l);
    if (m && m[3] === name) return scalar(m[4] ?? '');
    const item = /^\s*-\s+(.*)$/.exec(l)?.[1];
    const own = item === undefined ? undefined : assigned(scalar(item) ?? '');
    if (own !== undefined) return own;
  }
  // Set before a command, or alone, where the file shows one: DB=mysql npm run dev.
  const shown = kind === 'package' ? [...(scriptsIn(text)?.values() ?? [])].flatMap(scriptSays) : commandsSaid(kind, text);
  for (const s of shown) {
    if (line < s.from || line > s.to) continue;
    const lead = /^(?:(?:export|env|cross-env) )?((?:[A-Za-z_]\w*=(?:"[^"$`\\]*"|'[^']*'|[^\s"'$`;&|]*)(?: |$))+)/.exec(s.run)?.[1];
    for (const m of (lead ?? '').matchAll(/([A-Za-z_]\w*)=("[^"]*"|'[^']*'|\S*)/g)) if (m[1] === name) return unquoted(m[2]!);
  }
  return undefined;
}
