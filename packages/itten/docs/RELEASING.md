# Releasing Itten

A release is published only after all three jobs of the Full check workflow (`.github/workflows/itten-full-check.yml` at the monorepo's top) have passed on its tag, and the full check has passed locally under the timing lock. If either fails, that tag is never released: the fix goes to main and the next patch version is tagged.

GitHub's runners draw in software, so there the timing test and the frozen captures are reported as not run. The local check, on a machine with a GPU, is the one that runs them.

## Steps

1. Start from a clean main, level with `origin/main`.
2. Bump the version wherever it names the current one. Then add the release's section to `CHANGELOG.md`, with Changed, Baselines, Exit codes and Contract.
3. Commit, then run `npm test` and `npm run check`, holding the timing lock (`inspector/lock.js`) for the whole check. Its last line must not list the timing test or the frozen captures as not run. Push main and wait for the Self-test workflow to pass.
4. Tag the commit with `git tag -a vX.Y.Z -m "Itten X.Y.Z"` and push only that tag.
5. Wait for every workflow on the tag to pass: Self-test, and the three jobs of Full check, which run `npm run check -- --part fixtures`, `parity` and `rest` side by side.
6. Publish the release "Itten X.Y.Z", marked Latest, with the `CHANGELOG.md` section (without its heading) as the notes.
7. Run `bash scripts/install-check.sh vX.Y.Z <new directory>`. It installs the tag as the README says, then checks `--version`, the brief, bad `--baseline` files and one inspection of the fixtures' clean twin, which must report nothing. Any finding fails it. `--break-font` shows it failing.
