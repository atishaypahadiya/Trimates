// What a tool gives the model at most: whole outputs can be far larger than is useful, and every byte is
// sent again with each later request. The screen keeps more, a Ctrl+O away.
export const MODEL_BYTES = 12_000;
export const MODEL_LINES = 300;
const LONG_LINE = 2000;

export function forModel(text: string, maxBytes = MODEL_BYTES, maxLines = MODEL_LINES): string {
  const lines = text.split('\n').map((l) => (l.length > LONG_LINE ? `${l.slice(0, LONG_LINE)} [line cut at ${LONG_LINE} characters]` : l));
  const joined = lines.join('\n');
  if (lines.length <= maxLines && Buffer.byteLength(joined) <= maxBytes) return joined;
  // Two thirds from the start, a third from the end: the end of a log or a command's output is where its outcome is.
  const take = (from: string[], lineCap: number, byteCap: number) => {
    const out: string[] = [];
    let bytes = 0;
    for (const l of from) {
      const b = Buffer.byteLength(l) + 1;
      if (out.length >= lineCap || bytes + b > byteCap) break;
      out.push(l);
      bytes += b;
    }
    return out;
  };
  const head = take(lines, Math.floor((maxLines * 2) / 3), Math.floor((maxBytes * 2) / 3));
  const tail = take(lines.slice(head.length).reverse(), Math.floor(maxLines / 3), Math.floor(maxBytes / 3)).reverse();
  const cut = lines.length - head.length - tail.length;
  return [...head, `[truncated ${cut} lines; read specific line range if needed]`, ...tail].join('\n');
}
