# How it works

Itten judges the page a browser rendered, not the source that produced it. This page explains how a run gets from a URL to a report, and why it is built that way. Every flag, check and threshold named here is listed in the [reference](../reference/README.md).

```mermaid
flowchart TD
  in["A served URL, and the project's system file if there is one"]
  alone["Benchmark, watch load and breakpoint scan, run alone"]
  jobs["Jobs in parallel, each a fresh load: every width, 200% text, 2x pixels, WebKit and Firefox, resizes"]
  crops["Crops of each finding, taken with the page held still"]
  motion["Motion and frame timing, run alone"]
  out["report.json, report.html, crops and an exit code"]
  fix["itten fix: mechanical fixes, each inspected again"]
  packets["packets.js: findings grouped by cause and file"]
  in --> alone --> jobs --> crops --> motion --> out
  out --> fix
  out --> packets
```

The timing lock is held during the two phases that run alone and at no other time; [timing](timing.md) explains why.

## No taste of its own

Itten ships no palette, typeface, curve, background or template, and nothing in it applies a value on its own. The project's brief and inspiration set the taste, the protocol turns them into a system file, and the inspector measures whether the build keeps to it. Without a system file, values are judged against each other: how many distinct sizes, gaps and radii the page uses, and which are a pixel or two apart.

## What a run measures

- **Widths.** Quick mode, the default, measures 320, 768, 1440 and 1920 px and the width on each side of every breakpoint between them. `--full` measures every 40 px from 320 to 1920 px, <!--n:full-widths-->41<!--/n--> widths, and every width quick mode measures. `--fast` measures 320, 768 and 1440 px. Breakpoints are where layouts break, so the widths beside them are measured rather than a fixed list alone.
- **Fresh loads.** Every width of every pass is a new load in a browser context of its own, so no job sees another's storage or a layout left over from a resize. Up to `--workers` jobs run at once, and the findings are the same on any number of workers.
- **Passes.** The layout sweep runs in light at the default text size. Contrast and fonts run at 320, 768 and 1440 px in light and dark. Overflow, clipping and overlap run again with the browser's default text size doubled to 32 px. Hairlines run again at a device pixel ratio of 2. Motion runs last, with motion allowed and with `prefers-reduced-motion: reduce`.
- **Resizes.** Some pages break only after the window changes size, so the layout is checked again on a page loaded at one width and resized to another, across each breakpoint in both directions.
- **Engines.** Chromium runs every check. WebKit and Firefox repeat the layout checks that do not need a scale, as a second opinion on geometry that engines draw differently. An engine that is not installed or does not start is named in `engines.notRun` with the reason, and the run goes on.

## Rendered pixels

Contrast is judged against what was drawn, not against the computed background colour. The page is screenshotted with all text made transparent, the background is sampled across each line of text, and the text colour, with its opacity, is composited over each sample. This sees images, video, gradients, canvas and WebGL behind text, which computed styles cannot.

## Pages that move

- **Captures.** Every screenshot and crop holds the page first: its animation frames wait, and CSS and Web Animations are paused. Each crop names the frame it was held at, so a crop shows what was measured.
- **Contrast over a moving background.** Where the pixels behind text change, contrast is judged across <!--n:frames-->12<!--/n--> fixed frames, <!--n:frame-gap-->20<!--/n--> animation frames apart, on a clock that only the inspector steps. The verdict is the second lowest of the twelve, so one unreadable frame is left out and two are reported. An animated image, and a scene that draws from the network or a worker's timer, cannot be held this way.
- **Flashes.** A script's flashes are counted over <!--n:flash-seconds-->5<!--/n--> s of page time on a controlled clock, so the count is the same on any machine.

## Comparing runs

A finding's fingerprint names the check and the place, never a value measured at run time, so the same defect has the same fingerprint in every run and on any set of widths. The Action compares a pull request's run with a committed baseline by fingerprint, and reports what is new and what was fixed.

## Fixes and packets

- **`itten fix`.** The classes are px to rem, a compounded `em` size to its step, a value one step off its scale, a no-break space before a separator, `text-wrap`, and the reduced-motion guard. Each fix is inspected again and reverted if its finding remains or a new one appears. A value moves to a step only when exactly one step is within the tolerance, <!--n:tolerance-->1<!--/n--> px by default.
- **How far an edit reaches.** A rule is edited only when the edit changes at most <!--n:allowance-->2<!--/n--> elements that do not have the finding. Anything wider, any value whose source is build output or ignored by git, and any choice between two steps is guided: Itten names the place and writes nothing.
- **Packets.** `inspector/packets.js` groups a run's findings by root cause and by the files a fix would touch. Every finding is in exactly one packet, and a packet marked conflict-free shares no file with another.

## Where things are

```text
ITTEN.md          The entry file for a project: the loop, precedence, install, the Action, overrides.
action.yml        The GitHub Action: the inspector on every pull request.
protocol/         The four steps: teardown, system, craft and inspect.
inspector/        inspect.js and its parts, fix.js, packets.js and the timing lock.
schema/           The schemas for a system file, overrides, report/1 and finding/1.
skills/itten/     Itten as an Agent Skill, assembled from the repository by scripts/skill.js.
fixtures/         The test print, its clean twin, and a page for each test in scripts/.
scripts/          check.js, the test scripts, the reference generator, the fixture server and the Action's steps.
docs/             CONTRACT.md, the reference, these explanations and the evidence.
reference/        The cited rules corpus.
library/          Earlier research on colour, type, icons and texture; used only when a brief asks.
research/         Inspector summaries of real pages, the override telemetry, and the results the README cites.
ROADMAP.md        Each version's scope and the test it has to pass.
CHANGELOG.md      What changed in each version.
```

The protocol's craft step has <!--n:craft-rules-->31<!--/n--> up-close rules, and the reference corpus has <!--n:reference-rules-->135<!--/n--> rules with IDs, strengths and evidence levels.
