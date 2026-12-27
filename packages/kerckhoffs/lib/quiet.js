// The one way for a check to keep a report back. Its silence is taken for
// "safe", so only a proof earns it: the code was followed, what it does
// decides, and the file and line it rests on are kept. A word, a name, a path
// or a call whose answer was not read is a sign: the report stands, for a
// person to look at.

import { byHand } from './by-hand.js';

const place = (at) => (at?.file && at?.line ? `${at.file}:${at.line}` : null);

export class Quiet {
  constructor() { this.proved = []; this.seen = null; }

  // True where the report may be kept back. A proof that cannot say where it
  // rests is only a sign.
  proof(found, says, at = found?.at) {
    if (!found) return false;
    if (!place(at)) return this.sign(found, says);
    this.proved.push({ says, at: place(at) });
    return true;
  }

  // Never true: the first sign seen becomes the reason to check by hand.
  sign(found, says, at = found?.at) {
    if (found) this.seen ??= `${says}${place(at) ? ` (${place(at)})` : ''}`;
    return false;
  }

  // For an answer that knows which of the two it is: { proof, at, says }, or null.
  weigh(answer) {
    if (!answer) return false;
    return answer.proof ? this.proof(answer, answer.says) : this.sign(answer, answer.says);
  }

  tell(f) { return f && this.seen ? byHand(f, this.seen) : f; }
}
