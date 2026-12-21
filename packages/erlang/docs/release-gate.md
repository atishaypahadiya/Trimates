# Release gate

- **Green runs.** A commit is tagged only when its last <!--n:gate-runs-->5<!--/n--> completed CI runs are all green.
- **Identical trace reports.** The trace reports of those runs, and of a local run on a second machine, must be identical apart from what each finding lists as measured.
- **Planted rows hold.** Every planted row's finding must be present in every run with the same rule, severity and fingerprint, and must never read "timing unreliable". No row with nothing planted may be an error or a warning.
- **One clock-dependent info is set aside.** An info "timing unreliable" on a row with nothing planted is counted, not compared. The gate fails if one row has one in two or more runs, or one run has more than two.
- **Fits hold.** A planted row judged on a fitted heap slope needs a median R² at least half way from the judge's bar to 1, which is 0.95 for the trace's bar of 0.9.
- **Its limit.** The gate compares Erlang's own fixture runs. It says nothing about code outside the fixtures.

## On the v0.1.0 commit

Source: `scripts/release-gate.sh` run on 26 November 2026 against commit 9a18ae9, reading the artifacts of the five CI runs below and a local trace. The CI runs were on GitHub-hosted `ubuntu-24.04` runners with Node 22. The local trace ran on 21 November 2026 on a Mac under macOS 27.3 with Node v25.5.0 and Docker engine 29.8.2. CI ran the gate again on the tag, in the `release-gate` job of run 45830371978 on 26 November 2026, which passed; that job compares the five CI runs and not the local trace. CI does not check the copies of these figures on this page, because run data is not in the tree.

| CI run | Started (UTC) | Trigger | Conclusion |
| --- | --- | --- | --- |
| 44912473102 | 21 November 2026, 14:09 | push | success |
| 44915040697 | 21 November 2026, 14:39 | workflow_dispatch | success |
| 44917435140 | 21 November 2026, 15:06 | workflow_dispatch | success |
| 44920172878 | 21 November 2026, 15:37 | workflow_dispatch | success |
| 44922874323 | 21 November 2026, 16:08 | workflow_dispatch | success |

| Gate condition | Result |
| --- | --- |
| Trace reports identical across the five CI runs and the local trace | 38 reports identical across 6 runs |
| "Timing unreliable" infos on rows with nothing planted | 0 across 6 runs |
| Fit of L05's two planted trace rows, searchProducts and placeCart | R² 1.000 in each of 6 runs, against a bar of 0.9 and a margin of 0.95 |

## On the v0.2.0 commit

Source: `scripts/release-gate.sh` run on 7 December 2026 against commit 769365b, reading the artifacts of the five CI runs below and a local trace. The CI runs were on GitHub-hosted `ubuntu-24.04` runners with Node 22. The local trace ran on 7 December 2026 on a Mac under macOS 27.3 with Node v26.13.1 and Docker engine 29.8.2. CI ran the gate again on the tag, in the `release-gate` job of run 47818480086 on 7 December 2026, which passed; that job compares the five CI runs and not the local trace. That run was green on all 18 jobs. CI does not check the copies of these figures on this page, because run data is not in the tree.

| CI run | Started (UTC) | Trigger | Conclusion |
| --- | --- | --- | --- |
| 47793956675 | 7 December 2026, 09:49 | push | success |
| 47798993966 | 7 December 2026, 10:19 | workflow_dispatch | success |
| 47803590260 | 7 December 2026, 10:47 | workflow_dispatch | success |
| 47808170894 | 7 December 2026, 11:14 | workflow_dispatch | success |
| 47813267032 | 7 December 2026, 11:45 | workflow_dispatch | success |

| Gate condition | Result |
| --- | --- |
| Trace reports identical across the five CI runs and the local trace | 38 reports identical across 6 runs |
| "Timing unreliable" infos on rows with nothing planted | 0 across 6 runs |
| Fit of L05's two planted trace rows, searchProducts and placeCart | R² 1.000 in each of 6 runs, against a bar of 0.9 and a margin of 0.95 |

## On the v0.2.1 commit

Source: `scripts/release-gate.sh` run on 8 December 2026 against commit 786d0c3, reading the artifacts of the five CI runs below and a local trace. The CI runs were on GitHub-hosted `ubuntu-24.04` runners with Node 22. The local trace ran on 8 December 2026 on a Mac under macOS 27.3 with Node v26.13.1 and Docker engine 29.8.2. CI ran the gate again on the tag, in the `release-gate` job of run 48131212654 on 8 December 2026, which passed; that job compares the five CI runs and not the local trace. That run was green on all 18 jobs. CI does not check the copies of these figures on this page, because run data is not in the tree.

| CI run | Started (UTC) | Trigger | Conclusion |
| --- | --- | --- | --- |
| 48102859045 | 8 December 2026, 16:11 | push | success |
| 48108808794 | 8 December 2026, 16:40 | workflow_dispatch | success |
| 48114497418 | 8 December 2026, 17:07 | workflow_dispatch | success |
| 48120114294 | 8 December 2026, 17:35 | workflow_dispatch | success |
| 48125566258 | 8 December 2026, 18:03 | workflow_dispatch | success |

| Gate condition | Result |
| --- | --- |
| Trace reports identical across the five CI runs and the local trace | 38 reports identical across 6 runs |
| "Timing unreliable" infos on rows with nothing planted | 0 across 6 runs |
| Fit of L05's two planted trace rows, searchProducts and placeCart | R² 0.999 or above in each of 6 runs, against a bar of 0.9 and a margin of 0.95 |

## On the v0.2.2 commit

Source: `scripts/release-gate.sh` run on 9 December 2026 against commit 8facc55, reading the artifacts of the five CI runs below and a local trace. The CI runs were on GitHub-hosted `ubuntu-24.04` runners with Node 22. The local trace ran on 9 December 2026 on a Mac under macOS 27.3 with Node v26.13.1 and Docker engine 29.8.2. CI ran the gate again on the tag, in the `release-gate` job of run 48267413840 on 9 December 2026, which passed; that job compares the five CI runs and not the local trace. That run was green on all 18 jobs. CI does not check the copies of these figures on this page, because run data is not in the tree.

| CI run | Started (UTC) | Trigger | Conclusion |
| --- | --- | --- | --- |
| 48246623043 | 9 December 2026, 06:48 | push | success |
| 48250511577 | 9 December 2026, 07:15 | workflow_dispatch | success |
| 48254407300 | 9 December 2026, 07:43 | workflow_dispatch | success |
| 48258472107 | 9 December 2026, 08:11 | workflow_dispatch | success |
| 48262842633 | 9 December 2026, 08:38 | workflow_dispatch | success |

| Gate condition | Result |
| --- | --- |
| Trace reports identical across the five CI runs and the local trace | 38 reports identical across 6 runs |
| "Timing unreliable" infos on rows with nothing planted | 0 across 6 runs |
| "Wait not observed" infos on rows with nothing planted | 0 across 6 runs |
| Fit of L05's two planted trace rows, searchProducts and placeCart | R² 0.999 or above in each of 6 runs, against a bar of 0.9 and a margin of 0.95 |

## On the v0.3.0 commit

Source: `scripts/release-gate.sh` run on 9 December 2026 against commit 0ead1fd, reading the artifacts of the five CI runs below and a local trace. The CI runs were on GitHub-hosted `ubuntu-24.04` runners with Node 22. The local trace ran on 9 December 2026 on a Mac under macOS 27.3 with Node v26.13.1 and Docker engine 29.8.2. CI ran the gate again on the tag, in the `release-gate` job of run 48352335826 on 9 December 2026, which passed; that job compares the five CI runs and not the local trace. That run was green on all 18 jobs. CI does not check the copies of these figures on this page, because run data is not in the tree.

| CI run | Started (UTC) | Trigger | Conclusion |
| --- | --- | --- | --- |
| 48308166504 | 9 December 2026, 13:03 | push | success |
| 48313205405 | 9 December 2026, 13:31 | workflow_dispatch | success |
| 48318382634 | 9 December 2026, 13:58 | workflow_dispatch | success |
| 48323905090 | 9 December 2026, 14:26 | workflow_dispatch | success |
| 48329635873 | 9 December 2026, 14:54 | workflow_dispatch | success |

| Gate condition | Result |
| --- | --- |
| Trace reports identical across the five CI runs and the local trace, "wait not observed" infos compared like any other finding | 38 reports identical across 6 runs |
| "Timing unreliable" infos on rows with nothing planted | 0 across 6 runs |
| Fit of L05's two planted trace rows, searchProducts and placeCart | R² 0.999 or above in each of 6 runs, against a bar of 0.9 and a margin of 0.95 |

## On the v0.3.1 commit

Source: `scripts/release-gate.sh` run on 16 December 2026 against commit 4278378, reading the artifacts of the five CI runs below. The CI runs were on GitHub-hosted `ubuntu-24.04` runners with Node 22. No local trace was run for this release, so the gate compared the five CI runs only.

The tag was made out of order. v0.3.1 was tagged when the commit had its first green run alone, and the `release-gate` job of the tag's run, 49691287684, failed for want of the other four. They were then run on the same commit, and the job passed when it was run again on 16 December 2026. A `v*` tag can no longer be made before the gate holds (`scripts/pre-tag.sh`).

| CI run | Started (UTC) | Trigger | Conclusion |
| --- | --- | --- | --- |
| 49684489158 | 16 December 2026, 00:33 | push | success |
| 49692579529 | 16 December 2026, 01:25 | workflow_dispatch | success |
| 49696878825 | 16 December 2026, 01:54 | workflow_dispatch | success |
| 49700939409 | 16 December 2026, 02:22 | workflow_dispatch | success |
| 49704888000 | 16 December 2026, 02:50 | workflow_dispatch | success |

| Gate condition | Result |
| --- | --- |
| Trace reports identical across the five CI runs | 38 reports identical across 5 runs |
| "Timing unreliable" infos on rows with nothing planted | 0 across 5 runs |
| Fit of L05's two planted trace rows, searchProducts and placeCart | R² 1.000 in each of 5 runs, against a bar of 0.9 and a margin of 0.95 |

A run of CI on the tagged tree has <!--n:ci-jobs-->18<!--/n--> jobs when it is a tag's run: the tests, the trace, the release gate, the list of load forms, one job for each load form but L05, and L05's own longer job. CI checks that count against the workflow file and the load forms.

## On the v0.4.0 commit

Source: `scripts/release-gate.sh` run on 16 December 2026 against commit 02857af, reading the artifacts of the five CI runs below. The CI runs were on GitHub-hosted `ubuntu-24.04` runners with Node 22. No local trace was run for this release, so the gate compared the five CI runs only.

The gate held before the tag was made: `scripts/pre-tag.sh` ran it when the tag was created and again when it was pushed.

| CI run | Started (UTC) | Trigger | Conclusion |
| --- | --- | --- | --- |
| 49731538894 | 16 December 2026, 06:03 | push | success |
| 49740397789 | 16 December 2026, 07:04 | workflow_dispatch | success |
| 49744608849 | 16 December 2026, 07:32 | workflow_dispatch | success |
| 49749174623 | 16 December 2026, 08:01 | workflow_dispatch | success |
| 49753912368 | 16 December 2026, 08:30 | workflow_dispatch | success |

| Gate condition | Result |
| --- | --- |
| Trace reports identical across the five CI runs | 38 reports identical across 5 runs |
| "Timing unreliable" infos on rows with nothing planted | 0 across 5 runs |
| Fit of L05's two planted trace rows, searchProducts and placeCart | R² 0.999 or 1.000 in each of 5 runs, against a bar of 0.9 and a margin of 0.95 |

## Why "wait not observed" was set aside in 0.2.2 only

Source: the gate on commit 5f7840a and control run 48245287422 on 9 December 2026, and run 48282040509 on 9 December 2026 on commit 260e71a, all on GitHub-hosted `ubuntu-24.04` runners with image 20261129.29.1 and Node 22.23.5.

The gate on 5f7840a found an info "wait not observed" on L06's `POST /orders` in 2 of its 5 CI runs. A control then ran the L06 trace alone, ten times on each of two commits, and found it in 2 of 10 runs of v0.2.1. The 0.2.2 gate set the info aside and this page blamed a stall on the runner. That was wrong.

In all four runs the twin had set its wait and the wait had run. The harness matched a wait to a gap by the timer's set time plus its delay, with 1 ms allowed. Node counts a timer's delay on a millisecond clock that can fire it over 1 ms before that sum, so the sum fell after the next attempt and the wait was not matched.

| Run | Twin | Gap between the retries | The wait the twin set | Missed by |
| --- | --- | --- | --- | --- |
| 48232968673 (gate) | clean | 262.1 ms | 262.66 ms | 0.08 ms |
| 48236885996 (gate) | planted | 48.1 ms | 48.74 ms | 0.04 ms |
| 48245287422, v0.2.1 job 8 | clean | 34.8 ms | 34.88 ms | 0.01 ms |
| 48245287422, v0.2.1 job 3 | planted | 56.1 ms | 56.71 ms | 0.05 ms |

From 0.3.0 the harness stamps each timer as it fires and matches a wait on that stamp. Replayed under the new rule, none of the four raw files raises the info. Run 48282040509 then ran the L06 trace 20 times in parallel jobs on 260e71a.

| Twin | Runs with "wait not observed" | Rows |
| --- | --- | --- |
| clean | 0 of 20 | no error or warning in any run |
| planted | 0 of 20 | the same 3 errors and 1 warning in all 20 |

So the gate no longer sets the info aside. An info "wait not observed" must match across the runs like any other finding.

## Quality gates

| Gate | What fails it |
| --- | --- |
| Core pin (`scripts/core-pin-test.js`) | A file of the pinned shared core differs from its recorded SHA-256, or a file is added to or missing from `core/`. |
| Unit cases (`scripts/unit-test.js`) | Any case does not hold. |
| Fixture suite (`scripts/fixture-test.js`) | A planted defect is not caught, or anything else is reported on either twin, decoys included. |
| Fix test (`scripts/fix-test.js`) | An automatic fix does not clear its finding, adds a finding, or leaves a file that no longer parses. |
| CLI test (`scripts/cli-test.js`) | A documented invocation gives the wrong exit code or writes its report in the wrong place. |
| Self-scan (`scripts/self-scan.js`) | Erlang reports any finding on its own repository, or the report is not complete. |
| Hygiene test (`scripts/hygiene-test.sh`) | The commit hygiene check lets through a case it should refuse, or refuses one it should allow. |
| Pre-tag test (`scripts/pre-tag-test.sh`) | A `v*` tag is created or moved while the release gate does not hold for its commit, or a tag the check should leave alone is refused. |
| Load smoke (`scripts/load-smoke.sh`) | A twin does not start, take requests and write its raw output. It is skipped, with a message, when k6 or Docker is absent. |
| README numbers (`scripts/readme-numbers.js`) | A marked number in `README.md` or a page in `docs/` no longer matches its source. |
| Trace (CI job `trace`) | A planted row is not found, a row with nothing planted is reported, or a planted or decoy margin does not hold. |
| Headroom (CI job `trace`) | A load form's clean twin is too busy at a judged step's rate. |
| Load (CI jobs `load` and `load-long`) | A planted step is not found, a margin does not hold, a count's repeats disagree on the verdict, or a twin fails or refuses a request in a form that does not expect that twin's failures. |
| Release gate (`scripts/release-gate.sh`, and CI job `release-gate` on a tag) | Any of the last five runs is not green, two trace reports differ in anything not listed as measured, a planted row is missing or reads "timing unreliable", or a fit does not hold. |

The first ten gates run in `npm test`, and CI's `test` job runs `npm test`. CI runs on every push to `main` and every pull request, except those that change only Markdown, and on every pushed `v*` tag.
