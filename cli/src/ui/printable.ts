// Text from outside Trimates (folder names, model replies, server errors) can carry terminal control
// sequences that redraw the screen, such as a fake trust question. Show each control character as a
// visible escape instead. Newlines and tabs stay where a caller allows them.
export function printable(text: string, { multiline = false }: { multiline?: boolean } = {}): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, (ch) => {
    if (multiline && (ch === '\n' || ch === '\t')) return ch;
    return `\\x${ch.charCodeAt(0).toString(16).padStart(2, '0')}`;
  });
}
