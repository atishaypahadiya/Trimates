import { posix } from 'node:path';
import type { Entry, Place } from './board.js';
import type { Source } from './coverage.js';
import type { Reader } from './reader.js';

const SQL = /\.(?:sql|prisma)$/;
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html|css|sql|prisma)$/;
// How far from its line a report can still be speaking of the same few statements.
const NEAR = 15;
// Too common to tie two places together.
const COMMON = new Set('async await break case catch class const continue default delete else export extends false finally from function import into join limit null number order request reply response return select string switch table then this throw true type undefined update values void where while with'.split(' '));

// The same text with its comments blanked, each character in its place. Only a scan and no parse: someone who
// can write this app's code can mislead by its code too, so all it has to stop is prose that vouches for itself.
export function withoutComments(file: string, text: string): string {
  const line = file.endsWith('.sql') ? '--' : '//';
  const markup = /\.(?:vue|svelte|astro|html)$/.test(file);
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  let out = '';
  for (let i = 0; i < text.length; ) {
    const close = text.startsWith('/*', i) ? '*/' : markup && text.startsWith('<!--', i) ? '-->' : text.startsWith(line, i) ? '\n' : undefined;
    if (close) {
      const at = text.indexOf(close, i + 2);
      const end = at < 0 ? text.length : close === '\n' ? at : at + close.length;
      out += blank(text.slice(i, end));
      i = end;
      continue;
    }
    const quote = text[i]!;
    let end = i + 1;
    if (quote === '"' || quote === "'" || quote === '`') {
      while (end < text.length && text[end] !== quote && (quote === '`' || text[end] !== '\n')) end += text[end] === '\\' ? 2 : 1;
      end = Math.min(end + (text[end] === quote ? 1 : 0), text.length);
    }
    out += text.slice(i, end);
    i = end;
  }
  // A quote inside a regular expression throws the scan off, so a line that opens as a comment is one regardless.
  return out.split('\n').map((l) => (l.trimStart().startsWith(line) ? blank(l) : l)).join('\n');
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function quotesCode(p: Place, lines: string[]): boolean {
  if (!CODE.test(p.file)) return false;
  const start = lines.slice(0, p.from - 1).join('\n').length + (p.from > 1 ? 1 : 0);
  const said = lines.slice(p.from - 1, p.to).join('\n');
  const code = withoutComments(p.file, lines.join('\n')).slice(start, start + said.length);
  return [...said.matchAll(new RegExp(p.quote.trim().split(/\s+/).map(escaped).join('\\s+'), 'g'))].some((m) => /\w/.test(code.slice(m.index, m.index + m[0].length)));
}

const bare = (file: string) => file.replace(/\.[^./]+$/, '').replace(/\/index$/, '');

function importsOf(from: Source, files: Source[]): string[] {
  const named = [...from.lines.join('\n').matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"]([^'"\n]+)['"]/g)].map((m) => m[1]!);
  return named.flatMap((name) => {
    const near = name.startsWith('.') ? bare(posix.join(posix.dirname(from.file), name)) : undefined;
    const alias = /^[@~]\/(.+)$/.exec(name)?.[1];
    return files.filter((f) => (near !== undefined ? bare(f.file) === near : alias !== undefined && `/${bare(f.file)}`.endsWith(`/${bare(alias)}`))).map((f) => f.file);
  });
}

// Whether one file reaches the other by its imports, through as many files as it takes.
function reaches(from: string, to: string, files: Source[]): boolean {
  const seen = new Set([from]);
  for (const at of seen) {
    if (at === to) return true;
    const source = files.find((f) => f.file === at);
    for (const next of source ? importsOf(source, files) : []) seen.add(next);
  }
  return false;
}

const names = (text: string) => new Set((text.toLowerCase().match(/[a-z_$][\w$]{3,}/g) ?? []).filter((n) => !COMMON.has(n)));

function tied(p: Place, lines: string[], at: { file: string; line: number }, reported: string[], files: Source[]): boolean {
  if (p.file === at.file && p.from <= at.line + NEAR && p.to >= at.line - NEAR) return true;
  if (p.file !== at.file && (reaches(at.file, p.file, files) || reaches(p.file, at.file, files))) return true;
  if (p.file !== at.file && !SQL.test(p.file) && !SQL.test(at.file)) return false;
  const around = names(reported.slice(Math.max(0, at.line - 1 - NEAR), at.line + NEAR).join('\n'));
  return [...names(lines.slice(p.from - 1, p.to).join('\n'))].some((n) => around.has(n));
}

// Why a dispute does not set the entry it is about aside, or undefined when it does. What a check calls a problem
// outweighs a true line from just anywhere: its own line was read, and the line cited has to do with it.
export function weakness(about: Entry, places: Place[], reader: Pick<Reader, 'sawLines' | 'linesOf'>, files: Source[]): string | undefined {
  const code = places.filter((p) => quotesCode(p, reader.linesOf(p.file)));
  if (!code.length) return places.length ? `what is quoted from ${places[0]!.file} is not code, and a comment or a document proves nothing` : 'it names no place';
  const f = about.finding;
  if (about.kind !== 'check' || !f || f.severity === 'info' || f.look) return undefined;
  const line = f.line ?? 1;
  if (!reader.sawLines(f.file, line, line)) return `you have not read ${f.file} line ${line}, where the report stands`;
  const reported = reader.linesOf(f.file);
  if (code.some((p) => tied(p, reader.linesOf(p.file), { file: f.file, line }, reported, files))) return undefined;
  return `nothing ties ${code[0]!.file} to ${f.file} line ${line}; cite the place where the report's own claim fails`;
}
