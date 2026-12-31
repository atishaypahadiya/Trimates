// What a script that got into a page could take or do there: an account, or
// something the page changes or drives. A page without any of that has little
// to lose by having no policy. A word is enough to say that there is something;
// that no such word was found is a sign, and leaves the report to a person.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk } from './env.js';
import { OUTPUT_DIRS, projectOf } from './refs.js';
import { isAside } from './aside.js';
import { decode } from './isolate.js';

const PAGES = /\.(?:[cm]?[jt]s|[jt]sx|html?|vue|svelte|astro)$/;
const ACCOUNT = /password|passwd|passkey|webauthn|\b(?:sign|log)[-_ ]?(?:in|out|up)\b|(?:sign|log)(?:In|Out|Up|in|out)(?=\W|[A-Z_])|\b(?:use|get|create|server)\w*Session\b|\b(?:getAuth|useAuth|useUser|currentUser|auth\w*Token|accessToken|access_token|id_?token|bearer|jwt|oauth)\b|authorization\b|document\.cookie|credentials\s*:\s*['"]include|(?:next|better|firebase|supabase)[-./]auth|\.auth\b|@clerk|passport/i;
const CHANGES = /\.(?:post|put|patch|delete|mutate)\s*(?:<[^>]*>)?\(|method\s*[:=]\s*["'{`]*\s*(?:post|put|patch|delete)\b|\b(?:function|const)\s+(?:POST|PUT|PATCH|DELETE)\b|['"]use server['"]|\bWebSocket\b|socket\.io|\bws\b|node-pty|xterm|child_process|\bsendBeacon\b|\bipcRenderer\b|\b(?:addDoc|setDoc|updateDoc|deleteDoc)\b|\buseMutation\b|\.(?:insert|upsert|rpc)\(/i;

export function atStake(root) {
  let files = null;
  const by = new Map();
  return (project) => {
    if (by.has(project)) return by.get(project);
    files ??= walk(root, (n) => PAGES.test(n)).filter((f) => !isAside(f) && !f.split('/').some((p) => OUTPUT_DIRS.has(p)));
    const has = files.some((f) => {
      // A project's packages are what its pages are made of.
      if (project !== '.' && !f.startsWith(`${project}/`) && projectOf(root, f) !== project) return false;
      let text;
      try { text = decode(readFileSync(join(root, f))); } catch { return true; }
      return ACCOUNT.test(text) || CHANGES.test(text);
    });
    by.set(project, has);
    return has;
  };
}
