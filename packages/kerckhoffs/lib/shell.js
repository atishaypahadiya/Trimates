// A path or a name out of the project that was read, as one word of a command
// that a person may paste: whoever wrote the project chose it, and a shell runs
// what $( ) or a backtick holds. null where no quoting is safe to paste.
const UNPASTABLE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
export function word(text) {
  if (!text || UNPASTABLE.test(text)) return null;
  const safe = text.startsWith('-') ? `./${text}` : text;
  return /^[\w@%+=:,./-]+$/.test(safe) ? safe : `'${safe.replaceAll("'", "'\\''")}'`;
}
