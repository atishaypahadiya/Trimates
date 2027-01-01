import { isVersion } from './semver.js';

// A path out of the project that was read, as one word of a command that a
// person may paste: whoever wrote the project chose it. No quoting holds in sh,
// cmd.exe and PowerShell alike, so what has any other character is null, and
// the text then says in words what to do.
export function word(path) {
  const safe = path.startsWith('-') ? `./${path}` : path;
  return /^[\w+=:,./-]+$/.test(safe) ? safe : null;
}

// A package at a version for an install command, or null. cmd.exe drops a ^.
export function packageAt(name, version = null) {
  if (!/^(?:@[a-z\d~][\w.~-]*\/)?[a-z\d][\w.~-]*$/i.test(name) || name.length > 214) return null;
  if (version !== null && !(isVersion(version) && /^[\w.+-]+$/.test(version))) return null;
  return `${name}@${version ?? 'latest'}`;
}
