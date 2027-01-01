# Contract

What the Itten inspector needs, what it does while it runs, and what it leaves behind. This describes Itten 0.7.0. Where the roadmap changes something, the change is noted.

## Invocation

```sh
node <itten>/inspector/inspect.js <url> [flags]
node <itten>/inspector/inspect.js --validate <system file>
node <itten>/inspector/inspect.js --version
```

`<itten>` is a checkout of this repository, a clone, a git submodule, or the Agent Skill's folder (`skills/itten/`, installed into a project with `gh skill install`; see `ITTEN.md`). The skill carries copies of the inspector, schemas and lockfile, assembled from the repository, and its own `scripts/setup.sh` in place of the two commands below: without `--yes` it lists what it would install and installs nothing; with `--yes` it runs `npm ci` on the skill's lockfile and Playwright's installer for Chromium and WebKit; an unknown argument exits 64. Once per checkout:

```sh
npm ci                                          # Playwright 1.65.1, pinned in package-lock.json
npx playwright install chromium webkit firefox
```

Node 20 or later. Playwright is the only dependency.

| Flag | Default | Effect |
|---|---|---|
| `--out <dir>` | `itten-report`, in the working directory | Where the report is written. |
| `--system <file>` | none | The project's system file (`schema/system.schema.json`). Without one, values are judged against each other (distinct-value mode), not against a scale. |
| `--fast` | off | The fast tier, for after each change: 320, 768 and 1440 px, Chromium only, light and 100% text, layout, line and structure checks and the page-load findings. No breakpoint scan, resize pass, 200% text, 2× pass, WebKit, Firefox, contrast, fonts or motion; `sweep.tier` is `fast` and `notJudged` says what was not run. On the test print, under 30 s. Not with `--full`. |
| `--full` | off | Every 40 px from 320 to 1920 px, and every width quick mode measures. Without it (quick mode): 320, 768, 1440 and 1920 px, and the widths either side of each breakpoint. |
| `--widths <a,b,c>` or `<from:to:step>` | | The widths to measure, replacing the mode's. With fewer than three, a value's fluidity is unknown (`sweep.fluidity`): a value is fluid when it takes three or more values across the sweep, so no fixed value off the spacing or type scale and no spacing in px is reported, and `notJudged` says so. |
| `--engines <list>`, `--no-engines` | `webkit,firefox` | Second-opinion engines for the layout checks. Chromium always runs. |
| `--no-motion` | off | No motion or frame-time checks, and nothing on the page is clicked: those checks alone press its buttons, which on a running app may delete or send something. `notJudged` says it was left out. |
| `--get-only` | off | For a running app: of what the page sends, only GET and HEAD requests go through. A page that loads its content another way may look half empty. |
| `--fail-on error\|warning\|never` | `warning` | The lowest severity that fails the run (exit 1). Info never does. Before 0.5 the default was `never`. |
| `--workers <n>` | CPU cores less two, at most one per GB of memory beyond 2 GB, at least 1 | Jobs run at once. |
| `--wait-for <selector>` | none | Waits up to 30 s for the selector on each load before measuring. |
| `--settle <ms>` | 0 | Extra wait after each load. |
| `--watchdog <minutes>` | 10 | Minutes without progress before the run stops; 0 for never. |
| `--baseline <file>`, `--write-baseline [file]`, `--page <key>` | | Compare with accepted findings, or record them (`itten-baseline.json` in the working directory by default). |
| `--shard <i/n>`, `--merge <dir,dir,...>` | | Split one page's jobs across machines, then combine them. |
| `--version` | | Prints `itten <version> <commit SHA>` and exits 0, running nothing else. Adds `(with uncommitted changes)` when a tracked file differs from the commit; prints `commit unknown` for a copy of Itten that is not its own git checkout, except the Agent Skill installed with `gh skill install`, which prints the ref it was installed at and the repository. |

Put the URL first. A flag takes the next argument as its value unless that argument starts with `--`. An unknown flag exits 64 and runs nothing, as does a flag without its value.

## Inputs

- **URL.** Required: an `http` or `https` URL of a page that is already being served. Itten does not build a site or start a server. Every width of every pass is a fresh load, waiting for the `load` event, with a 60 s timeout per load.
- **Files.** `--system` and `--baseline` are read if given; both are optional.
- **Logins.** None, and none can be given. Itten sends no cookies, headers, credentials or stored session, so a page behind a login can be inspected only at a URL that serves it without one.
- **Seed or data size.** None. Itten uses no randomness and takes no seed. It also does not seed or freeze the page's own randomness or clock: a page that changes from load to load is measured as it comes.
- **Environment.** `ITTEN_TIMINGS` sets the path of the timings file (below). Itten reads nothing else from the environment; Playwright reads its own variables, such as `PLAYWRIGHT_BROWSERS_PATH`.

## Outputs

In the `--out` directory:

- `report.json`: a `report/1` (`schema/report.schema.json`).
  - `status` is `complete` (every check ran), `partial` (a step timed out, or `--wait-for` never matched; `reason` names it) or `refused` (nothing was judged; `reason` gives the error, and `findings` is empty).
  - `findings` is an array of `finding/1` (`schema/finding.schema.json`). Each has `check`, `severity` (`error`, `warning` or `info`), `fingerprint`, `message`, `floor` (`accessibility` or `null`), `detection`, `rules` (IDs in `reference/`), `measured` (the fields that vary between runs) and `where.elements` (selector, label, text, and box in CSS px). Itten's own fields are under `itten` (`schema/finding-itten.schema.json`): id, count, widths and modes seen, title, rule, and crops.
  - Until a run writes its report, `report.json` says `refused`. So a run that crashes, is killed or is stopped by the watchdog never leaves an earlier run's report behind to be read as its own.
- `report.html`: the same report, for reading. It loads nothing remote.
- `crops/<finding id>-<n>.png`: zoomed crops of the findings, at most 400 per run.
- With `--shard`, `shard.json` replaces the report until the shards are merged.

Progress and a summary go to stdout, errors to stderr.

A second-opinion engine that is not installed, fails to launch, or fails partway through is recorded in `engines.notRun` with the reason, and does not make the run `partial`. Check `engines.notRun` as well as `status`. `engines.browsers` lists the engines that ran, with their versions. Itten's own check ends on a line that names both (`Passed (engines run: chromium, webkit; not run: firefox, not installed (npx playwright install firefox))`), and `scripts/fixture-test.js --need webkit,firefox` fails when a named engine did not run.

**Known limit: where each engine has been run.** Where each engine has been run (21 November 2026): Chromium and WebKit on macOS 27.2 and on Linux (`ubuntu-24.04`, GitHub's runners); Firefox on Linux only, and only in Itten's own self-test, where the fixtures are inspected with WebKit and Firefox on every push. Playwright's Firefox 159 does not start on macOS 27.2 ("Could not find profile folder"), and no run of Itten's Firefox pass on a Mac, or on a project's own pages, is on record. The action asks for WebKit only (`ITTEN.md`).

## Exit codes

Every Itten command uses these, shared with Kerckhoffs and Erlang (`inspector/usage.js`):

| Code | Meaning |
|---|---|
| 0 | `complete`, and no failing finding. Also `--version`, `--help`, a valid `--validate`, and a shard. |
| 1 | Failing findings, whether the run is `complete` or `partial`. For `--validate`, a file that is not valid; for `fix.js`, a fix that was reverted; for a test or the check, a failure. |
| 2 | `refused`: a guard declined to run, and nothing was judged. |
| 3 | `partial`, and no failing finding. |
| 64 | the command was given wrongly: an unknown flag, a bad flag value, or a file named on the command line, other than the directory to scan, that is missing, unreadable or the wrong kind, including an --out path that can't be written. This is checked before any work starts, and nothing is written. |
| 70 | a failure outside the checks, including a report that can't be written once the run has finished. |
| 75 | Temporarily blocked: nothing was judged, and trying again may work. The page gave no answer, the connection was reset, or the page answered 5xx, 408, 425 or 429 (an error page is never inspected as the page; a 429, or a 503 with Retry-After, is waited out first, for two minutes at most); `report.json` is `refused` with `blocked: true`. (`EX_TEMPFAIL`.) |
| 124 | The watchdog stopped a run that made no progress; `report.json` is `refused`. |

**Severity.** Errors and warnings fail a run; info never does. An info-only run exits 0 when complete and 3 when partial. `--fail-on error` lets warnings pass, and `--fail-on never` lets everything pass; with a baseline, only new findings and findings that got worse count. The summary counts errors, warnings and info apart (`summary.error`, `summary.warning`, `summary.info`, and the last line the command prints).

**Precedence.** 70, then 1, then 75, then 3. A failure inside the tool is 70 whatever else happened. A failing finding is 1, also when the server then failed every later job. 75 is only for a run that judged nothing. A run whose first load was judged and whose every later job the server failed twice is `partial` with `blocked: true`: it exits 1 when a finding from the first load fails and 3 when none does, and the mark says that trying again may measure the rest.

Before 0.5's shared table, a page that could not be reached, a failed run and a system file that is not valid all exited 2, and a page that answered 503 was inspected as if the error were the page.

Before 0.5.2, a file named on the command line that was missing or could not be read exited 0, 1 or 70 depending on the command (a missing `--baseline` was ignored), and an `--out` that could not be written failed only once the run had started.

Read `status` in `report.json` as well as the exit code: 1 says a finding fails, not whether the run was whole.

## Network

- Itten's own code makes no requests: no telemetry, no update check, no remote fonts or scripts in `report.html`.
- The browsers load the URL and everything the page requests, third parties included (scripts from a CDN, web fonts, analytics). They do this on every load: each width of each pass in Chromium, then again in each second-opinion engine. Anything the page sends on load is sent on every one of them.
- Setup only: `npm ci` reads the npm registry, and `npx playwright install` downloads the browsers from Playwright's servers.

## Writes outside the working directory

- **`<itten>/dist/timings.json`.** Job durations by page, used to estimate later runs. It is written at the end of every run that finishes, inside Itten's own checkout, so it lands outside the working directory whenever Itten is a submodule or elsewhere. `ITTEN_TIMINGS=<path>` moves it.
- **Browser profiles.** Playwright's temporary profiles go in the operating system's temporary directory and are removed when the browsers close. A run that is killed can leave them behind.
- **Paths given to flags.** `--out` and `--write-baseline` are used as given, absolute paths included.
- **Setup only.** Playwright's browser cache: `~/Library/Caches/ms-playwright` on macOS, `~/.cache/ms-playwright` on Linux.

Inside `--out`, `crops/` is deleted and created again at the start of every run, and `report.json` and `report.html` are overwritten.

## Determinism

- **Same page, same machine.** The same findings, with the same ids, order, fingerprints and messages, whatever `--workers` is, and from shards once merged. This is tested on the fixtures, on one worker and on six, field by field.
- **Fields that always differ.** The ones each finding lists in `measured` (frame counts, durations), and the report's `started`, `date`, `environment` and schedule timings.
- **Findings that can differ between two runs of the same page:**
  - `frame-timing` and the watch load's findings on a loaded machine, where they are reported as info, timing unreliable (see Timing findings); a script's flashes are counted on a controlled clock and do not vary;
  - contrast over a background that moves, which depends on the frame sampled;
  - anything the page itself varies.
- **Different machines.** Fonts and text rendering differ by platform, so text measurements, and the findings that rest on them, can differ.
- **Different width sets.** The same finding keeps its fingerprint (`fp/2`, see Fingerprints). What differs is what a wider sweep sees: a value that looks fixed at four widths is fluid at eight, so the finding's message, its `scale.kind` and the widths it was seen at change, and a finding that only shows between two widths appears.
- **Pages that draw every frame (WebGL) on a machine without a GPU.** The browser draws them in software, so a screenshot waited on frames the CPU draws: on HundredLives on a 4-CPU GitHub runner, the screenshot steps ran out of their limits with 4 workers (compare-versions run 44198069706) and with 1 (runs 44206577844 and 44206770414; 17 and 18 November 2026). Since 0.5 every capture holds the page first (its animation frames, and CSS and Web Animations), and each crop names the frame it was held at (`crops[].frame`). The motion pass still runs the page live, so its timing on such a machine measures the renderer.

## Fingerprints

Two runs are compared by fingerprint, so a fingerprint is the same for the same finding in every run. It names the check and where the finding is, joined by `|`: **never a value measured at run time; declared values may appear.** A motion's duration and easing, a font's family and a radius are declared: they are the same at every width and in every run, and they say which declaration is meant. The rule is shared with Kerckhoffs and Erlang.

The version is `fp/2` (`sweep.fingerprints` in the report, `fingerprints` in a baseline entry; `inspector/fingerprint.js`). Under `fp/1`, before 0.5, a scale finding held what the sweep measured: its kind and value (`type-scale|fixed|18`) or its value at each width (`spacing-scale|fluid|16,38.4,48,48`), so another set of widths gave the same finding another fingerprint. Under `fp/2` a scale finding (`spacing-scale`, the sizes and line heights of `type-scale`, `spacing-unit`) is

```
<check>|<properties>|<elements>
type-scale|font-size|#d16 > p:nth-of-type(2)
spacing-scale|gap,padding|nav > ul, nav > ul > li
```

- **Properties**: the CSS properties it is about, sorted, joined by commas: `padding`, `margin`, `gap`, `font-size` or `line-height`. A side or an axis is named by its property (`padding-top` is `padding`, `row-gap` is `gap`).
- **Elements**: the selectors of all its elements, sorted, joined by `, `, taken before the report cuts the list to 8. More than 8 are named by their number and a digest of the sorted list: `23 elements:5f0c9a1e77b2` (the first 12 hex digits of its SHA-256, the selectors joined by a line feed).
- **Collisions.** Two findings of one report that would share a fingerprint are told apart by the sides and axes themselves (`spacing-unit|padding-bottom,padding-top|…` and `spacing-unit|padding-left,padding-right|…`). Only when those match too is a number added, `|2`, `|3`, in the order the findings are reported; that order can change with the widths, so it is the last resort.

What the fingerprint no longer holds is in the finding: `itten.scale` has `kind` (`fixed`, `fluid`, `line-height` or `unit`), `value` in px for `fixed` and `unit`, and `properties` as measured.

Every other fingerprint is as it was: the check and a selector, a pair of selectors, or a declared value (`radius|6`, `type-scale|step|16|500|text`, `motion-timing|<selector>|<pseudo>|transform|350|cubic-bezier(…)`).

**Baselines.** A report from before 0.5 that is compared with another (two versions' runs) is re-keyed the same way, on both sides. A baseline entry written by 0.5 says `"fingerprints": "fp/2"`. One that does not is `fp/1`, and its scale findings are re-keyed as it is compared, from each finding's check, message (for the properties) and elements, so no project writes its baseline again. A re-keyed finding whose elements were cut at 8 has no exact fingerprint; it matches the run's finding of the same check and properties whose first 8 elements are those 8. The comparison reports how many it re-keyed (`baseline.rekeyed`). Until 0.5 a finding whose fingerprint had changed was matched by the same check on the same elements; that stopgap is gone.

A group's elements are part of what it is: when one more element takes an off-scale value, the group has a new fingerprint, and a comparison shows it as new and the old group as fixed.

## Fixtures

A fixture is a page with planted defects, a clean twin with each one fixed, and a list of rows (`fixtures/defects.json`, `fixtures/expected.json`). The rule is shared with Kerckhoffs and Erlang:

- A **defect** row is a finding the page must have and its twin must not. Recall is defects caught over defects planted; precision is true positives over all findings.
- An **expected** row is a finding both pages have. It must be reported on the page and on its twin, as info; it counts as neither a catch nor a false positive. On one page only, or as a warning or an error, it fails the test.
- Every clean twin exits 0: complete, with no error and no warning.

`scripts/fixture-test.js` scores the rows and `scripts/expected-test.js` runs the rule on a pair of its own, with controls.

## Continuous integration

The rule shared with Kerckhoffs and Erlang: a specialist's own tests run at least on every non-Markdown change to it, that is on every push to `main` and every pull request that changes anything of it but Markdown, and on any pushed tag of its own. Itten lives at `packages/itten` in the Trimates monorepo, and its tags are `itten-v*`: a bare `v*` tag is Trimates' own.

Itten runs its self-test (`.github/workflows/itten-self-test.yml` at the monorepo's top) on every branch push and every pull request that changes `packages/itten`, and on every `itten-v*` tag. A workflow filtered out by its paths reports nothing, so its jobs cannot be checks the monorepo's `main` requires. `scripts/ci-test.js` fails if the filter is dropped or narrowed.

**Known limits: what has never run on GitHub.** Two paths are tested only inside this repository. A pull request from a fork gets the job summary and no comment, since its token cannot write one: `scripts/action-test.js` runs the report step against a stand-in API with a fork's event, but no real fork has opened a pull request against a project that uses the action. The override telemetry (`.github/workflows/itten-telemetry.yml`, started by hand only): `scripts/telemetry-test.js` checks that it has no schedule and can be started by hand, asks for `contents: read` and `issues: write` only, and runs its two steps as written, the first on local test repositories and the second with a stand-in `gh` (an issue opened, edited, or neither). The issue as GitHub stores it is untested until the first run.

## The server's health

A run that measures a page the server failed to send measures an error state. The first load of a run (the watch load) says what the server sends: the requests it answered, and the ones that failed there too, which are the page's own (a missing file fails on every load, and is reported as `page-load`).

A job's load has a server failure when a request the first load did not fail gets no response, is reset, is answered 5xx, or is answered 4xx though the first load was sent it; or when the page load itself fails, or runs out of its limit before the server has answered for the page. Such a job is run again once.

A load that runs out of its limit after the server answered for the page is the page's own (a script that holds the main thread, a load event that never comes): it is a `timed-out` error, like any step past its limit, and the job is not run again.

- **The second run is served:** it is the one reported. `health.retried` lists the job and the requests that failed the first time, and `notJudged` says so. The run can still be `complete`.
- **It fails again:** the job is dropped. Nothing it measured is kept, `health.dropped` lists the job and its failed requests, and the report is `partial` with a `reason` that names them. It is `partial`, never `refused`, also when every job is dropped.

`refused` stays for a run that judged nothing: the page could not be reached for the first load, or a guard declined to run.

## Contrast over a moving background

Behind text on a page that keeps drawing (a canvas or WebGL scene, a video, an animation) the pixels change from frame to frame, so one sample can pass in one run and fail in the next. Where the contrast pass finds moving pixels at a width, it loads the page once more at that width and judges contrast across a fixed set of frames, the same set every run.

- **The frame clock.** The second load has a clock that moves only when the inspector steps it. `requestAnimationFrame` callbacks wait; `performance.now()`, `Date` and the time handed to a frame's callbacks all read n frames of 1/60 s, n being the frames stepped so far; `Math.random` is seeded. Nothing is drawn while the page loads. A scene that draws from any of those clocks, or from a count of its own frames, draws the same pixels at frame n on every load.
- **The frames.** 12 frames, 20 animation frames apart: frames 20, 40, ... 240, a third of a second apart on the frame clock, four seconds in all. At each, every running CSS and Web Animation is set to the frame clock's time, and a video to that time in its own length. The page is captured with its text hidden, in light and in dark; after the scheme changes, the frame is drawn once more at the same time, so a scene that reads the scheme shows it.
- **The judgement.** In each frame a text has two values, as on a still page: the median contrast against the pixels behind it, and the contrast over the worst tenth of them. Across the frames each is taken at its 10th percentile by nearest rank: of 12 frames, the second lowest. A median under the floor there is an error; a tenth under it, a warning. One unreadable frame of twelve is therefore left out, and two are reported.
- **The finding.** `itten.frames` holds `count`, `every`, the value `judged`, and each frame's `median` and `tenth`, in order; the message lists the frames' values. `itten.movingBackground` is true. The crop is the frame the judged value was measured in, with the text laid over it, and names that frame (`crops[].frame`).
- **Which texts.** A text over moving pixels, or whose values differ between the frames, is judged this way. Every other text keeps the value the first load measured.
- **The report.** Each entry of `drawing` (a width and scheme where the page draws) says `frames: { count, every, at }`, or `frames: { failed }` with the reason when the second load could not be used (it is not laid out as the first was, or it ran out of time). Then the two-frame values stand, and a finding over moving pixels has `movingBackground` without `frames`: it depends on the frame, and `scripts/parity-test.js` takes its differences as notes. With `frames`, a finding must match between runs like any other.
- **What it cannot hold.** An animated image, and a scene that draws from something other than those clocks (the network, a worker's own timer).
- **A frame callback that never returns.** On the frame clock the time does not move within a frame, so a callback that waits on `performance.now()` or `Date.now()` (a busy-wait of a few milliseconds in a browser) never ends. Each step of the frame clock has a limit of its own, 10 s (`TIMEOUTS.frame`, scaled on a slow machine like the others). When it runs out, that step is abandoned and its page closed; the rest of the width, and every other width, is measured. The run is `partial`. One finding of check `timed-out` and severity `info` names the step, the width and the limit (`itten.abandoned: { step, limit }`, fingerprint `timed-out|light|<width>|contrast across fixed frames`), and the `drawing` entries say `frames: { failed }`. Contrast over the moving ground keeps its two-frame result there. A `timed-out` finding that is an error is a different thing: a step of the job itself ran out, and nothing after it was measured at that width. `scripts/frame-limit-test.js` holds this on `fixtures/frame-wait.html` and its twin.

`scripts/moving-test.js` holds this on `fixtures/moving.html`: four grounds, each following another clock; two runs at different times and on different numbers of workers report the same values frame by frame; with the fixed frames off they do not.

## Timing findings

The rule is shared with Kerckhoffs and Erlang, in three parts.

**Counts are not timed.** Where a verdict can be judged on a count, it is, and the rule below does not apply to it. A script's flashes after load (`flash`, fingerprints ending `|script`) are counted on a controlled clock: in a browser context of its own, timers, `Date` and `performance.now()` follow DevTools virtual time ([`Emulation.setVirtualTimePolicy`](https://chromedevtools.github.io/devtools-protocol/tot/Emulation/#method-setVirtualTimePolicy)), granted one frame (1000/60 ms) at a time, and `requestAnimationFrame` callbacks are held and run once per granted frame. The page gets up to 10 s of page time to load, then 5 s (300 frames) are counted. The finding carries `counted`: `seconds`, `frames`, and `changes`, the most colour changes in any one second. It is the same on any machine and in every run, and it is an error on a loaded machine too. The motion checks that read declared values (`motion-timing`, `motion-layout`, `reduced-motion`, a CSS animation's `flash`) were never timed.

Virtual time alone was not enough: it puts timers and both clocks on the controlled clock, but animation frames kept arriving on the real one (0 to 3 a second, and differently in each run), so the frames are stepped by hand. It also cannot be switched off again on a page (the `advance` policy lets page time run away, 79,000 s in one second of real time in the test), and CSS animations keep running while it is paused. So it is used only in that context of its own, and frozen captures keep the frame clock. Measured against it, the wall clock gave the same counts on `fixtures/flash.html` in five runs each at no CPU throttle, 6× and 20× (`Emulation.setCPUThrottlingRate`), and on a variant doing fixed work every 25 ms: it was not seen to miscount. The count is on the controlled clock because that is exact by construction, not because the wall clock was caught out.

**Absolute timed verdicts** are one measurement against a fixed limit. All of Itten's timed verdicts are of this kind: long animation frames (`frame-timing`), from the watch load `page-load|late`, `page-load|never-still` and `page-load|busy`, and a script's flashes that only a hover, a focus or a click starts, or that the controlled clock could not count (`motion.flashClock.counted` is then `false`, with the reason). They keep the environment gate, because steady load biases every measurement the same way and does not show as spread. A scroll handler doing a fixed amount of work measured 8, 8 and 8 ms a frame unthrottled; with the CPU throttled 20× it measured 143, 151 and 150 ms, a spread of 5%, with every frame long in all three measurements: three agreeing measurements of the load, not of the page. The gate:

- the 1-minute load average was below half the CPU count before the timed phase and after it;
- the browser was not drawing in software (the WebGL renderer, read from `WEBGL_debug_renderer_info`, names SwiftShader, llvmpipe or softpipe).

On a machine that passes, the inspector measures once. Where that one measurement raises a timing finding, the phase that timed it runs twice more, measuring only: the watch load for the `page-load` findings, the motion pass for the others. Then:

- over its limit in all 3 measurements: the finding counts;
- over it in some and not in others: `info`, "timing unreliable";
- over it in none: there is no finding.

The spread of the measurements, (max − min) / median, is recorded and gates nothing. A run on a loaded machine or a software renderer repeats nothing, and its timing findings are `info`. Where the server fails a repeat of the watch load, the findings are `info` ("measured once, fewer than 3") and the run is `partial`, with the reason.

**Known limit.** The controlled clock counts for 5 s after load and touches nothing. Flashing that a script starts only on a hover, a focus or a click is therefore not counted there: the motion pass sees it on its own clock, as an absolute timed verdict under the gate above, so on a loaded machine or a software renderer it is `info`. Counting it would mean running the whole motion pass on the controlled clock; the wall-clock control above found no miscount, so this stays. The same holds when the count's own step runs out of its limit (a callback that waits on the clock, which is paused while the callback runs): the count ends, the motion pass reads the flashes, and one `flash` finding of severity `info` says so (fingerprint `flash|controlled-clock`, `itten.abandoned: { step, limit }`), naming the step and the clock that was used instead. The run stays `complete`: nothing was left unmeasured.

**Relative timed verdicts** (two conditions compared in the same run, at least 5 repeats in alternating order) are the third part of the shared rule. Itten has none.

A timing finding that is `info` under this rule never fails a run. In the `itten` extension it carries `timing`: `reliable: false`, `reason: "timing unreliable"`, `causes` (sentences: the renderer, the load, or "over its limit in 1 of 3 measurements"), `was` (the severity it would have had), `values` (what each measurement over the limit gave, in ms or a count), `tries` (how many measurements were made), `spread`, and `environment` (`cpus`, `load.before`, `load.after`, `renderer`). Its message ends with the causes. A timing finding that counts carries `timing` with `reliable: true`, its three values and their spread. The report's `environment.timing` gives the CPU count, the renderer, whether it is software, and the load before and after both timed phases; `notJudged` says how many findings were set aside.

Before this rule's revision (0.5, 20 November 2026) a finding also needed its three measurements within 10% of each other, and a script's flashes were read off the motion pass's clock and fell under the rule. Layout, type and colour findings are not affected.

## The timing lock

While Itten times anything, it holds a lock file, so a tool that generates load on the same machine (Erlang) can wait: load takes CPU from the browser being timed and skews the benchmark, the settle windows and frame timing. Format `itten-timing-lock/1`; the code is `inspector/lock.js`.

**Where.** One file per Itten process, `timing-<pid>.json`, in the first of:

1. `$ITTEN_LOCK_DIR`
2. `$XDG_STATE_HOME/itten/locks`
3. `$HOME/.local/state/itten/locks`

Itten makes the directory with mode 0700 and the file with mode 0600. The file is written to `timing-<pid>.json.tmp` and renamed, so a reader never sees half a file. Only names that match `timing-<digits>.json` are locks; a reader ignores everything else in the directory.

**Contents.** One JSON object with exactly these fields:

| Field | Value |
|---|---|
| `format` | `"itten-timing-lock/1"` |
| `pid` | The Itten process's id, a whole number; the same as in the file's name. |
| `phase` | `"benchmark"` (the CPU benchmark and the watch load, before the jobs) or `"motion"` (the motion and frame-timing pass, after them). |
| `taken` | When the lock was taken, ISO 8601 in UTC with milliseconds. |
| `expires` | When it lapses, in the same form: the phase's expected length from earlier runs plus 60 s, and never more than 15 minutes after `taken`. |
| `project` | The directory the run was started in, an absolute path. |

**When.** The lock exists only during the two timed phases. No lock is held while the parallel jobs, the breakpoint scan or the crops run. While a phase runs past its expected length the lock is renewed (`expires` moved to 60 s from now, the file rewritten by rename), at most every 30 s, up to the 15-minute limit. It is removed when the phase ends, when the process exits, and on `SIGINT` and `SIGTERM` (the process then dies of the signal as it would have). A process killed with `SIGKILL` leaves its file; that is what expiry and the pid are for.

**How a reader treats a lock.** A reader only reads; it never writes, renews or deletes a lock.

- **Active**: the file parses, its `format` is `itten-timing-lock/1`, the process `pid` is alive on this machine, and the time is before `expires`.
- **Active, too**: a file that cannot be read or parsed, has another `format`, or lacks a whole-number `pid` or a readable `expires`. A reader that cannot tell assumes timing is under way.
- **Stale**: the process `pid` is not alive, or the time is at or past `expires`. A stale lock is ignored and left in place.

**What the other tool does.** While any lock in the directory is active it generates no load on this machine: it waits and reads again (once a second is enough; a phase lasts seconds to a few minutes), or stops and says which lock held it. It reads the directory again immediately before it starts generating load. A directory that does not exist holds no locks.

**What Itten does with others' locks.** Each time it takes its lock, Itten deletes stale locks in the directory: a dead pid, or past expiry. It never deletes a live one or another live process's. A file it cannot read is deleted only when the pid in its name is dead or the file was last written more than 15 minutes ago. Two Itten runs on one machine each hold and remove only their own file. A lock that cannot be written (a read-only directory) never fails a run; the run goes on without one.

Itten does not wait for anything: the lock says when Itten is timing, and it is for the load generator to keep off. The inspector's `lock: false` option (tests only) runs without it.

## Fixes

The inspector changes no files, and `finding/1` has no field for a fix. A finding of `inspector/app.js` about a whole app holds its edits in `itten.fix`, in the shapes below, for another program to apply. Fixes for one page come from a separate command:

```sh
node <itten>/inspector/fix.js <url> --root <dir> [--system itten.system.json] [--out itten-fix] [--fast] [--no-engines] [--dry-run] [--apply fixes.json]
```

`--root` is the folder the server serves at the URL's root; a URL's path names a file under it. The command inspects the page (quick mode, or the fast tier with `--fast`), plans a fix for each finding, and writes `fixes.json` in `--out`, with the inspection's reports beside it (`before/`, and `recheck/<n>/` for each re-check).

- **Auto fixes** are written to the project's files, one at a time, and only to a file that is the source of truth: the file under `--root` holds exactly the text the server sends, git does not ignore it, it has no source map, and it is not in a build output folder (`dist`, `build`, `out`, `.next`, `.nuxt`, `.svelte-kit`, `_site`, `.output`). Declarations are found through the DevTools protocol, which gives each one's range in the served text. The classes: px spacing and font sizes to rem (`spacing-unit`, `text-resize`); a size compounded from `em` or `%` to the nearest step of the type scale (`type-scale`); a spacing or a font size off its scale, written in px or rem, to the step, when exactly one step is within the tolerance (`to-step`, below); a no-break space before a separator that begins a line (`line-start`, in the page's HTML file); `text-wrap: balance` or `pretty` where the check measured an improvement; and a `prefers-reduced-motion: reduce` block that stops an animation or transition, when the system's `reducedMotion` is `instant` or `none-animated`.
- **Every auto fix is checked again.** The page is inspected with only the passes and at the widths its finding was seen in (three widths at least, so a value's fluidity can be judged), before and after the edit. The fix is kept when the finding is gone from the elements it changed and no finding is there that was not before; otherwise the edit is reverted, and `fixes.json` says what the re-check found (`recheck.cleared`, `recheck.new`). A re-check that is not `complete` reverts the fix too.
- **Guided fixes** write nothing: the finding's locations (file, line and column where the value comes from a stylesheet, otherwise the element's selector) and a note. A value off a scale with no step, or more than one, within the tolerance is guided, with the nearest steps as the question. A duration or easing off the system is guided: which system value it should take is a choice. So is any fix whose source is not the source of truth.
- **Where a value is looked for.** A finding names its elements and properties together. The page is read at the first width the finding was seen at, then at up to five of its other widths, until each element's value is found where it is written (a rule in a media query applies at some widths only). A side of an element that holds another value is left, as long as one of its sides is changed.
- **How wide an edit may reach.** A rule is edited only when the edit changes little besides the finding. Before an edit is planned, the page is asked which drawn elements the rule's selector matches, and which of them have the finding: a finding of the same check names them, or, for a value off a scale, they hold that value and carry no ignore mark for the check. At most 2 elements without the finding are allowed (`ALLOWANCE` in `inspector/fix.js`). Beyond that the fix is guided: its note says a narrower rule is needed, names the rule, the counts and up to four of the elements that would be changed for nothing, and its locations are the finding's elements. For a declaration the fixer adds (`text-wrap`), every element the rule matches counts. For a value it changes (a step of a scale), only the elements that take the value from that declaration count, since no other is changed; a rule that matches more than 400 elements is not read and is guided. A rule whose selector cannot be asked of the page on its own (a nested selector, a pseudo-element) has an unknown reach and is passed over, and only an element's twenty rules of highest precedence are looked at. The counts are measured by code running in the page, as every measurement of the inspector is: a page that sets out to falsify them can widen an edit within a file that may be edited, never move it to another file. `px` to `rem` is not counted: it changes no rendered value at the reader's default text size.
  The allowance is 2 because of what HundredLives' front page showed (20 November 2026). The rules `itten fix` first chose for 38 text-wrap findings fell into two groups with nothing between them. Small sets of like parts, where at most 2 had no finding: three strip labels, three chart captions, the list items of one section, the headings. And general rules, where 11 or more had none: `.score .note` (11 of 16), `p` (17 of 24), `.score td` (40 of 45), `td` (71 of 77), and `*` (809 of 844), which six blocks with no rule of their own had fallen through to. Setting `text-wrap` on a third strip label is what a person would do; setting it on every element of the page to mend six is not. There is no special case for `*`: it fails on its count.
- **Media queries.** A declaration is added to a rule inside `@media` only when its condition holds at every width the finding was seen at (asked of the page with `matchMedia`). Otherwise that rule is passed over; a rule the element also matches that applies at all those widths takes the declaration, and when there is none the fix is guided. A rule inside a container query is always passed over. A value that is changed needs no such test: the declaration that holds the reported value applies exactly where the value does.
- **Which rule, and once.** Of the rules that pass both tests, the declaration goes to the one that reaches the most elements with the finding, then to the one of highest precedence. A later finding that an already planned or kept rule reaches, at every width it was seen at, gets no edit of its own: its entry is `covered` and names the rule and the fix that wrote it (in a run that writes, the finding is looked for again first, and the entry is guided if it is still there). `summary.covered` counts them.
- **The tolerance.** The system file can set `spacing.tolerance` and `type.tolerance`, in px; each is 1 when absent. A value off the scale is moved to a step only when exactly one step is within the tolerance of it: 13 px on a scale with 12 and 16 goes to 12; 14 px has none within 1 px and is guided; with a tolerance of 2 it has two and is guided. The value keeps the unit it is written in. The inspector does not use the tolerance: it reports every value off the scale.
- **`--apply <file>`** checks fixes written elsewhere the same way, `{ "fixes": [{ "finding": { "check", "fingerprint" }, "note", "edits": [...] }] }`, and reverts any that fail.

An edit is one of:

| Shape | Effect |
|---|---|
| `{ "file", "line", "column", "length", "replace" }` | Replaces `length` characters at `line`:`column` with `replace`; a length of 0 inserts. |
| `{ "create": file, "content" }` | Makes a file that must not exist. |
| `{ "remove": file }` | Deletes a file. |

**The edit-unit rule, shared with Kerckhoffs and Erlang.**

- `file` is relative to the root (`--root`), with `/` between its parts. A path that is absolute, that leaves the root (`..`), or that reaches outside it through a symbolic link is refused.
- A path into git's own folder (a part named `.git`, in any case, or reached through a symbolic link) is refused: its configuration names commands git runs, and no diff shows a change there.
- `line` and `column` are 1-based.
- `column` and `length` count UTF-16 code units, as JavaScript strings do.
- A line ends at `\n` and nowhere else. The `\r` of a `\r\n` pair is the last character of its line.
- A byte-order mark at the start of a file is not counted: line 1, column 1 is the character after it, and an edit never removes it.
- A set of edits is written all or none: overlapping edits, a position past the end of a line or file, or a create over an existing file are refused before anything is written.

Exit codes of `fix.js`: 0, no fix reverted; 1, a fix was reverted; 2, the inspection was refused; 64, the command was given wrongly (an unknown flag, no URL, no `--root`, or a `--root`, `--system`, `--apply` or `--out` that is missing, unreadable or the wrong kind, a system file that is not valid among them), with nothing run; 70, a failure outside the checks.

Some inspector messages also name the measured alternative in prose, for example "With hyphens: auto the deepest hole would be 12%".

## Work packets

`node <itten>/inspector/packets.js <url> --root <dir>` groups the findings of a run by root cause and by the files a fix touches, and writes `<out>/packets.json` (`packets/1`). It changes nothing in the project.

| Flag | Default | Meaning |
|---|---|---|
| `--root <dir>` | required | The folder the server serves at the URL's root. |
| `--system <file>` | none | The system file, as for the inspector. |
| `--report <file>` | none | Group this `report.json`'s findings. Without it the page is inspected first, in quick mode (`--fast` for the fast tier, `--no-engines` for Chromium only). |
| `--out <dir>` | `itten-packets` | Where `packets.json` goes. |
| `--codeowners <file>` | found | The CODEOWNERS file. By default `.github/CODEOWNERS`, `CODEOWNERS` or `docs/CODEOWNERS` at the top of the git repository `--root` is in (or in `--root`, outside a repository). |

**Causes.** A cause is found through the browser's style sources, as `itten fix` finds a value's place:

- A finding about a CSS value (`spacing-scale`, `spacing-unit`, `type-scale`, `text-resize`, `radius`, `radius-concentric`, `contrast`, `text-wrap-balance`, `text-wrap-pretty`) is caused by the rule whose declaration gives the element that value: `{ "kind": "rule", "file", "line", "column", "selector" }`, the line its selector begins on.
- Any other finding is caused by the element, in the page's file: `{ "kind": "markup", "file", "selector" }`. So is a value no rule of the project sets.
- Where `itten fix` has an auto fix for the finding, each place it edits is a cause too: `{ "kind": "edit", "file", "line", "column" }`. Findings fixed by one edit (one `text-wrap` declaration added to the rule many paragraphs share) are then one packet.
- A cause in text a build step made, in a file git ignores, or from another origin has no file: `{ "kind": "unlocated", "why" }`. A step that timed out is `{ "kind": "run" }`.

**Packets.** Findings that share a cause are one packet, and so are findings joined through a third that shares a cause with each. Every finding is in exactly one packet. A packet has:

- `id` (`p01`, in the order of its first finding), `causes`, and `findings` (each `id`, `check`, `severity`, `fingerprint`);
- `files`: its causes' files and the files its mechanical fixes edit, relative to `--root`;
- `mechanical`: true when `itten fix` has an auto fix for every finding in it; `classes` lists the fix classes;
- `owners`, where the project has a CODEOWNERS file: the owners of its files (for each file, the last pattern that matches);
- `conflicts`: the packets that name one of its files. Two packets that touch the same file conflict;
- `conflictFree`: true when all its causes have files and no other packet names one of them. Conflict-free packets touch disjoint files, so they can be fixed at once.

The command checks its own output before writing it (every finding in one packet, conflict-free packets on disjoint files) and fails if that does not hold. Exit codes: 0, written; 2, the inspection was refused; 64, bad usage.

Claims on packets (a file and a line range with a lease, in `.specialists/board.jsonl`) belong to the board, which is not built yet.
