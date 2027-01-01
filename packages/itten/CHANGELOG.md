# Changelog

What changed in each version of Itten. Rule IDs refer to `protocol/03-craft.md`; check names to `protocol/04-inspect.md`.

## Unreleased

Itten says less that nobody can see. On the pages of 58 public projects, most of its reports were wrong, and nearly all of those compared numbers the page never said it keeps to.

Changed:

- With no design system declared, eleven checks that only compare numbers are info, and each message says how often its check was wrong ([which](protocol/04-inspect.md)). Declare your system and they judge your own rules, as strongly as before.
- `near-miss-edge` compares only edges that each begin their own block, one under or beside the other. A cell in its frame, an icon in its button and a row set to its centre are no longer reported.
- Text that ends in an ellipsis no longer spills, and text in a box that scrolls is not cut off.
- `measure` counts a Chinese or Japanese character as two letters, and leaves alone a column the screen is too narrow for.
- Text a box cuts off, a sheet parked beyond the edge of the screen and a motion that is over in 0.01 ms are no longer reported.
- `font-fallback` no longer calls Arial, Helvetica, Courier New, Times New Roman or Georgia missing on Linux when their stand-ins with the same widths draw the text.

Added:

- `heading-divider` (CRF-02): a heading that starts right under the line above it.
- `node inspector/app.js <url> <url> ... --out <dir> [--src <folder>]` reads several pages of one app at 390 and 1280 px, clicks nothing, and says at most ten things once for the whole app, each in one short sentence first: the sizes it uses, the strays, and the token, rule or class that sets them.
- With `--src`, a finding of `app.js` brings the edits that settle it (`itten.fix`), where one shared place does. An edit that may also change what was fine is an offer (`itten.offer`), and a finding with neither says why (`itten.unready`).
- `node inspector/pages.js <url> --out <dir> [--src <folder>] [--also <path>]...` reads a running app from one address on, at most ten pages: those the first one links to, then the paths given. An address that may change something is never opened, and `pages` in its report says what was left out.
- `node inspector/look.js <url> --out <dir> [--src <folder>] [--also <path>]...` reads each path given twice, at 390 and 1280 px, and writes what it measures in `looks`, for a caller that compares the pages without an edit and with it. It judges nothing itself.
- `node inspector/held.js <project folder> --locks <list> [--files <list>] --out <dir>` opens no page. It reads the source and says of each check and file in the list whether the mended mistake is back, is not, or cannot be told: fields under 16 px on a phone, labels joined to no field, checkboxes in the browser's blue.
- The edits for the text size in fields and for loose labels reach every place the code surely has, and not only the opened pages: one rule where one is enough, and never over a field that is larger on purpose. `itten.everywhere` counts the places, and names those left alone.
- `--files <list>` on `app.js` and `pages.js`: the files of `--src` that may be read. A file or folder that cannot be read is passed over and counted in the report's `unread`. Where git cannot say what it ignores, nothing is read.
- A reading of an app asks it for far less: a page is opened once for each width, and a stylesheet, script, font or picture is asked for once in a run.
- `app.js` judges each cause of a finding by itself, so one colour that a library writes no longer holds back the edit of your own. What an edit leaves out stands in `itten.rest`, by name.
- A size or a style that only one element has is edited where that element is written, when the place is certain: the app's other copies of the same classes stay. Labels get the id of their field, and a file is named only when it is surely the page's.
- The edit of a colour reckons with a ground that is made of the same colour, and does not come when another pair of the app would become hard to read.

Fixed:

- On a page whose Content-Security-Policy forbids inline styles, `contrast` measured the text against itself.
- An app that allows so many requests in a time turned Itten's own away, and the refusal was measured as the page. Now Itten waits as long as the app says, at most two minutes in a run, and opens the page anew. A page that stays turned away is named in `turnedAway` and brings no finding. Where little of what the app allows is left after a reading, `allowance.seconds` says when it is whole again.

## 0.7.0 · 17 December 2026

Itten now reads the page's words and images, and tabs through it. Each writing pattern it reports names a source that tells writers to avoid it; patterns that are only a matter of taste are not checked. The six rules that cited no source now cite one, and FBK-04 is a SHOULD.

Added:

- `section-density` (WRT-02, NAV-05): words per section, lines per paragraph and words on the first screen, against the system file's new `density` targets. Without them it reports nothing: no source gives a number of its own.
- `repeated-copy` (WRT-02): a sentence of 8 words or more said in two sections or more, word for word or nearly.
- `placeholder-text` (WRT-12, new): lorem ipsum, template blanks such as "[Your name]", and a button, link or heading whose text is only "Button", "Link" or "Heading".
- `writing-pattern` (WRT-02, WRT-03, WRT-13, WRT-14): a chatbot's reply, Markdown shown as text, "click here" and "more" as link text, words and metaphors from GOV.UK's lists, and capitals across more than one line, as info. Each pattern in the system file's new `voice.avoid` is a warning.
- `image-broken` (CRF-15): an image that loaded and drew nothing.
- `image-scale` (SHP-12, new): a bitmap drawn across more device pixels than it has, by more than 1.1 times.
- `image-aspect` (SHP-11): an image with `object-fit: fill` drawn more than 2% out of its proportions.
- `focus-visible` (INT-10, WCAG 2.4.7, WCAG 2.4.13): up to 40 Tab stops at the key widths, each screenshotted focused and blurred. A pixel counts as changed at a 3:1 change of contrast, as SC 2.4.13 measures it. Changed pixels covering less than a 1 CSS px perimeter of the control are an error ("focus not visible"); 2.4.7 sets no size, so this is half of 2.4.13's. Under 2.4.13's 2 px perimeter is info. The browser's own ring is not judged against 2.4.13, its second exception.
- Rules WRT-12, WRT-13, WRT-14 and SHP-12, and sources S26 to S48 in `reference/SOURCES.md`, each read in full on 17 December 2026.
- `fixtures/content.html` and its twin, `scripts/content-test.js`, and a mutation operator for each new check. Their floors are 1.00, from the Mutation workflow's run on 17 December 2026 (seed 100, 200 mutants per check): 5,400 of 5,400 mutants caught across all 27 checks, none on the clean page. A mutant may now name the severity it must be caught at: the 1 px focus ring is info, never the error. The mutation page marks every slot but the repeated-copy ones as exempt from that check, since a slot's markup repeats on every page by design. The fixtures' system file gains `density` and a `voice` list of one word.

Changed:

- LAY-10, TYP-12, SHP-08, MOT-07, FBK-03 and FBK-04 cite Apple, Material, Butterick and Nielsen Norman Group pages. Clauses no source holds are dropped: large type nudged to its sidebearings (LAY-10); one light source, more offset with height and never mixing light directions (SHP-08); and the partial, full and long-content states (FBK-04). FBK-03 keeps spinners for a single module. FBK-04 is a SHOULD: every source words it as advice.
- CRF-05 cites the CSS specification alone: LAY-10 no longer covers type. CRF-10 and CRF-19 keep their citations, now sourced.

Baselines: a baseline written by 0.6 sees the new checks' findings as new; no fingerprint it holds changes.

Exit codes: nothing moves.

Contract: `finding/1` and `report/1` are byte for byte as in 0.6.0, and as released in 0.3.5. The overrides schema's `check` accepts the eight new checks; the system schema adds `density` and `voice.avoid`.

## 0.6.0 · 16 December 2026

Itten now checks what the project's system file already declares and was never read: the measure, the ratio between groups, the grid, the colour roles and their shares, and how many typefaces draw the text. It adds a heading check, loads phone widths as a phone, and prints a rules brief for an agent to read before it writes UI. Every new check without its declaration in the system file reports nothing, or info against a cited rule; none brings a value of Itten's own.

Added:

- `measure` (TYP-04): the characters per full line of running text at the page's body size, against `type.measure` (warning), or against TYP-04's 45 to 90 without it (info). Notes and captions in a smaller size are not judged, and a short measure is not judged where the column is 80% of the screen or more.
- `typefaces` (TYP-08): the faces that draw the text, from the rendering engine, against two or the system's families where it declares more.
- `heading-order` (ACC-02, TYP-06): a heading set larger than a heading of a higher level before it, or as large and heavier.
- `group-ratio` (LAY-06, CRF-02): stacked groups closer than `spacing.groupRatioMin` times the largest gap inside them. CRF-02 was checked by hand until now.
- `grid` (LAY-07, LAY-09): text boxes and controls inside the declared `margin` (the box, so hanging punctuation and an optical margin are not counted), lines wider than `maxWidth`, more columns side by side than `columns`, and gutters other than `gutter`, at the breakpoint that holds.
- `undeclared-colour` (COL-06): each colour painted in light mode that is none of `colour.roles`. A colour that changes between two frames is left out, so no fingerprint holds a moment's value.
- `accent-share` (COL-09, COL-05): a role painting more of the page than its declared `share`, plus 5 points.
- Under 600 px (Android's compact width class, S25) a load is a phone's: touch, and `isMobile` in Chromium and WebKit, so the meta viewport, `(hover: none)` and `(pointer: coarse)` apply. Firefox has touch only. Resize passes stay desktop windows.
- `inspector/brief.js`: the rules brief, from the system file, the overrides and the MUST rules of `protocol/03-craft.md`. The skill reads it before writing UI.
- `fixtures/structure.html` and its twin, `scripts/structure-test.js`, and a mutation operator for each new check. The fixtures' system file gains an `accent` role with a 10% share. Its grid gains a two-column breakpoint at 700 px (the breakpoint fixtures' layout). Six test print specimens, and the fix fixtures' narrow pages, whose measure is what they test carry `data-itten-ignore="measure"`; the test print's section notes get a measure of 30rem; d03 is planted with `text-indent: 2px`, which moves its line and not its box. The timing, fluid and breakpoint pairs set their text in the text role (`#1A1A1A`, not `#111`).

Fixed:

- The lock test counted a lock released between its listing and its read as a lock outside its phase. It failed 0.5.4's Full check that way (one sample, 1 ms after the benchmark phase ended), so 0.5.4 was tagged but not released, and its fixes ship in this release. A lock gone by the read is now no lock; a lock that cannot be read still counts against the run, and the test checks both cases.

The mutation floors of the seven new checks are 1.00, from a full run on GitHub (the new Mutation workflow, run on demand): 3,800 of 3,800 mutants caught, none of them on the clean page. The `typefaces` and `accent-share` operators plant at most 8 mutants a page, as many as a page-level finding names.

The fast tier runs the new checks except `typefaces`, which needs the fonts pass.

Baselines: a baseline written by 0.5 sees the new checks' findings as new; no fingerprint it holds changes. Under 600 px a page now loads as a phone, so a page that lays out differently with touch, or with its meta viewport applied, can gain or lose findings at those widths. On the fixtures, the 0.3.3 baseline still matches the test print with nothing new and nothing fixed.

Exit codes: nothing moves. `brief.js` exits 0 or 64.

Contract: `finding/1` and `report/1` are byte for byte as in 0.5.4, and as released in 0.3.5, where Kerckhoffs and Erlang pin them. The overrides schema's `check` accepts the seven new checks.

## 0.5.4 · 15 December 2026

The five defects found in 0.5.0 while the README was rewritten. Nothing Itten measures or fingerprints changes; `--help` now exits 0.

Fixed:

- A report's `notJudged` note on timing said a timing finding counts only when "measured 3 times within 10%". It now gives the rule since 0.5: over its limit in all 3 measurements, on a machine with the load average below half the CPU count and no software renderer, and info when over it in some of them. The `timing` field's description in `schema/finding-itten.schema.json` said the same and is corrected the same way.
- `ITTEN.md` gave the Action's `fail-on` default as `errors`; it is `warnings`, as `action.yml` has had it since 0.5. `scripts/docs-lint.js` now holds every default in that table to `action.yml`.
- A finding's crop was taken at the first width it was seen at, even where all its elements were off the screen there: on TodoMVC's React example the sidebar's `target-size` crops, at 320 px, were blank. A crop now waits for a width where one of its elements is in view, at the same severity. A finding seen at no such width has no crop and says so in a new field, `notCropped`, shown in `report.html` where the crops would be. `scripts/crop-test.js`, with `fixtures/crop-offscreen.html`, holds both cases.
- `scripts/serve.js`, started through a linked folder (`itten/` a symbolic link to a checkout elsewhere), exited at once with code 0 and served nothing, so the inspector after it exited 75. `scripts/overrides.js`, `scripts/telemetry.js` and `scripts/compare-versions.mjs` did the same. Each now compares real paths, as the inspector, `fix.js` and `packets.js` did, through one function, `startedAsCommand` in `inspector/usage.js`.
- No command answered `--help`. Every command now prints its usage line and its flags on stdout, names the reference page that describes them where there is one, and exits 0, running nothing else. The exit test runs `--help` on every command, and the user-facing ones again through a linked folder.
- `packets.js` printed "Usage: Usage:" before its usage line on a bad command line.

Baselines: nothing moves.

Exit codes: `--help` exits 0, where before it was an unknown flag and exited 64. Nothing else moves.

Contract: `finding/1` and `report/1` are byte for byte as in 0.5.3, and as released in 0.3.5, where Kerckhoffs and Erlang pin them. Itten's extension (`schema/finding-itten.schema.json`) gains the optional `notCropped`, and its `timing` description is corrected.

## 0.5.3 · 10 December 2026

The fix test no longer fails on a loaded machine, and three tests no longer miss the end of a command's output. Nothing Itten measures, prints for a run, fingerprints or exits with changes.

Fixed:

- The fix test (`scripts/fix-test.js`, part of `npm run check`) sets aside a finding Itten has itself marked timing unreliable: `timing.reliable` false with the reason `timing unreliable`, given to a timing finding measured on a loaded machine or a software renderer, which is info and fails no run. Before, such a frame-timing finding on the `nbsp-separator` fixture, seen only while the machine was busy, failed the check as a fix that was not kept. Every other finding still counts, and the test prints how many it set aside on each run.
- A unit test gives the fix test the same finding with the mark, without it, measured as reliable, and with another reason: only the marked one is set aside.
- The input, exit and lock tests (`scripts/input-test.js`, `exit-test.js`, `lock-test.js`) read a command's output only once it has closed, not when the command exits, when some of it may still be on its way. One Self-test run on GitHub missed the one stderr line of `overrides.js render` given a binary `--in`, though the command printed it and exited 64.

Baselines: nothing moves.

Exit codes: nothing moves.

Contract: nothing moves. `finding/1` and `report/1` are byte for byte as in 0.5.2, and as released in 0.3.5, where Kerckhoffs and Erlang pin them.

## 0.5.2 · 9 December 2026

A file named on the command line that is missing, unreadable or the wrong kind exits 64 before any work starts, in one line that names it, and so does an `--out` that can't be written. The full check runs in CI on every tag.

Changed:

- Every command reads the files and folders its flags and arguments name before it does anything else. A bad one prints one line, such as `inspect.js: --baseline itten-baseline.json does not exist`, and exits 64: no browser starts and nothing is written. `inspector/usage.js` holds the checks every command shares.
- Output paths are checked the same way, before the run: `--out`, a new `--write-baseline` file, and the files `overrides.js render`, `telemetry.js` and `compare-versions.mjs` write. A path under a file, a file where a folder belongs (or the reverse) or a folder that can't be written exits 64.
- A report that can't be written once the run has finished still exits 70, now in one line with no stack trace.
- A system file that is not valid is reported in one line, its errors joined by `;`.
- `docs/CONTRACT.md` states 64 and 70 in the wording Itten, Kerckhoffs and Erlang now share.
- A new workflow, Full check, runs `npm run check` in Chromium and WebKit on every `v*` tag and on demand, as three jobs side by side: `--part fixtures` (with the finding format), `--part parity` and `--part rest`. A release is published only after all three pass on its tag and the full check has passed locally under the timing lock (`docs/RELEASING.md`).
- On a machine whose Chromium draws in software, as GitHub's runners do, `npm run check` reports the timing test and the frozen captures as not run, with the renderer, the way it reports an engine that is not installed.
- `npm test` runs `scripts/input-test.js`, which gives every such file and folder in each bad form.

Baselines: nothing moves. No fingerprint input changes, and every baseline 0.5.1 read is read the same way. A file given as a baseline that is not one now exits 64 before the run instead of 70 after it.

Exit codes: every case that moves, by command and input. "Other JSON" is a JSON file of another kind; "binary" is a file that is not text.

- `inspect.js --system`: missing, unreadable, not JSON or binary, 1 to 64.
- `inspect.js --validate`: missing, unreadable, not JSON or binary, 1 to 64. A readable JSON file that is not a valid system stays 1, as the command's answer.
- `inspect.js --baseline`: missing, 0 to 64 (it was ignored). Unreadable, other JSON, not JSON or binary, 70 to 64.
- `inspect.js --write-baseline`: an existing file that is unreadable, other JSON, not JSON or binary, or a new file under a file, 70 to 64.
- `inspect.js --merge`: a shard folder that is missing, a file or holds no `shard.json`, or a `shard.json` that is unreadable, other JSON, not JSON or binary, 70 to 64. So do shards that don't belong together (another version, other jobs, another URL, a shard missing).
- `inspect.js --out`: a file, a path under a file, or a folder that can't be written, 1 to 64.
- `fix.js --system`: missing, unreadable, not JSON or binary, 1 to 64. A system file that is not valid already exited 64; `docs/CONTRACT.md` had it as 2.
- `fix.js --apply`: missing, unreadable, not JSON or binary, 70 to 64. Other JSON, 0 to 64 (it applied nothing).
- `fix.js --out`: a file, a path under a file, or a folder that can't be written, 70 to 64.
- `packets.js --report`: unreadable, not JSON or binary, 70 to 64. Other JSON, 0 to 64.
- `packets.js --system`: missing, unreadable, not JSON or binary, 1 to 64.
- `packets.js --codeowners`: missing or binary, 0 to 64 (it was ignored). Unreadable, 70 to 64.
- `packets.js --out`: a file, a path under a file, or a folder that can't be written, 70 to 64.
- `overrides.js render`, `validate` and `check`: an `--in` that is missing, unreadable, not JSON or binary, 1 to 64. For `render`, other JSON too, 1 to 64; for `validate` and `check` it stays 1, as their answer.
- `overrides.js render --out`: a folder, or a path under a file, 1 to 64. `overrides.js check --out`: unreadable or binary, 1 to 64.
- `telemetry.js --from`: missing or a file, 1 to 64. `--out` and `--json`: a folder, or a path under a file, 1 to 64.
- `compare-versions.mjs <dir>`: missing, a file, or a folder without the two runs, 0 to 64.
- `serve.js [dir]`: missing or a file, 64. It used to start and serve nothing.

`fix.js --root` and `packets.js --root` (missing, or a file) and `packets.js --report` (missing) already exited 64; they now print one line, without the usage line.

Contract: nothing moves. `finding/1` and `report/1` are byte for byte as in 0.5.1, and as released in 0.3.5, where Kerckhoffs and Erlang pin them. No tool id, enum value or field name changes.

Upgrading from 0.5.1: a script that passes `--baseline` with a file that may not exist yet now stops with 64. Pass the flag only when the file is there, as the action does.

## 0.5.1 · 8 December 2026

Everything Itten prints writes its name as Itten. Nothing it measures, fingerprints or exits with changes.

Changed:

- The action's annotations are titled `Itten`: `::error title=Itten::` and `::warning title=Itten::`. Before, `ITTEN`.
- The pull request comment and the job summary are headed `### Itten inspection` (`### Itten inspection, shard i/n` for a shard) and end with `Itten <version>`. The comment is still found by its hidden marker, which does not change, so a comment written by 0.5.0 is edited in place.
- Error messages: `<file> is not an Itten baseline` and `shard i/n was written by Itten <version>`.
- `--version` on a copy of Itten that is not its own git checkout ends `(commit unknown: not a git checkout of Itten)`.
- The skill's setup prints `Itten setup installs:` and `Itten setup done: …`.
- The overrides page that `scripts/overrides.js render` writes is headed `# Itten overrides` and its last column is `Itten`. A page rendered by 0.5.0 or earlier still passes `overrides.js check` and the action's check; it takes the new spelling when it is rendered again.
- The telemetry report and its console line, and the heading of the version comparison (`# Itten <a> against <b>`).
- A new baseline's note ends "the Itten action". A baseline that exists keeps its note when it is written again.

Baselines: nothing moves. Every finding keeps its fingerprint (`fp/2`), since none of the changed text is part of one, and a baseline written by 0.5.0 compares as it did.

Exit codes: nothing moves.

Contract: nothing moves. `finding/1` and `report/1` are byte for byte as released in 0.3.5 (commit f79c18f), where Kerckhoffs and Erlang pin them: `schema/finding.schema.json`'s description and a comment in `scripts/lib/schema.js` had been reworded on main after 0.5.0 and are restored. No tool id, enum value or field name changes.

Upgrading from 0.5.0: a workflow, script or filter that matches `ITTEN` in Itten's output (`title=ITTEN`, `ITTEN inspection`) needs the new spelling. Nothing else does.

## 0.5.0 · 20 November 2026

Itten as an Agent Skill, a fast tier, `itten fix`, work packets, mutation testing, and the rules shared with Kerckhoffs and Erlang. 0.4 was never released on its own: its three parts (the skill, the fast tier, `itten fix`) are in this release. The board, the set skill and "Part of a set" are not; they moved to 0.5.x (`ROADMAP.md`).

Behaviour changes. Read these before moving a pin:

- The inspector's `--fail-on` defaults to `warning`: a run with an error or a warning exits 1, and info never fails a run. Before, the default was `never`. Exit codes are shared across the set: 0, 1, 2 (refused), 3 (partial), 64 (bad usage); see `docs/CONTRACT.md`, "Exit codes".
- Exit codes follow the shared table. 75: nothing was judged and trying again may work (the page gave no answer, the connection was reset, or it answered 5xx, 408, 425 or 429); before, an unreachable page exited 2 and a page that answered 503 was inspected as if the error were the page. 70: the run failed inside the tool (before, 2). 64: a system file that is not valid (before, 2). 2 is left for a guard that declines to run. Precedence: 70, then 1, then 75, then 3; a run whose every job after the first load was dropped is partial, marked `blocked`, and exits 1 or 3.
- A script's flashes are counted on a controlled clock and no longer fall under the timing rule: the finding is an error on a loaded machine or a software renderer too, where before it was info. It carries `counted`.
- A timing finding counts when all three measurements are over its limit, on a machine that passes the load and renderer gates. The 10% spread gate is gone (the spread is still recorded); a finding over its limit in only some of the three is info, "timing unreliable".
- A `timed-out` finding can be `info`: a step with a limit of its own (a step of the frame clock, 10 s) that was abandoned while the rest of its width was measured. The run is partial, as with any timed-out finding; before, such a page held its contrast pass for the full check limit and the report did not say so. Where the script flash count is abandoned the same way, an info `flash` finding says so and the run stays complete: the motion pass reads the flashes on its own clock.
- The action's `fail-on` defaults to `warnings`, to match. Before, it was `errors`. A workflow that should fail on errors only sets `fail-on: errors`.
- Fingerprints are `fp/2`: a spacing, type or radius finding is named by its property and elements, never by a measured value. A baseline written before is re-keyed as it is compared; nothing needs regenerating.

Upgrading from 0.3.5, measured. Both versions inspected the same build of the same pages in quick mode on GitHub's runners (`compare-versions.yml`, 20 November 2026; 0.5.0 at commit e24ca43, before the tag):

- neptune-fork, `/` and `/adams-challis/`, with its system file: nothing new, nothing gone, nothing changed in severity. 0 errors, 0 warnings and 4 info on `/`, 1 info on `/adams-challis/`, in both versions ([run 44748591038](https://github.com/atishaypahadiya/itten/actions/runs/44748591038)).
- Itten's own test print and its clean twin: nothing new and nothing gone. The clean twin reports nothing in both. On the test print 4 of 55 findings are less severe: one `page-load` and three `frame-timing` findings go from warning to info, "timing unreliable", because the runner's browser draws in software (SwiftShader). 0.3.5 does not look at the renderer and reported them as warnings. 12 errors in both; 40 warnings and 3 info become 36 and 7 ([run 44748576342](https://github.com/atishaypahadiya/itten/actions/runs/44748576342)).

So on these pages an upgrade brings no new finding. What changes is the exit code: with `--fail-on` now defaulting to `warning`, a page with warnings that passed under 0.3.5's default fails under 0.5.0 unless the workflow sets `fail-on`.

`itten fix --dry-run` on neptune-fork's two pages proposed no edit: their five findings are `hairline-subpixel`, info, which has no fix class. On HundredLives' front page it planned 9 edits, all `text-wrap`, for 15 of the page's 38 text-wrap findings (6 of them covered by a rule another finding's fix writes), and left 23 guided because the only rules that match them reach too far (`p`, `td`, `.score .note`, `*`); its second page is build output, so everything there is guided. Nothing was applied to either site: `itten fix` has written files only on Itten's own fixtures and mutants.

New:

- Itten as an Agent Skill: `skills/itten/`, installed with `gh skill install`. `scripts/setup.sh` asks before it installs the lockfile's Playwright, Chromium and WebKit. The submodule and the Action stay supported.
- The fast tier, `--fast`: the changed page at 320, 768 and 1440 px in one engine, layout and text checks only, in seconds.
- `itten fix` (`inspector/fix.js`): six classes of finding fixed in the project's source and inspected again: px to rem, a compounded `em` size to its step, a value one step off the scale (within the system file's `tolerance`, 1 px by default), a no-break space before a separator, `text-wrap`, and the reduced-motion guard. A fix that leaves its finding or brings a new one is reverted. Anything else is guided: its place in the source and a note. Build output, files git ignores and `.git` are never edited. `--dry-run` plans without writing; `--apply` checks fixes given in a file.
- `itten fix` edits a rule only when the edit reaches little else: at most 2 elements without the finding. Otherwise the fix is guided and says a narrower rule is needed, with the counts and the elements. A declaration goes inside a media query only when the finding is seen only under it, and one rule is written once for the findings it covers (`covered` in `fixes.json`). See "Fixes" in `docs/CONTRACT.md`.
- Work packets (`inspector/packets.js`): a run's findings grouped by root cause, each with its files and owners (CODEOWNERS), marked mechanical or not, and marked when it shares no file with another packet.
- Mutation testing (`scripts/mutation-test.js`): seeded defects planted in a clean page, recall reported per check against floors, and the fixable ones run through `itten fix`.
- Contrast over a moving background is judged across twelve fixed frames on a frame clock, so it is the same in every run; the finding lists each frame's values (`itten.frames`).
- Frozen captures: every screenshot and crop holds the page first, and each crop names the frame it was held at.
- The timing lock (`itten-timing-lock/1`): a file held while Itten times anything, so a load generator on the same machine can keep off.
- The server's health: a job whose load the server failed is run again once, then dropped; the run is partial and names it.
- Fluidity is unknown below three widths, so a run of one or two widths no longer reads every `clamp()` as a fixed value. The full sweep measures every width quick mode does.
- `line-start` reads blocks narrower than 4 em.
- Every command reads its arguments strictly: an unknown flag exits 64 and runs nothing.
- The comparison workflow takes a full commit as a version, to measure `main` before it is tagged.
- The check's last line names the engines the fixtures ran in and the ones that did not, with the reason; a check with an engine missing no longer ends on a bare "Passed". Itten's self-test now inspects the fixtures with Firefox as well as WebKit.

Known limit: Firefox. No run of the Firefox pass is on record before 21 November 2026: the action installs and asks for WebKit only, and every local check on macOS 27.2, where Itten is developed, recorded Firefox as not run (not installed in the folder the checks use; and Playwright's Firefox 159, installed elsewhere on the same Mac, does not start: "Could not find profile folder"). It now runs on Linux in Itten's self-test, on the fixtures only: on its first run (21 November 2026, [run 44866499180](https://github.com/atishaypahadiya/itten/actions/runs/44866499180)) it launched, finished the layout and resize passes, and reported the same 16 findings on the test print as WebKit and nothing on the clean twin, with the fixture test at recall 49/49 and precision 57/57 (one hairline is drawn crisp in Firefox and blurred in the other two, which the report records as an engine difference). No run on a Mac, or on a project's own pages, is on record.

Fixed:

- An edit through a symbolic link that points at nothing, or into `.git`, is refused, and an encoded `..` in a URL names no file.
- A page that answered 503 was inspected as if the error page were the page.
- `itten fix` made a whole fix guided when the finding's elements took their value at different widths or on different sides.
- A frame callback that waits on the clock held a width's contrast pass for the full check limit.

## 0.3.5 · 17 November 2026

The inspector runs its widths in parallel, finds the same things on one worker as on many, and measures around every breakpoint in quick mode.

- A run is a set of jobs: each width of the layout sweep, of the text-doubled pass, of the device-pixel pass and of each other engine, and each resize, every one a fresh load in a browser context of its own. Up to `--workers` run at once: by default the CPU cores less two, and no more than one per GB of memory beyond 2 GB (12 on a 14-core, 24 GB laptop; 2 on GitHub's 4-core runners). A job keeps what it found and records nothing; once every job is done, the findings are recorded in the order a serial run takes the passes in, so ids, first sightings, elements and messages are the same on any number of workers. Before, one browser context served a whole pass, so a page's storage carried from one width to the next.
- The benchmark and the watch load run first and alone, since every job's settle window and wait come from them; motion and frame timing run last and alone, after every job and crop, with every other browser context closed. `schedule.phases` in the report gives each phase's start and end, and the check script fails a run where a timed phase overlapped another. In 0.3.4 motion ran between the device-pixel pass and the engines; its findings now come after the engines', so their ids are higher.
- A finding is cropped after the jobs, on a page loaded again as the pass it was first seen in loaded it, one load per pass. The crops are the same as before; a run with several findings first seen at one width loads that width once more.
- `--shard i/n` measures every n-th job and writes `shard.json`; `--merge` combines the shards into one report: the findings in order, the crops, motion and one baseline comparison. It stops if a shard is missing, came from another version, or planned other jobs. The action has `shard`, `merge` and `workers` inputs, and `ITTEN.md` shows a three-way matrix with a merge job.
- A plan line before the jobs: how many, on how many workers, and how long the jobs, the crops and motion should take, estimated from the times of earlier runs, kept per page and per kind of job in `dist/timings.json` (ignored by git; `ITTEN_TIMINGS` names another file). The run ends with the time each phase took.
- Quick mode adds the width on each side of every breakpoint between 320 and 1920 px: the last width of the old layout and the first of the new, in Chromium and in the other engines. The breakpoints come from a scan before the sweep: one page, resized across the range in 16 px steps, its breakpoint state read at each step without measuring, and each change narrowed to the pixel. The resize pass takes its pairs from the same scan. Before, the state was read on each width's own load, so a width that timed out had none and no resize started there; now the resize from that width runs, and times out as its load does (`fixtures/hang.html`: the resize from 768 px, in Chromium and WebKit). `--no-breakpoint-widths` keeps the four widths alone; `--widths` is always measured as given.
- An upgrade can bring new findings on an unchanged page from the widths quick mode now adds around each breakpoint: they measure the layout where it changes, which 0.3.4 never did. On neptune-fork, a hole in the rag of one caption at 900 px.
- The pull request comment and job summary give the widths each page ran at, from its report: quick mode adds widths around each page's own breakpoints, so they differ by page. They said "320, 768, 1440 and 1920 px" whatever was measured.
- `scripts/parity-test.js` inspects pages on one worker and again on several and fails on any difference in any finding, apart from its measured fields. `scripts/check.js` runs the fixture test both ways and scores the parallel run. `--saved <dir>` compares the reports an earlier parity run saved, without inspecting again.
- Reports are written in report/1 and their findings in finding/1, the formats every specialist in the set shares (`schema/report.schema.json`, `schema/finding.schema.json`), with Itten's own finding fields in `itten` (`schema/finding-itten.schema.json`). A report's `status` is `complete`, `partial` (a step timed out, or `--wait-for` never matched) or `refused` (nothing was judged), with a `reason`; the action reads it before the findings and fails a refused page whatever `fail-on` says, so a run that judged nothing never passes as clean. A run writes a refused `report.json` when it starts and replaces it when it ends, and the watchdog and the command line record why a run stopped. A finding's core is `schema`, `specialist`, `check`, `severity`, `fingerprint`, `message`, `measured`, `floor` (the checks that hold an accessibility floor), `detection` (`render` for every Itten finding), optional `rules` (the reference IDs) and `where`, which lists any of `elements`, `locations`, `endpoints` and `resources`; a finding on the page as a whole names the page as a resource. No field may hold secret material, or a hash of it. Measured fields are named by their paths (`itten.count`, `where.elements[].rect`, `message`). Adding an optional field stays version 1; renaming or removing one, or adding a required one, makes version 2. Reports written before are read as before (`findingsOf()` and `view()` in `inspector/finding.js`): all 6,173 saved findings from 0.3.0 to 0.3.4 pass both schemas once converted and read back unchanged. `scripts/check.js` validates every fixture report against report/1 and its status against its timeouts, every finding against the core and the `itten` extension, and that the schemas refuse what they should. The schema validator learns `propertyNames`, `uniqueItems` and references to another schema. See protocol/04-inspect.md, "The finding format".
- A baseline is read whichever Itten wrote it: the file `--write-baseline` writes, entries holding report findings (flat or finding/1), or a `report.json` from before or after 0.3.5. Findings match by fingerprint, then, for one left unmatched, by the same check on the same elements: a fluid finding's fingerprint holds its value at each width, so the widths 0.3.5 adds around each breakpoint change it. So the compare itself adds nothing on an upgrade: the fixtures against their 0.3.3 baseline show nothing new and nothing fixed. 0.3.5's first pull request run stopped in this compare, which read findings only from the old `issues`.
- A finding names its measured fields in `measured`: values a timing-sensitive check produces, which differ between any two runs of one page. `frame-timing` marks its count (frames over budget) and its message (their durations and the CPU slow-down); `page-load` marks the message of `never-still` and `late` (seconds watched, when elements appeared, the settle window); `flash` marks the message of a script's flashing (colour changes counted in one second). The motion checks (`motion-timing`, `motion-layout`, `reduced-motion`, `flash`, `frame-timing`) mark their elements' boxes, which they take while the page moves. The glyph counts in `renderedFonts` are measured too. Parity reports a difference in a measured value as a note with both values; presence, severity, elements, crops and every other field must match exactly. Reports saved before have no marker and are read with the same table (`measuredFields` in `inspector/inspect.js`).
- The contrast pass records where the page keeps drawing: the 16 px tiles whose pixels change between its two frames, 400 ms apart, reported as rectangles in `drawing`. A contrast finding whose text lies over a moving tile is marked `movingBackground`: its value depends on the frame. Parity reports every difference in such a finding, including whether it is there at all, as a note; every other finding on the page still has to match. 0.4 judges these across fixed frames. A tile moves on any change of a pixel: a still page gives identical pixels in two screenshots. `drawing` counts the moving tiles and those over nothing that should move (`unexplained`: no running animation, canvas, video, iframe or image), report.html and the pull-request comment (a "Moving tiles" column) give each page's count, and a guard fails the check, locally and in CI's scoring step, if a still fixture page shows any: none on the distinct pair, none unexplained on the test print and its twin, which run animations on purpose. `fixtures/canvas.html` and `scripts/canvas-test.js` test it: text over a canvas that redraws every frame, text over a still box, and a line that spills out of its box.
- Failed requests are listed by URL in the `page-load` finding and in `load.failedRequests`. They were listed in the order they failed, which changes with the network and the number of workers.
- Parity matches findings by fingerprint. The report's ids follow the order findings were first seen in, which changes with the workers, and are not compared.
- An element's label is its tag and first class (`h1.line`), no longer its text. Text can change while the page runs (a week counter, a story line), and labels are compared between runs; the selector beside the label says which element it is. Messages that name an element use the same label. The element's opening text, about 60 characters, is kept in `text`, for the reader only: report.html and the pull-request comment show it, and parity never compares it. report.html also says when a finding is over a moving background.
- The crop of a contrast finding over a moving background shows the frame its message was measured in. A page loaded again for cropping shows another frame, so its colours did not match the message. The contrast pass now lays a screenshot of the text alone over the frame the message's sample came from and keeps it as the crop, marked `composited` in report.json; report.html captions it "composited: text over the measured frame". On `fixtures/canvas.html` a canvas pixel in the crop is the colour the message names, in each run (`scripts/canvas-test.js`).
- A web font is named by its `@font-face` family in `renderedFonts`. The platform names a variable font after whichever instance it met first ("Inter Tight Light" for a 300–500 face), which changed with the order a run loaded pages in.
- `data-itten-ignore` applies to the element it is on, for the checks it names. Before, it also reached every element inside, so an ignore on a page column skipped the column's whole content. `data-itten-ignore-subtree` next to it reaches the elements inside, as before. An ignore that relied on the old reach needs it added, or its findings come back: on neptune-fork, an ignore on a `tfoot` its script fills held back five hairline findings in the cells under 0.3.4. They are true positives, not drawn figure content: the top rule of each data table's last row, off the device-pixel grid at 1x though both engines render it crisp (info). `fixtures/ignore.html` and `scripts/ignore-test.js` test both.
- The public hygiene check looks for claims of authorship only (trailers, "generated with" lines, a tool given as author); writing about automated tools as a subject is not checked, apart from the few product names the shared list marks `subject `, which a repository that uses the product may allow in a committed `.private-terms-allow`. Claims of authorship can never be allowed. Its patterns come from `.itten-private-terms`, now a link to the list every specialist on the machine shares, `~/.config/specialists/private-terms`, made by the new `scripts/setup.sh`; neither is committed. The check reads the patterns as `grep -E` does, POSIX classes included, and warns when the link or the list is missing.
- `reference/README.md` adopts the eight evidence levels the specialists share: standard, platform, research, theory, practice, craft, taste and observed. No rule's level changes.

## 0.3.4 · 16 November 2026

The inspector never hangs.

- Every step has a hard limit: 180 s to load the page, 120 s for each check and for recording and cropping its findings, 420 s for one width as a whole, 480 s for the motion passes, 30 s to close or open a browser context. On a slower machine each is multiplied by the settle scale. A step past its limit is abandoned: the inspector closes the browser context it ran in, opens a fresh one, records a `timed-out` error naming the step, the width and the pass ("Loading the page did not finish within 180 s (768 px, light)"), and goes on to the next width. This covers the watch load, every width of every pass in every engine, each resize pair, findings that load a page to crop, and the motion passes. Before, a `page.evaluate` on a renderer that no longer answered waited for ever.
- A watchdog for the whole run: when nothing has moved (no step begun, no line logged) for 10 minutes, the run prints the last step and exits with code 124 (`--watchdog <minutes>`, `0` for never). It never fires before the longest single step limit has run out.
- The example workflow in `ITTEN.md` sets `timeout-minutes: 30` (90 for the full sweep), and says why a job still needs its own limit. Itten's own jobs had limits already.
- `fixtures/hang.html` blocks its main thread for good when loaded at 768 px. `scripts/timeout-test.js` inspects it at 320, 768 and 1024 px, with 768 px a key width and in WebKit, and expects a `timed-out` error at 768 px in the light, 200% text, 2×, motion and WebKit passes, 320 and 1024 px measured, and the run finished; and a stalled process stopped by the watchdog with code 124 and its last step named. `scripts/check.js` runs it.
- What prompted this: on 16 November a full fixture sweep stopped after 600 px on the clean twin, with Node and Chromium idle, and sat for two and a half hours. Run again on its own on the same code, the clean twin's full sweep finished, so the hang did not reproduce. Playwright's browser cache was found deleted later that night, by nothing in Itten; whether that was the cause is not known.
- Fixture test, at the default four widths with WebKit: recall 49/49, precision 57/57, nothing on the clean twins; the hang page is not part of it.

## 0.3.3 · 16 November 2026

Baselines measured, a check for lines that begin with a separator or closing punctuation, the settle window tested on a slow machine, and two fixes to how the report reads.

- `near-miss-edge` measures a text block's baseline instead of estimating it. A zero-size inline-block set in the block's font sits on the baseline, which gives where the baseline falls in the line's box in the engine being measured; the probes are built in one element, added once and removed. Before, the ratio came from canvas font metrics, which WebKit rounds to whole pixels while its text boxes use the font's own: on neptune-fork's companion page, every reading in Table 1 and its condition, on one baseline, were reported 0.5 px apart at 1040 px in WebKit (filed there as issue 6). d48 plants a note moved 1 px off the baseline it shares with a figure in another type size, and on both pages sets a figure at the title step (24 px) and a note at the small step (14 px) on one baseline, which 0.3.2 put 0.6 px apart in WebKit and the clean twin must not report.
- `--slow-to <index>`, for testing, slows Chromium's CPU to a benchmark index before the settle window is set (calibrated as the frame-timing pass slows it to the reference device) and runs every Chromium page of the sweep at that rate. `scripts/settle-test.js` uses it: with the CPU slowed to 800, the settle window and the watch double, d20, drawn 2.5 s after load, is still reported late, and its clean twin is not; run here, the index landed at 775, the window at 1032 ms and the watch at 10.3 s. On a machine at an index of 1600 or more, as every laptop and runner so far, the scaling never ran. `scripts/check.js` runs the test, and `load.timing` gives the scale and, when slowed, the rate.
- A note that groups information findings in one table or list lists its cells or items in document order: the inspector records where each element stands in the document. Before, rows and cells were sorted by their numbers alone, so a header row came after the first body row and a footer could come first; the pull request comment kept the order the sweep found them in. Reports without the positions fall back to header rows, body rows, footer rows, each by number.
- A `broken-word` finding lists the words broken at every width and engine that broke them, one clause per set of widths with the same words ("At 320 and 360 px: …; at 1440 px: …"), and gives the cell widths across all of them. Before, its message came from the first width that saw it.
- A new check, `line-start` (CRF-31): a line that begins with a separator (`·`, `•`, `|`, `/`) or with closing punctuation (`,` `.` `;` `:` `!` `?` `)` `]` `}` `”` `’`). A separator belongs to the item before it, as a comma does to its word. A mark followed by a letter or a digit opens a word and is not counted (`|O − C|`, `/usr`, `’90s`, `.5`), read across elements, as `broken-word` reads words since 0.3.2. It runs in Chromium and, unlike the other line checks, in WebKit and Firefox too, since each breaks lines by its own font metrics. On neptune-fork it finds, in WebKit at 1024 px only, Plate I's byline breaking before "· code v1.4.0" and its caption breaking before a "·" in the list of observatories, which nothing reported before; with each "·" tied to the item before it, none. d49 plants a byline whose second line begins "·" and a note whose second line begins ";", at every width and in every engine, with an absolute value whose bar begins a line on both pages.
- Fixture test, at the default four widths with WebKit: recall 49/49, precision 57/57, nothing on the clean twins. d48 adds one finding, and d49 two, one each for the byline and the note.

## 0.3.2 · 15 November 2026

Tables are text, wherever they are set.

- A `<figure>` is no longer treated as a graphic. Only drawn content keeps its insides unmeasured: svg, canvas, img, video, picture, iframe, object, embed, math, audio, and `role="img"`. A figure's tables, text and caption go through every layout and typographic check. Before, a table set in a figure was skipped by all of them, and `broken-word` read it as a special case.
- A diagram drawn with HTML elements needs `role="img"` and a label to stay unmeasured, as it does to be read as one image. The fixtures' div diagram now has them.
- d45 and d46 plant a spacing defect and a hole in the rag in tables inside figures.
- Every width of every pass is a fresh load at that width. Before, each pass set loaded the page once and resized it from width to width, so a layout broken by the resize was reported as if it were the layout at that width: on neptune-fork's companion page, WebKit's Table 1 overlapped at 1440 px only because the page had first been loaded at 320 px.
- A resize pass, in Chromium, WebKit and Firefox: the page is loaded at one width, resized to another and measured again. Pairs cross every media and container query breakpoint the sweep finds, both ways, and go from the narrowest width to the widest key width and back. A finding the fresh load at the target width does not have is reported, with a message that starts "After resize from X to Y px". d47 plants a box sized by script at load, seen only after a resize, and the fixtures have one media and one container query that the resize pass must find on both pages.
- With `--full`, WebKit and Firefox run the whole sweep, not four widths.
- `broken-word` no longer joins two words that sit in elements of their own with only a space between them. It read a block's text from the nodes with letters in them, so the space, in a node of its own, was lost: on neptune-fork's main page a figure caption's reference mark and the next word ("La" and "Lalande's", "N" and "Neptune") were reported as one word broken. The case is now in d44 on both pages.
- Fixture test: recall 47/47, precision 54/54, nothing on the clean twins.
- Late content is judged by the page's own clock, so it no longer depends on how fast the machine runs. Before anything is measured, the machine is timed with the benchmark the motion pass uses, and the settle window is set from it: 500 ms with nothing added at a benchmark index of 1600 or faster, up to 1.5 s on a slower or busier machine. A watch load, with no scrolling or measuring, runs until 5 s after the load event (same scale) and the page is still, at most 15 s; elements added after the page first went still are late, and the finding gives when. Every later load waits for them, so the measurements include them, and a measurement taken while the page added an element is taken again, up to three times. A page that never goes still within 15 s is a new `page-load` warning. Before, d20 was caught only if measuring began before its 2.5 s timer, and one local run on a busy machine missed it. `load.timing` and `load.remeasured` are in the report.
- Information findings of one check in one table or list are one note in `report.html` and one line in the pull request comment, naming the cells or items (`row 5, cell 3`); the shared sentence is written once and each cell shows only its own values. On neptune-fork's companion page, 39 one-word last lines in table cells become two notes. Errors and warnings are never grouped, and `report.json` is unchanged, so baselines are too.
- `ROADMAP.md` evaluates running the action in Playwright's container image, which would remove the 40 to 77 s apt install from each job; not built.

## 0.3.1 · 15 November 2026

Frame timing that holds on any machine, two false positives from neptune-fork fixed, a new check for words broken without a hyphen, and fixes to telemetry and the action's browser cache.

### Frame timing

- The motion pass no longer slows every machine's CPU four times. It measures the main thread with a benchmark index in [Lighthouse's units](https://github.com/GoogleChrome/lighthouse/blob/main/docs/throttling.md), slows the CPU by the ratio to a reference device, measures again, and corrects the rate once if it lands more than 10% off. The reference is a benchmark index of 400, what Lighthouse's default 4× makes of a 1600 high-end desktop, inside its mid-tier mobile class; `--reference-index` sets another. A machine at or below the reference is not slowed. d41 was missed on two of three Linux runs of 0.3.0, because a fixed 4× left the fast runner well above a phone.
- `frame-timing` judges the long animation frames Chromium reports ([Long Animation Frames API](https://w3c.github.io/long-animation-frames/)): frames over 50 ms, three times the 16.7 ms budget of a 60 Hz display. Three or more while doing one thing are a finding, which gives their durations, the frames missed, and the script that took most of the time. Before, slow `requestAnimationFrame` intervals were counted.
- The index, the rate and the index under the slowdown are in `report.json` (`motion.cpu`), in `report.html` and in the action's job summary. Fingerprints of `frame-timing` findings end in `full` or `reference` instead of `1` or `4`.
- d41's scroll handler does a fixed amount of work, about 140 ms on the reference device, instead of sizing itself to the machine.

### Typography

- New check, `broken-word` (CRF-22): a word broken at a line end without a hyphen, the emergency break of `overflow-wrap`, `word-break` or `line-break: anywhere`, read across inline children and told apart from hyphenation. It runs in Chromium, WebKit and Firefox, since engines size table columns differently, and reads tables inside a figure. On neptune-fork's companion page it reports Table 2 in WebKit from 900 to 1110 px ("Bouvard|'s", "referenc|e"), and not in Chromium. Planted as d44, a narrow table column with `overflow-wrap: break-word`.
- `near-miss-edge` measures a text block's edges over all its text, inline children included. A list of references whose names are set in spans read as 0.94 to 2.56 px apart (neptune-fork, issue 4).
- `widow` does not count a last line that is an arXiv id or other prefixed id, or a file or repository path, as it already did for URLs and DOIs (neptune-fork, issue 5). The pattern is shared with `broken-word`.
- Both reproductions are specimens on the two fixture pages, in d23. d11's clean twin fits its box to the long word instead of breaking it.
- CRF-22 says no word is broken without a hyphen, and that hyphenation follows the measure: a container query where the column is a box, the equivalent viewport condition where it is a grid track, with neptune-fork's main column as the example.

### Telemetry and the action

- Telemetry leaves forks out: a fork carries its parent's overrides. They are listed in the report and their files are not read. `fixtures/telemetry/theta` is a fork that would flag LAY-10 if it were counted.
- The action restores and saves Playwright's browsers explicitly and saves them as soon as they are installed. `actions/cache` saved only when the whole job succeeded, so the failing runs on main never left a cache. A job that calls the action more than once installs the browsers once.

## 0.3.0 · 15 November 2026

The inspector on every pull request, and overrides that Itten can count, as planned for 0.3 in `ROADMAP.md`. Not yet released: the parts that need GitHub are listed under 0.3 there.

### GitHub Action

- `action.yml` at the root, a composite action used as `atishaypahadiya/itten@v0.3.0`. It serves a static directory, runs a serve command and waits for its URL, or opens a deployed URL; inspects each page in `pages` in Chromium and WebKit; uploads `report.html` and the crops as an artifact; and writes the counts to the job summary.
- On a pull request it keeps one comment, found by a hidden marker and edited on later runs: counts by page and severity, what is new and fixed since the baseline, and the top ten findings. Pull requests from forks, and any run whose token cannot comment, get the job summary only, without failing.
- `fail-on`: `errors`, `warnings` or `never`. With a baseline, only findings that are new or more severe count.
- Inputs `mode` (`quick` or `full`), `system` (`none` for distinct-value mode), `baseline`, `write-baseline`, `overrides`, `comment`, `name`, `working-directory`; outputs for the counts, the report directory and the artifact URL.
- Third-party actions pinned by commit SHA; Playwright's browsers cached between runs.
- `.github/workflows/self-test.yml` runs the action on the fixtures on every push and pull request and fails unless `fixture-test.js --from` scores its reports at full recall and precision.

### Baseline

- `inspect.js --baseline <file>` compares a run with a committed baseline: new findings, fixed ones, and ones whose severity changed, in `report.json` and in a new section of `report.html`. `--write-baseline [file]` writes the page's findings into it, keeping other pages; `--page` sets the page's key.
- Each finding now carries a `fingerprint`, its check and grouping key, which stays the same between runs while its id and wording change. `report.json` records the Itten version.
- `--engines webkit,firefox` chooses the second-opinion engines.

### Overrides and telemetry

- `itten.overrides.json`, validated by `schema/overrides.schema.json`: rule ID, selector or scope, reason, date and Itten version, with the check, the values and whether floors hold as options. The validator also requires a rule that exists and a real date.
- `scripts/overrides.js render` writes `docs/itten-overrides.md` from it; `check` fails when the page is out of date. The action runs the check when the file exists.
- `scripts/telemetry.js` reads, with the gh CLI, the overrides of the owner's public repositories that include Itten as a submodule, and nothing else from them; flags rules overridden in three or more projects with the reasons side by side; and writes `research/telemetry.md`. A monthly workflow opens or updates one issue. First run: ten public repositories, one with Itten (neptune-fork, no overrides file yet), nothing flagged.

### Other

- `scripts/serve.js` serves any directory, as the action's static server.
- The schema validator supports `pattern`.
- `npm run check` also runs the action tests, the overrides and telemetry checks, and fails on any action not pinned by SHA.

## 0.2.0 · 15 November 2026

Typographic finish and motion, the two check families planned for 0.2 in `ROADMAP.md`, and the rest of 0.1.1.

### Typography

Eight checks, measured on the lines Chromium draws, word by word:

- `widow`: a last line of one word that `text-wrap: pretty` does not move (CRF-21);
- `orphan`: a paragraph split across columns with one line left on either side (CRF-21);
- `rag`: in ragged text, a line far short of the measure where `hyphens: auto` would fill it (CRF-22);
- `hyphenation`: narrow justified text without hyphenation, where word spaces stretch (CRF-22);
- `text-wrap-balance` and `text-wrap-pretty`: headings and paragraphs that would break better with either, found by setting the property for a moment and reading the lines again (CRF-23);
- `hanging-punctuation`: opening quotes and brackets that do not hang, where the system declares `type.hangingPunctuation` (CRF-24);
- `optical-margin`: display type whose round or pointed first letter starts inside the edge of the text below, measured from the glyph's pixels rather than its box (CRF-25).

Widows and rag are not judged where full lines average under 20 characters, and a last line that is a URL or DOI is not a widow. An optical offset of 1 px is info; 2 px or more is a warning.

### Motion

A motion pass in Chromium at the last key width, with motion allowed and again with `prefers-reduced-motion: reduce`. It records every animation the document holds (CSS animations, transitions, Web Animations) and frame times from `requestAnimationFrame`, while it hovers elements that declare a transition, tabs through up to 40 focus stops, clicks up to 15 buttons and toggles, and scrolls the page and its scroll containers. With motion allowed it does all of this twice: at full speed and with the CPU slowed 4×. Five checks:

- `flash`: more than three flashes a second over a large enough area (CRF-29, WCAG 2.3.1);
- `reduced-motion`: movement that still runs under Reduce Motion (CRF-18, now verified by the inspector);
- `motion-timing`: durations and easings off the system; a reversed transition is judged by its declared duration (CRF-26);
- `motion-layout`: animated width, height, top, left, margin, padding and the like (CRF-27);
- `frame-timing`: three or more frames over 50 ms, per element, interaction and CPU speed (CRF-28).

The report gains a Motion section with the durations and easings in use and frame-time histograms at both speeds.

### Spacing and type steps

- `type-scale` matches text to a step on its size, its weight and the role of its family together. Regular text no longer passes on a bold step's line height, and text whose weight or family role matches no step at its size is reported. An inline run inside a paragraph, at the paragraph's size, takes the paragraph's step.
- `spacing-unit`, new: margins, paddings and gaps that keep their size when the browser's text size is doubled are set in px (CRF-30). The fixture CSS now writes spacing in rem.
- `spacing.fluid`, new in the schema: fluid spacing ranges, judged as fluid type steps are. Fluid ranges are declared in the system; there is no command-line flag to wave them through.
- Late content: ids that differ only by a counter count as the same element, so a chart redrawn on resize is not late.

### Fixtures and baselines

43 planted defects, one or more for each of the 29 checks; the fixture test reports recall 43/43 and precision 49/49 at the default widths and the full sweep, with no findings on the clean twins. Five cases on both pages must not be reported; four of them were false positives found on real sites. `research/baselines/` records 0.2 runs on neptune-fork and HundredLives, with a verdict for each finding.

## 0.1.1

From neptune-fork's first pass with Itten, each issue turned into a planted fixture:

- `type-scale`: where several steps give the same size, text is judged against all of them, and a finding names each.
- `page-load`, new: failed requests are errors; a network that does not go quiet, and content drawn after measuring began, are warnings. New options `--wait-for` and `--settle`.
- Distinct-value mode: each fluid range of type or spacing is listed once, as info, and counted as one value in the sweep totals.
- CRF-01: spacing is set in rem, the unit of type, so rhythm holds at 200% text. (Its check, `spacing-unit`, came in 0.2.0.)

## 0.1.0

The teardown protocol, the craft rules, the system schema, the inspector with 14 checks, the fixtures, the reference corpus and the asset library.

---

This file is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), attribution Atishay Pahadiya.
