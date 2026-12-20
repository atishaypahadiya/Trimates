# Timing

Most of what Itten reports is geometry and colour, which come out the same on a fast machine and a slow one. A few findings rest on a time measured while the page runs. This page explains when such a finding can fail a run, and why. The rule itself is in [`docs/CONTRACT.md`](../CONTRACT.md#timing-findings), and the values are in the [reference](../reference/checks.md).

## Which findings are timed

- **Long animation frames** (`frame-timing`): three or more frames over 50 ms for one element while it is hovered, focused, clicked or scrolled.
- **The watch load** (`page-load`): a page that never goes still, keeps the main thread busy, or adds elements after it has gone still.
- **Flashes a hover, a focus or a click starts** (`flash`), which the motion pass sees on its own clock.

A script's flashes after load are not timed. They are counted on a clock only the inspector advances, one frame at a time, for 5 s of page time, so the count is the same on any machine and in every run, and it can fail a run on a busy machine too.

## Why a busy machine cannot fail a run

Load on the machine slows the browser being timed, and it slows every measurement by about the same amount. Three measurements that agree are then three measurements of the load, not of the page. The contract records the case that showed it: a scroll handler doing fixed work measured 8 ms a frame unthrottled, and 143, 151 and 150 ms with the CPU throttled 20 times, every frame long in all three.

So a timed verdict counts only on a machine that passes two tests, before the timed phase and after it:

- the 1-minute load average is below half the CPU count;
- the browser is not drawing in software (SwiftShader, llvmpipe or softpipe).

On such a machine one measurement is made. Where it raises a timing finding, the phase runs twice more, measuring only. Over the limit in all three, the finding counts; in some, it is `info`, "timing unreliable"; in none, there is no finding. On a machine that fails either test nothing is repeated, and every timing finding is `info`. An `info` finding never fails a run, and its `timing` field says why it was set aside.

This is why the same page can give a warning on a quiet Mac and `info` on GitHub's runner, whose browser draws in software. [docs/evidence.md](../evidence.md#the-test-print-run-by-run) shows four such findings on the test print.

## The settle window

Before measuring, the inspector times a short CPU benchmark and scales how long it waits for the page to go still: 500 ms of stillness on a machine at a benchmark index of 1600 or more (Lighthouse's high-end desktop), up to 1.5 s on a slower one, and no wait past 15 s. The step limits in the [reference](../reference/inspect.md#limits) are scaled the same way. The watch load then looks for elements that arrive after the page went still. Later loads wait for those elements, so the measurements include them.

## The slowed CPU

`frame-timing` is measured twice: at full speed, and with Chromium's CPU slowed to a reference device with a benchmark index of 400. A page that is smooth on a fast laptop and drops frames on a slower phone is found by the second pass.

## The timing lock

While Itten times anything, it holds a lock file, `timing-<pid>.json`, so a load generator on the same machine can wait instead of skewing the measurement. The lock exists only during the two timed phases, the benchmark with the watch load and the motion pass; the parallel jobs and the crops run without it. Itten never waits for anyone; the lock is for the other tool to read. The format, the directory and the expiry rules are in the [reference](../reference/lock.md) and in [`docs/CONTRACT.md`](../CONTRACT.md#the-timing-lock).
