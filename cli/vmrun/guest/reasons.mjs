// Finds, in what a program printed as it failed, the line that says why. The guest reads the app's log with it, and
// the Mac the install's (src/run/vm.ts), so both take the same lines for a reason and for none.
export const printable = (s) => String(s).replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim();

// A terminal's colour codes, taken out before a line is read: wrangler writes "\x1b[41;97mERROR", and with
// only the escape made a space, ERROR has no word boundary to be found at.
export const ANSI = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])/g;
// A logger's JSON line is read for its message alone, an error's first.
const messageIn = (l) => {
  if (!/^\s*\{.*\}\s*$/.test(l)) return l;
  try {
    const x = JSON.parse(l);
    const m = x.err?.message ?? x.error?.message ?? x.msg ?? x.message;
    if (typeof m !== 'string' || !m) return l;
    return (x.level >= 50 || /^(?:error|fatal)$/i.test(x.level)) && !/\berror\b/i.test(m) ? `Error: ${m}` : m;
  } catch {
    return l;
  }
};
export const logLines = (log) => log.split('\n').map(messageIn).map((l) => printable(l.replace(ANSI, ''))).filter((l) => l && l.length <= 2000);

// What a runner of several puts before each line of theirs: npm, turbo's "web:dev:", concurrently's "[0]", pnpm's
// "apps/web dev:", yarn's and docker's own. Taken off only to tell what the line is, never from what is shown.
const LEAD = /^(?:npm (?:error|ERR!) |#\d+ (?:\d+\.\d+ )?|\[(?:\d{1,2}|[\w@/.-]{1,40}:[\w:-]{1,40})\] |[\w@/.-]{1,60}[:#][\w:-]{1,40}: |[\w@.-]+\/[\w@/.-]{1,60} [\w:-]{1,30}[:$] ?|[| ]+)/;
const bare = (l) => {
  let out = l;
  for (let n = 0; n < 3 && LEAD.test(out); n++) out = out.replace(LEAD, '');
  return out;
};
// systemd's own lines about the unit say only that it stopped, never why. Nor do the lines in which a package manager,
// a task runner, make, node-gyp or docker says that what it ran has failed: the reason is what that printed before.
const WRAPPER = new RegExp(
  [
    'ELIFECYCLE|ERR_PNPM_RECURSIVE_|Command failed with exit code|^error Command failed|YN0000: |all goroutines are asleep|The Workers runtime failed to start\\. ',
    '^trimates-app\\.service: |^Started trimates-app\\.service\\b',
    '^error: (?:\\w+ )?script (?:from )?"[^"]{0,200}" (?:exited with|was terminated)|^Exit status \\d+$|^exit status \\d+$',
    '\\bexited (?:with (?:code )?)?\\(?\\d+\\)?\\.?$|command finished with error|run failed: command|returned a non-zero code: \\d|did not complete successfully: exit code',
    '^(?:Tasks|Cached|Time|Failed): {1,8}\\S|^Failed tasks:?$|^Hint: run the command with --verbose|^NX (?:Running|Ran) target|^lerna (?:ERR!|info)|app crashed - waiting for file changes|^--> Sending SIG',
    '^make(?:\\[\\d+\\])?: |^gyp ERR! (?:build error|configure error|System|command|cwd|node|not ok|stack at|stack Error: .{0,80}failed with exit code)|^gyp (?:info|verb) ',
    '^npm (?:error|ERR!) (?:(?:code|errno|path|command|workdir|signal|syscall|location|workspace|A complete log|Lifecycle script|in workspace|at location)\\b|\\d+$)|^npm (?:error|ERR!)$',
    '^info Visit https?://|^Waiting for the debugger|^If you think this is a bug|^Logs were written to|^This is probably not a problem with npm',
  ].join('|'),
);
// Where in the code it stopped, and the brackets of a list: neither says why. Nor does a field of an error Node
// printed whole, such as severity: 'ERROR', unless it is the one that holds the words.
const NO_REASON = /^at .{1,1000}(?::\d+:\d+\)?|<anonymous>\)?|native code\)?)(?: \{)?$|^Node\.js v\d|^triggerUncaughtException\(|^(?:file:\/\/|node:|\/)\S+:\d+$|^[\s[\](){},;^~]*$/;
const FIELD = /^(?!(?:message|reason|error|cause)\b)(?:[\w$]{1,60}|\[[\w$]{1,60}\]|'[^']{1,60}'|"[^"]{1,60}"): (?:'.*'|".*"|`.*`|-?\d[\w.]*|undefined|null|true|false|[[{].*),?$/;
export const ownLine = (l) => {
  const b = bare(l);
  return !NO_REASON.test(b) && !FIELD.test(b) && !WRAPPER.test(b) && !WRAPPER.test(l);
};

const SAYS_WHY = /\b(?:\w{0,60}(?:error|exception)|fatal|failed)\b/i;
const NONE = /\b(?:0|no) (?:\w+ )?(?:errors?|failed)\b/i;
const CAUSE = /^\[cause\]: /;
// The last error a program printed is the one it stopped at. One that Node shows as the cause of another is read with
// that other, which says what was being done.
export function errorLine(lines) {
  const says = (l) => SAYS_WHY.test(l) && !NONE.test(l) && ownLine(l);
  const at = lines.findLastIndex(says);
  if (at < 0) return undefined;
  const line = lines[at];
  if (!CAUSE.test(bare(line))) return line;
  const outer = lines.slice(Math.max(0, at - 60), at).findLast((l) => says(l) && !CAUSE.test(bare(l)));
  if (!outer) return line;
  const cause = bare(line).replace(CAUSE, '');
  return outer.includes(cause.replace(/^\w{0,60}[Ee]rror: /, '')) ? outer : `${outer} (cause: ${cause})`;
}

// The last lines a program printed that say something, for when none says why: each whole, so that the Mac can hide a
// value in it before anything cuts it, and a very long one only when there is no other. With none but a runner's own,
// those, since they are not nothing.
const MOST_LINES = 3;
const LONG = 300;
export function lastLines(lines, hide) {
  const own = lines.filter(ownLine);
  const kept = own.length ? own : lines.filter((l) => !/^(?:Started )?trimates-app\.service\b/.test(l) && !NO_REASON.test(l));
  const short = kept.slice(-MOST_LINES).filter((l) => l.length <= LONG);
  return [...new Set(short.length ? short : kept.slice(-1))].map((l) => hide(l)).join(' / ') || undefined;
}
