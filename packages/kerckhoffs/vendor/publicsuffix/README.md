# Public Suffix List (pinned snapshot)

`public_suffix_list.dat` is the Public Suffix List, ICANN and private-domains sections both, from the list's source repository at one commit:

- Source: https://github.com/publicsuffix/list/blob/f7796455091118a5617cc7588523b083a8223301/public_suffix_list.dat
- Commit: `f7796455091118a5617cc7588523b083a8223301` (2026-11-19T08:30:05Z, "Add *.prairielearn-user-content.com (PrairieLearn) (#3623)")
- Fetched: 19 November 2026
- Upstream SHA-256: `135dda6f5fbe05e0d5875c0e4428cb475f761c080133dd3d75837e08e515f29d`
- Bundled SHA-256: `38e963d3f29065d3294e038f2cc64f944c2b536d840cb5e74bffcdd3784a2a14`
- Licence: Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/), as the file's own header says. The bundled file keeps that header and stays under the MPL; the unmodified original is at the source link above.

## Modification

The bundled copy is the upstream file with 5 lines removed: one entry of the private-domains section (2 comment lines and 3 rules) whose text this repository's hygiene rules keep out of tracked files. Every other line is unchanged, byte for byte. `scripts/update-psl.sh` makes the copy: it downloads the file at a commit, checks the upstream SHA-256, and drops the lines the local hygiene patterns match, so the removed text is never written into the repository.

The effect: a wildcard under one of those 3 removed suffixes is read as being under an ordinary domain (info), not a public suffix (warning).

## Use

Kerckhoffs reads the file from here (`lib/psl.js`) and never fetches it: a scan makes no network request. To update, run `scripts/update-psl.sh <commit> <upstream sha256>` and record the new commit, date, both hashes and the number of lines removed here. `scripts/unit-test.js` checks the bundled hash against this file, so the two cannot drift apart silently.
