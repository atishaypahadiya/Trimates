# Numbers

These pages describe version <!--n:version-->0.5.0<!--/n-->, as tagged.

A number written with a marker in the source of `README.md` or of a page in `docs/` is compared with its source by `scripts/readme-numbers.js`, which `npm test` runs, so CI's `test` job fails when one drifts. Each table says which of its numbers are checked that way.

The release gate's results on the v0.1.0, v0.2.0, v0.2.1, v0.2.2, v0.3.0, v0.3.1 and v0.4.0 commits are in [release gate](release-gate.md).

## The fixtures

Source: the `fixtures/` tree on the 0.5.0 branch, counted on 16 December 2026. These are counts of files and entries, so they do not depend on a machine. CI checks every number in this table.

| Quantity | Count |
| --- | --- |
| Defect classes (L01a to L20) | <!--n:classes-->18<!--/n--> |
| Twin pairs with a defects file | <!--n:pairs-->27<!--/n--> |
| Planted defects | <!--n:planted-->135<!--/n--> |
| Decoys, present in both twins, that must not be reported | <!--n:decoys-->192<!--/n--> |
| Trace forms | <!--n:trace-forms-->19<!--/n--> |
| Load forms | <!--n:load-forms-->14<!--/n--> |

## Coverage per mode

Source: a recount on 26 November 2026 from the fixtures' defects files, the trace and load forms, and the reports of the five release runs of 21 November 2026 on GitHub-hosted `ubuntu-24.04` runners, recorded in the opening of `CHANGELOG.md`. CI derives the planted total and the documented expected misses from the fixture files. It compares the found and not-exercised counts of the trace and load rows with the changelog's sentence and checks that each row adds up to the planted total. It does not derive those four counts again, because the run reports are not in the tree. The script that would is planned for a later release.

The 24 defects that 0.4.0 added (L14, L15 and L13's serverless form) and the 19 that 0.5.0 adds in L16, L20 and L07's deadlines form are static only, so the trace and load rows count them as not exercised. L09's six patterns have a trace step, and the trace row counts them as found: CI run 49876531761 on 16 December 2026 traced all six, each holding the event loop for 312 ms to 673 ms at a stretch on the median.

| Mode | Planted | Found | Documented expected misses | Not exercised |
| --- | --- | --- | --- | --- |
| Static | <!--n:planted-->135<!--/n--> | <!--n:static-found-->135<!--/n--> | 0 | 0 |
| Trace | <!--n:planted-->135<!--/n--> | <!--n:trace-found-->71<!--/n--> | <!--n:trace-misses-->2<!--/n--> | <!--n:trace-none-->62<!--/n--> |
| Load | <!--n:planted-->135<!--/n--> | <!--n:load-found-->33<!--/n--> | <!--n:load-misses-->1<!--/n--> | <!--n:load-none-->101<!--/n--> |

No clean twin reports anything. Recall and precision are 1.00 in each mode, stated over the defects that mode exercises and excluding the documented expected misses. These figures describe Erlang's own fixtures and nothing else.

## The signup margin

Source: a local trace on the Mac on 8 December 2026 under macOS 27.3, and CI run 48024826900, recorded in the 0.2.1 entry of `CHANGELOG.md`. CI compares the two medians with the changelog's row. The ratios are those medians divided by the margin.

| Row | Mac | CI | Margin | Sizing rule |
| --- | --- | --- | --- | --- |
| L09 trace, planted signup stretch (`POST /signup`, `crypto.pbkdf2Sync`), median | <!--n:signup-mac-->154.93<!--/n--> ms, 1.55 times the margin | <!--n:signup-ci-->217.58<!--/n--> ms, 2.18 times the margin | 100 ms, twice the bar of 50 ms | 1.3 times the margin |

## The export stretch

Source: CI run 48575886790 on 10 December 2026, which ran the L09 load form three times as it stands and three times with the twin held to one CPU, five repeats each. CI does not check the copies of these figures on this page, because run data is not in the tree.

| L09 load, the event loop's longest stretch, 15 repeats | Lowest | Median | Highest | Bar |
| --- | --- | --- | --- | --- |
| Export, planted twin | 660 ms | 667 ms | 981 ms | 200 ms, and 400 ms on the median |
| Export, clean twin | 3 ms | 21 ms | 49 ms | at most 100 ms |
| Export, clean twin held to one CPU | 13 ms | 29 ms | 46 ms | at most 100 ms |
| Signup, planted twin | 340 ms | 349 ms | 412 ms | 50 ms, and 100 ms on the median |
| Signup, clean twin | 5 ms | 9 ms | 13 ms | at most 25 ms on the median |

Signup's bar stays 50 ms because the planted margin is twice the bar, 100 ms, and the fastest runner's planted stretch across these runs, 242 ms, clears it 2.4 times. Held to one CPU, the clean twin's signup stretch reached 91 ms, which does not count against the bar: the quota pauses the process in 100 ms slices, and with no quota the clean twin peaks at 13 ms.

The clean twin failed no request in any of the 30 repeats, and its three exports in a step each took the same time. Through 0.3.0 the export step was judged on the share of avatar requests answered late, at 2 exports a second, which asked the clean twin for more than it could finish.

Through 0.2.0 the same row read 114.43 and 121.96 ms on the Mac, under the sizing rule. The verdict was right in every run. The other thin margins are listed in `CHANGELOG.md` under the release's known limits, and in [known limits](known-limits.md).

## Regular expressions

Source: one run on 16 December 2026 on the Mac, Node 26.13.1, timing `RegExp.prototype.test` once per input. These are the figures `blocking-work`'s messages and OVL-13 quote; they are one machine's, and the growth is what matters.

| Pattern | Input | Time |
| --- | --- | --- |
| `/^(a+)+$/` (exponential) | 24 `a` and a `!` | 79 ms |
| `/^(a+)+$/` | 28 `a` and a `!` | 1.3 s |
| `/\s+$/` (quadratic) | 10,000 spaces and an `x` | 42 ms |
| `/\s+$/` | 100,000 spaces and an `x` | 4.1 s |
| `/^\d+\.?\d*$/` (quadratic) | 100,000 digits and an `x` | 3.0 s |
| `/.*(?:.*=.*)/` (cubic) | 464 `a` | 20 ms |
| `/.*(?:.*=.*)/` | 2,000 `a` | 1.4 s |
| `/.*(?:.*=.*)/` | 4,000 `a` | 10.8 s |
| `/^(a+b)+$/` (linear) | 100,000 `a` and a `!` | 0.1 ms |

The degree `blocking-work` reports is checked by measurement in `scripts/unit-test.js`: each pattern on its slow input at three lengths, each twice the last, and the slope of log time on log length. On this run the quadratic patterns measured 1.81 to 2.01, and the cubic ones 2.83 to 3.03, Cloudflare's among them at 2.90.
