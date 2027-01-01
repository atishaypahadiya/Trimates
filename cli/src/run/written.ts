import { noLongerInDoubt } from './live-proof.js';
import type { ProvedFinding } from './types.js';
import { routesToWrite, type WriteSeen, type Written } from './writes.js';

// What requests that wrote in the copy say of a report. Only a row that was somebody's and that a stranger changed or
// took away shows the hole: a form may be open on purpose, and two people may share a row, so those go to the person
// with what was seen.

const WHO = { 'unauthenticated-write': 'a stranger', 'object-ownership': 'another person' } as const;
const whoFor = (rule: string) => (Object.hasOwn(WHO, rule) ? WHO[rule as keyof typeof WHO] : undefined);
const ID_LAST = /^\S+ (\/.*)\/:[^/]+\/?$/;

// The routes of those reports, with what makes the rows they name.
export function toWriteFor(findings: Pick<ProvedFinding, 'rule' | 'routes'>[], routes: string[]): string[] {
  const own = routesToWrite(findings.flatMap((f) => (whoFor(f.rule) ? (f.routes ?? []) : [])));
  const makers = own.flatMap((r) => { const at = ID_LAST.exec(r)?.[1]; return at ? routes.filter((x) => x === `POST ${at}`) : []; });
  return routesToWrite([...own, ...makers]);
}

const AS = { 'a stranger': 'somebody not signed in', 'another person': 'a second person' } as const;
const whoSaid = (s: { as: WriteSeen['as']; role?: string }) => `${AS[s.as]}${s.role ? ` (role: ${s.role})` : ''}`;
const didSaid = (s: WriteSeen) => `${s.route} from ${whoSaid(s)} ${s.did === 'marked' ? `changed ${s.marked} of` : s.did} a row${s.table ? ` of ${s.table}` : ''}${s.did === 'made' ? '' : s.as === 'a stranger' ? ' that another person had made' : ' that the first had made'}`;
export const wroteSaid = (seen: WriteSeen[]) => `In the copy, ${seen.map(didSaid).join(', and ')}`;

function whyNot(routes: string[], as: WriteSeen['as'], w: Written): string | undefined {
  if (w.why) return w.why;
  for (const route of routes) {
    const s = w.sent.find((x) => x.route === route && x.as === as) ?? w.sent.find((x) => x.route === route && !x.as);
    if (!s?.why) continue;
    return `in the copy, ${s.refused ? `${route} turned away ${whoSaid({ ...s, as })}` : s.as ? `what ${route} does for ${whoSaid({ ...s, as })} was not seen` : `${route} was not tried`}: ${s.why}`;
  }
  return undefined;
}

// A table that names no person has no owner to compare with, so what the code's reading asks about one is left out.
const whoseGone = (message: string) =>
  message.replace(/, and no check that what it reaches at \S+ is the caller's own was recognised\.[^]*$| and never compares what it reaches at \S+ with the signed-in caller:[^]*$/, '. Its table has no column for a person, so nobody owns a row of it: see that the roles the route lets by are the ones meant to do this.');

// A row that nobody owns: who did it, who was refused, and whether that is meant. Never as a hole.
function sharedSaid(s: WriteSeen, message: string, w: Written): string {
  const shut = w.sent.some((x) => x.route === s.route && x.as === 'a stranger' && x.refused);
  const line = /(?:^|\s)([^\s:]+:\d+) answers 403 to some requests/.exec(message)?.[1];
  const refused = [shut && 'Somebody not signed in was refused.', line && `${line} refuses others with 403: that line says whom.`].filter(Boolean).map((t) => ` ${t}`).join('');
  return `in the copy, ${didSaid(s)}.${refused} ${s.table ? `The table ${s.table}` : 'That table'} has no column for a person, so nobody owns a row of it. Is it meant that ${s.role ? `everyone with the role ${s.role}` : 'everyone who is signed in'} can do this to every row?`;
}

export function asWritten(findings: ProvedFinding[], w: Written | undefined): ProvedFinding[] {
  if (!w) return findings;
  return findings.map((f) => {
    const as = whoFor(f.rule);
    if (!as || f.proof.state !== 'couldnt-test' || !f.routes?.length) return f;
    const seen = w.seen.filter((s) => s.as === as && f.routes!.includes(s.route));
    const shown = as === 'a stranger' ? seen.filter((s) => s.did !== 'made') : [];
    if (shown.length) return { ...noLongerInDoubt(f, 'high'), inspector: f.inspector, proof: { state: 'proved' as const }, seen: [...new Set(shown.map((s) => s.route))], wrote: shown };
    // A reason here would take the place of what the copy showed, and it would read as never seen.
    if (f.proof.saw) return f;
    const reason = seen.length && seen[0]!.nobodys ? sharedSaid(seen[0]!, f.message, w)
      : seen.length ? `in the copy, ${didSaid(seen[0]!)}, and only you know whether ${as === 'a stranger' ? 'it is meant to be open' : 'people share these'}` : whyNot(f.routes, as, w);
    const asked = seen[0]?.nobodys && reason ? { message: whoseGone(f.message) } : {};
    return reason ? { ...f, ...asked, proof: { state: 'couldnt-test' as const, reason } } : f;
  });
}
