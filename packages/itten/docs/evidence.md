# Evidence

Every figure on this page is measured, and each row names its source. Dates are UTC unless a row says otherwise. The Mac is an Apple M4 Pro with 14 cores and 24 GB; GitHub's runner is `ubuntu-24.04` with 4 cores and no GPU. Every number here is wrapped in an `n:key` comment marker in this file's source, and `npm test` fails when one no longer matches its source: the inspector's own tables for the fixed values, and `research/results/0.5.0.json` for the measured ones. That file names each measurement's command or file, date and machine. The test holds this page to that file; it does not measure anything again.

## On a project Itten had never seen

TodoMVC's React example, `examples/react/dist/index.html` at commit `ff43b02` of [tastejs/todomvc](https://github.com/tastejs/todomvc), served by `scripts/serve.js` from the repository's root and inspected from the `v0.5.0` tag without a system file, on macOS <!--n:results.todomvc.quick.macos-->27.3<!--/n--> on <!--n:results.todomvc.quick.date-->2026-11-27<!--/n-->. The Mac was busy: another project's virtual machine was running.

| Mode | Errors | Warnings | Info | Time | Engines |
|---|---|---|---|---|---|
| `--fast` | <!--n:results.todomvc.fast.error-->5<!--/n--> | <!--n:results.todomvc.fast.warning-->2<!--/n--> | <!--n:results.todomvc.fast.info-->1<!--/n--> | <!--n:results.todomvc.fast.seconds-->11.4<!--/n--> s | Chromium |
| Quick mode | <!--n:results.todomvc.quick.error-->6<!--/n--> | <!--n:results.todomvc.quick.warning-->16<!--/n--> | <!--n:results.todomvc.quick.info-->1<!--/n--> | <!--n:results.todomvc.quick.seconds-->33.1<!--/n--> s | Chromium and WebKit; Firefox did not start |

Quick mode's findings by check: `spacing-unit` <!--n:results.todomvc.quick.byCheck.spacing-unit-->13<!--/n-->, `target-size` <!--n:results.todomvc.quick.byCheck.target-size-->5<!--/n-->, `overflow` <!--n:results.todomvc.quick.byCheck.overflow-->2<!--/n-->, and one each of `spacing-scale`, `text-resize` and `hairline-subpixel`.

- **True, and checked against the page.** The `target-size` errors are the sidebar's links, 16 px tall and 20 px apart from 899 px up; a screenshot at 1440 px shows them. The `text-resize` and `spacing-unit` warnings are font sizes and margins set in px in TodoMVC's CSS. The `spacing-scale` warning is the browser's `0.67em` heading margin on an 80 px heading, 53.6 px. The hairlines are dashed `hr` borders at fractional positions.
- **Measured right, but meant.** The two `overflow` errors are text placed outside its box on purpose: the `todos` heading sits above its card (`position: absolute; top: -140px`), and a quotation's credit sits below the quotation.
- **A defect in 0.5.0, fixed in 0.5.4.** The crops of the sidebar's findings were taken at 320 px, where the sidebar is off the screen (`left: -300px`), so they were blank. Since 0.5.4 a crop waits for a width where one of its elements is in view, and a finding seen at no such width says so instead.
- **First served wrongly.** Served from the example's own folder, the page asked for `/learn.json` and got a 404; Itten reported it as a `page-load` error and warned that the page measured might be an error state. Served from the repository's root, as the site is, the request succeeds and a sidebar appears.
- **Not verified.** The deployed site, todomvc.com, was not inspected. Timed findings could not count on the busy Mac, and none was raised. Only the empty list was inspected.

## The fixtures

The test print plants one or more defects for <!--n:checks-planted-->31<!--/n--> of the <!--n:checks-->47<!--/n--> checks; `timed-out` has its own fixture, `fixtures/hang.html`, the seven checks against what the project declared (new in 0.6.0) have `fixtures/structure.html` and its twin, and the eight checks on the page's text, images and focus (new in 0.7.0) have `fixtures/content.html` and its twin. Of the <!--n:defects-->49<!--/n--> planted defects, <!--n:defects-system-->47<!--/n--> are judged against the system file and <!--n:defects-distinct-->2<!--/n--> without one. The fixtures were written alongside the checks, so they show that the checks work as designed, not how much they find on a site of yours.

| Measure | Result | Source | When and where | Does CI check it? |
|---|---|---|---|---|
| Planted defects caught | <!--n:results.fixtures.mac.caught-->49<!--/n--> of <!--n:results.fixtures.mac.defects-->49<!--/n--> | `npm run check` at the tag, its fixture line | <!--n:results.fixtures.mac.date-->2026-11-21<!--/n-->, Mac, macOS <!--n:results.fixtures.mac.macos-->27.2<!--/n--> | Yes. The `fixtures` job fails on any miss, on every push and pull request. |
| Findings that are true positives | <!--n:results.fixtures.mac.truePositives-->57<!--/n--> of <!--n:results.fixtures.mac.findings-->57<!--/n--> | the same line | the same run | Yes, as a rule: any finding outside a planted defect fails the job. The count is not compared. |
| Findings on the clean twins | <!--n:results.fixtures.mac.twinFindings-->0<!--/n--> | the same line | the same run | Yes. |
| The same on Linux, with Firefox <!--n:results.fixtures.linux.firefox-->159.0<!--/n--> running | <!--n:results.fixtures.linux.caught-->49<!--/n--> of <!--n:results.fixtures.linux.defects-->49<!--/n-->, <!--n:results.fixtures.linux.truePositives-->57<!--/n--> of <!--n:results.fixtures.linux.findings-->57<!--/n-->, <!--n:results.fixtures.linux.twinFindings-->0<!--/n--> | [run 44867751455](https://github.com/atishaypahadiya/Itten/actions/runs/44867751455), artifact `itten-fixtures-engines` | <!--n:results.fixtures.linux.date-->2026-11-21<!--/n-->, GitHub runner | Yes. The step fails if WebKit or Firefox does not run. |
| The tag's own self-test | <!--n:results.ci.tag.conclusion-->success<!--/n--> | [run 44874132482](https://github.com/atishaypahadiya/Itten/actions/runs/44874132482) | <!--n:results.ci.tag.date-->2026-11-21<!--/n-->, GitHub runner | It is the CI run. |
| Findings identical on one worker and on six | identical; <!--n:results.parity.oneWorkerSeconds-->582<!--/n--> s and <!--n:results.parity.sixWorkersSeconds-->276<!--/n--> s | `npm run check` at the tag, its parity line | the tag's check | No. Parity runs only in the local check. |
| Reports and findings valid against the schemas | <!--n:results.format.reports-->63<!--/n--> reports, <!--n:results.format.findings-->250<!--/n--> findings | `npm run check` at the tag, its format line | the tag's check | No. |

## The test print, run by run

| Run | Errors | Warnings | Info | Time | Workers | Source |
|---|---|---|---|---|---|---|
| Mac, macOS <!--n:results.testPrint.mac.macos-->27.2<!--/n-->, <!--n:results.testPrint.mac.date-->2026-11-21<!--/n--> | <!--n:results.testPrint.mac.error-->12<!--/n--> | <!--n:results.testPrint.mac.warning-->40<!--/n--> | <!--n:results.testPrint.mac.info-->3<!--/n--> | <!--n:results.testPrint.mac.seconds-->154.5<!--/n--> s | <!--n:results.testPrint.mac.workers-->6<!--/n--> | the tag's check, `dist/fixtures/test-print/report.json` |
| GitHub runner, Linux, <!--n:results.testPrint.linux.date-->2026-11-21<!--/n--> | <!--n:results.testPrint.linux.error-->12<!--/n--> | <!--n:results.testPrint.linux.warning-->36<!--/n--> | <!--n:results.testPrint.linux.info-->7<!--/n--> | <!--n:results.testPrint.linux.seconds-->174.3<!--/n--> s | <!--n:results.testPrint.linux.workers-->2<!--/n--> | run 44867751455, `test-print/report.json` |
| Mac, macOS <!--n:results.testPrint.hero.macos-->27.3<!--/n-->, <!--n:results.testPrint.hero.date-->2026-12-06<!--/n--> (the README's image) | <!--n:results.testPrint.hero.error-->12<!--/n--> | <!--n:results.testPrint.hero.warning-->40<!--/n--> | <!--n:results.testPrint.hero.info-->3<!--/n--> | <!--n:results.testPrint.hero.seconds-->150.2<!--/n--> s | <!--n:results.testPrint.hero.workers-->12<!--/n--> | `research/results/0.5.0.json`, `testPrint.hero` |

The three reports hold the same <!--n:results.testPrint.sameFindings-->55<!--/n--> findings, compared by fingerprint. <!--n:results.testPrint.softwareInfo-->4<!--/n--> of them, one `page-load` and three `frame-timing`, are warnings on the Macs and info on the runner, whose browser draws in software (SwiftShader): a timing finding measured there cannot fail a run. CI does not compare these counts.

## Speed

| Measure | Result | Source | When and where | Does CI check it? |
|---|---|---|---|---|
| Fast tier on the test print | <!--n:results.fast.testPrint.seconds-->25.7<!--/n--> s; <!--n:results.fast.testPrint.error-->6<!--/n--> errors, <!--n:results.fast.testPrint.warning-->27<!--/n--> warnings, <!--n:results.fast.testPrint.info-->2<!--/n--> info | the tag's check, `dist/fast/test-print/report.json` | the tag's check | No. `scripts/fast-test.js` fails at 30 s or more, in the local check only. |
| Fast tier on the clean twin | <!--n:results.fast.cleanTwin.seconds-->10<!--/n--> s; <!--n:results.fast.cleanTwin.findings-->0<!--/n--> findings | the tag's check, `dist/fast/clean-twin/report.json` | the tag's check | No. |
| The whole check, `npm run check` | <!--n:results.check.seconds-->3,818<!--/n--> s | the tag's check, its last line | the tag's check | No. CI runs four of its parts (see "Quality gates"). |

"The tag's check" is `npm run check` at commit ca057e4 on <!--n:results.check.date-->2026-11-21<!--/n-->, on the Mac, on macOS <!--n:results.check.macos-->27.2<!--/n-->.

## Mutation testing

`scripts/mutation-test.js` plants seeded defects in a clean page, with <!--n:mutation-operators-->27<!--/n--> operators, one per check under test.

| Measure | Result | Source | When and where | Does CI check it? |
|---|---|---|---|---|
| Sample at the tag: seed <!--n:results.mutation.sample.seed-->1<!--/n-->, one mutant per operator | <!--n:results.mutation.sample.caught-->19<!--/n--> of <!--n:results.mutation.sample.mutants-->19<!--/n--> caught | the tag's check, `dist/mutation-sample/mutation.json` | the tag's check | No. It runs in the local check. |
| Full run: seed <!--n:results.mutation.full.seed-->100<!--/n-->, <!--n:results.mutation.full.perCheck-->200<!--/n--> mutants per check | <!--n:results.mutation.full.caught-->3,800<!--/n--> of <!--n:results.mutation.full.mutants-->3,800<!--/n--> caught | `node scripts/mutation-test.js --pages 50 --slots 4 --seed 100`, in the Mutation workflow (run 49741589878) | <!--n:results.mutation.full.date-->2026-12-16<!--/n-->, GitHub's ubuntu-24.04 runner, before the tag | No. It runs on demand. |
| `itten fix` on fixable mutants, seed <!--n:results.mutation.fix.seed-->100<!--/n--> | px to rem <!--n:results.mutation.fix.pxToRem.clean-->24<!--/n--> of <!--n:results.mutation.fix.pxToRem.mutants-->24<!--/n-->, separator <!--n:results.mutation.fix.nbspSeparator.clean-->12<!--/n--> of <!--n:results.mutation.fix.nbspSeparator.mutants-->12<!--/n-->, reduced motion <!--n:results.mutation.fix.reducedMotion.clean-->12<!--/n--> of <!--n:results.mutation.fix.reducedMotion.mutants-->12<!--/n-->, to step <!--n:results.mutation.fix.toStep.clean-->9<!--/n--> of <!--n:results.mutation.fix.toStep.mutants-->11<!--/n--> | `node scripts/mutation-test.js --fix` | <!--n:results.mutation.fix.date-->2026-11-19<!--/n--> Pacific time, Mac, before the tag | No. |

The floors in `fixtures/mutation/floors.json` are 1.00 for every check under test. The two `to-step` mutants that were not fixed were reverted, because the re-check still found the finding.

## Upgrading from 0.3.5

Both versions inspected the same build of the same pages in quick mode on GitHub's runners on <!--n:results.upgrade.date-->2026-11-20<!--/n-->, with 0.5.0 at commit e24ca43, before the tag. The figures are the changelog's.

| Pages | New | Gone | Changed in severity | Source |
|---|---|---|---|---|
| Itten's test print and its clean twin | <!--n:results.upgrade.testPrint.new-->0<!--/n--> | <!--n:results.upgrade.testPrint.gone-->0<!--/n--> | <!--n:results.upgrade.testPrint.changed-->4<!--/n--> of <!--n:results.upgrade.testPrint.findings-->55<!--/n--> findings go from warning to info | [run 44748576342](https://github.com/atishaypahadiya/Itten/actions/runs/44748576342) |
| neptune-fork, two pages, with its system file | <!--n:results.upgrade.neptune.new-->0<!--/n--> | <!--n:results.upgrade.neptune.gone-->0<!--/n--> | <!--n:results.upgrade.neptune.changed-->0<!--/n--> | [run 44748591038](https://github.com/atishaypahadiya/Itten/actions/runs/44748591038) |

CI does not repeat this comparison; the `Compare versions` workflow runs it when it is started by hand.

## Quality gates

| Gate | Where it runs | What fails it |
|---|---|---|
| Fixtures | CI, every push and pull request; the local check | A planted defect is missed, anything else is reported on the test print, or anything at all is reported on a clean twin. |
| Engines | CI, every push and pull request | WebKit or Firefox does not run on the fixtures. |
| Action tests | CI; the local check | The baseline comparison, the fail-on gate, the static server or the pull request comment is wrong, or a third-party action is not pinned by a full commit SHA. |
| Skill | CI; the local check | `skills/itten/` differs from the repository's protocol, inspector, schemas or lockfile, or a copy of it does not run on its own. |
| Workflow | CI; the local check | The self-test gains a path or branch filter, so that a required check could fail to report. |
| Documentation | CI, every push and pull request; `npm test` | A number marked here or in the README no longer matches its source, `docs/reference/` differs from what the code gives, a command in the README fails, a link is dead, Markdown or prose rules fail, or a page does not render. |
| Hygiene | The local check; how a split name is read back also in CI and `npm test` | A file or commit message claims authorship by an automated tool or names a banned subject, even one split up with regular-expression syntax, or a private file is tracked. |
| Schemas | The local check | A system file, an overrides file, a report or a finding does not validate, or the validator accepts a broken one. |
| Parity | The local check | The fixtures differ in any finding between one worker and six, or a timed phase ran beside anything else. |
| Fast tier | The local check | It misses a planted layout or line defect, reports anything else, or takes 30 s or more. |
| Fixes | The local check | A fixed fixture differs from its hand-written twin, a second run changes something, a planted failing fix is kept, or build output is edited. |
| Frozen captures | The local check | On a page that draws WebGL every frame, a step runs out of its limit, a crop names no frame, or two crops held at the same frame differ. |
| Timing | The local check | A timing finding counts on a loaded machine, on a software renderer, or when it was over its limit in only some of three measurements. |
| Timing lock | The local check | The lock is held outside the timed phases, missing in one, left after a run or a signal, or a live lock is deleted. |
| Bad input | CI, every push and pull request; `npm test` | A file or folder named on the command line that is missing, unreadable or the wrong kind, or an `--out` that can't be written, exits anything but 64 in one line, or the command writes anything first. |
| Exit codes | The local check | A command runs on a flag it does not know, or an exit code is not the shared one for its report. |
| Mutation sample | The local check | A mutant of the sample is missed, the clean page reports something, or a mutant that changes nothing counts as caught. |

The local check is `npm run check`. The Full check workflow runs it in CI on every `v*` tag, in three parts side by side, except the timing test and the frozen captures, which need a GPU. It has more parts than this table; the head of `scripts/check.js` lists them all. There are <!--n:test-scripts-->32<!--/n--> test scripts in `scripts/`.
