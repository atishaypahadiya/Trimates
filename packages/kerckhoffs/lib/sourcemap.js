// Source maps, read without dependencies: enough to map a position in built
// output back to the original source, and to tell whether a map embeds the
// original source (sourcesContent).
//
// The format (ECMA-426 [S53]): "mappings" is a string of generated lines separated
// by ";", each a list of segments separated by ","; each segment is 1, 4 or 5
// Base64 VLQ fields: generated column, source index, original line, original
// column, name index. The generated column is relative to the previous
// segment on the same line; the other fields are relative to the previous
// segment that had them, across lines. Lines and columns are 0-based.
import { Plain } from './isolate.js';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const DIGIT = Object.fromEntries([...B64].map((c, i) => [c, i]));

// The integers a VLQ string encodes. Each Base64 digit carries five bits,
// least significant group first; bit 6 (32) says another digit follows; the
// lowest bit of the assembled number is the sign.
export function decodeVlq(text) {
  const out = [];
  let value = 0;
  let shift = 0;
  for (const c of text) {
    const d = DIGIT[c];
    if (d === undefined) throw new Plain('a mapping holds a character that is not a Base64 VLQ digit');
    value += (d & 31) * 2 ** shift;
    if (d & 32) { shift += 5; continue; }
    out.push(value % 2 === 1 ? -(value - 1) / 2 : value / 2);
    value = 0;
    shift = 0;
  }
  if (shift) throw new Plain('VLQ ends in the middle of a number');
  return out;
}

// The decoded segments, per generated line: [[{ column, source, line,
// originalColumn, name }]], every field absolute and 0-based.
export function decodeMappings(mappings) {
  const lines = [];
  let source = 0;
  let line = 0;
  let originalColumn = 0;
  let name = 0;
  for (const text of mappings.split(';')) {
    const segments = [];
    let column = 0;
    for (const seg of text.split(',')) {
      if (!seg) continue;
      const f = decodeVlq(seg);
      if (![1, 4, 5].includes(f.length)) throw new Plain(`a segment has ${f.length} fields`);
      column += f[0];
      const s = { column };
      if (f.length >= 4) {
        source += f[1]; line += f[2]; originalColumn += f[3];
        Object.assign(s, { source, line, originalColumn });
      }
      if (f.length === 5) { name += f[4]; s.name = name; }
      segments.push(s);
    }
    lines.push(segments);
  }
  return lines;
}

// Parses a map (a JSON string) once, for repeated lookups. Index maps
// (sections) are not supported.
export function parse(json) {
  const map = JSON.parse(json);
  if (map.sections) throw new Plain('index source maps (sections) are not supported');
  if (typeof map.mappings !== 'string' || !Array.isArray(map.sources)) throw new Plain('not a source map: no mappings or sources');
  return { map, lines: decodeMappings(map.mappings) };
}

// The original position of a 0-based generated line and column: the segment
// with the greatest column at or before it, on that line. Returns
// { source, line, column } (source as the map names it, line and column
// 0-based), or null when nothing maps there.
export function originalPosition({ map, lines }, line, column) {
  const segs = lines[line] ?? [];
  let hit = null;
  for (const s of segs) {
    if (s.column > column) break;
    hit = s;
  }
  if (!hit || hit.source === undefined) return null;
  const source = map.sources[hit.source];
  if (typeof source !== 'string') return null;
  return { source: (map.sourceRoot ?? '') + source, line: hit.line, column: hit.originalColumn };
}

// How many sources the map embeds in full (non-empty sourcesContent entries).
export const embeddedSources = ({ map }) => (map.sourcesContent ?? []).filter((c) => typeof c === 'string' && c.length > 0).length;
