# Timing rules

- **Counts never depend on the machine.** A verdict that rests on a count is judged as measured.
- **The relative timing rule.** A timed verdict compares two conditions measured together and needs at least <!--n:repeats-->5<!--/n--> repeats. It is a finding when every repeat clears the threshold, nothing when none does, and an info "timing unreliable" for a mix. That info never fails a run.
- **Declared waits.** A fixed wait between retries is judged on the delay the code declares, recorded from the twin's timers, and not on a clock.
- **Margins on the fixtures.** The fixture suite fails when the median of a planted defect's samples clears its bar by less than twice, or when a decoy's median comes more than half way to its bar.
- **Headroom.** At every load step's rate, the clean twin's main thread must be busy at most <!--n:headroom-max-->0.2<!--/n--> of the time on the median of ten measurements, and two or more measurements over <!--n:headroom-one-->0.3<!--/n--> fail outright.
