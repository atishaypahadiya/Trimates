// The command's flags, the one list of them: bin/kerckhoffs.js parses with
// it and prints its usage line from it, and scripts/reference.js writes the
// Flags table of docs/reference/command.md from it, so a flag added here is
// accepted and documented with no other edit.
//
// value: the placeholder of the argument the flag takes, if it takes one.
// alone: the flag is a whole invocation by itself, with no <dir>.
export const OPTIONS = [
  { flag: '--out', value: '<file>', description: 'The file the report goes to; by default, `dist/reports/<basename of dir>/report.json` inside the Kerckhoffs checkout.' },
  { flag: '--live', value: '<url>', description: 'An app on loopback to send requests to, in addition to the static scan.' },
  { flag: '--live-db', description: 'Also asks the owner\'s Postgres on loopback, at the URL in `KERCKHOFFS_LIVE_DATABASE_URL`, about the project\'s functions and protected columns, in transactions that are always rolled back.' },
  { flag: '--requests-only', description: 'With `--live`: the code is read only for what the requests need, and no check of the code runs. The report holds what was seen live, for whoever has read the same commit to join to its own.' },
  { flag: '--places', description: 'Also writes `kerckhoffs.asRead`: where each finding was before findings alike were made one, for whoever joins to them what `--requests-only` saw.' },
  { flag: '--time', value: '<seconds>', description: 'The time for the whole run, between 10 and 86400 seconds. Routes and checks there is no time for are counted and named in the report. With `--requests-only` the requests may have the time that the checks would need.' },
  { flag: '--in-copy', value: '<word>', description: 'For Trimates\' launcher alone, with `--live`: the app is a copy that is thrown away after, so a route that only reads files or makes the app\'s own missing default settings row is asked too, and so is, from another address of this machine, whether a limiter believes the caller\'s own header. Refused, and nothing is sent, unless `/run/trimates/copy` is root\'s own and holds the same word.' },
  { flag: '--unfollowed-writes', value: '<leave or only>', description: 'With `--in-copy`: writes to made-up ids on routes whose code is not followed and changes to records the run made itself are asked last. `leave` leaves them out, for whoever still has something to ask the same copy, and `only` asks them alone.' },
  { flag: '--hand-over', value: '<file>', description: 'Also writes what the code says of each route to this file: its address and place, and whether a request may be sent to it in a copy, or why not. It holds no value of the code.' },
  { flag: '--handed', value: '<file>', description: 'With `--in-copy` and `--requests-only`: the file that `--hand-over` wrote for the same code, so the project is not followed again. Where a file of the code differs, or another version wrote it, the project is followed as without it, and the report says so.' },
  { flag: '--version', alone: true, description: 'Prints the version and the commit of this checkout on standard output.' },
];

const shown = (o) => (o.value ? `${o.flag} ${o.value}` : o.flag);
export const USAGE = `usage: node bin/kerckhoffs.js <dir> ${OPTIONS.filter((o) => !o.alone).map((o) => `[${shown(o)}]`).join(' ')} | ${OPTIONS.filter((o) => o.alone).map(shown).join(' | ')}`;

// Each flag counts at its first place in args, and the argument after a
// flag that takes a value is that value even when it starts with --, so
// each flag judges its own value. unknown: a --word that is neither a flag
// nor a value, or an alone flag in a longer invocation.
export function parseArgs(args) {
  const at = new Map(OPTIONS.map((o) => [o.flag, args.indexOf(o.flag)]));
  const valueAt = new Set(OPTIONS.filter((o) => o.value && at.get(o.flag) >= 0).map((o) => at.get(o.flag) + 1));
  const given = new Map(OPTIONS.filter((o) => at.get(o.flag) >= 0).map((o) => [o.flag, o.value ? args[at.get(o.flag) + 1] : true]));
  const alone = OPTIONS.find((o) => o.alone && args.length === 1 && args[0] === o.flag);
  const unknown = args.some((a, i) => a.startsWith('--') && !at.has(a) && !valueAt.has(i)) || OPTIONS.some((o) => o.alone && given.has(o.flag) && !alone);
  return { alone: alone?.flag, dir: args.find((a, i) => !a.startsWith('--') && !valueAt.has(i)), given, unknown };
}
