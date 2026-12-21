# Harnesses

Two harnesses confirm the static checks on Erlang's own fixture twins. Their timed verdicts follow the [timing rules](timing-rules.md).

## Trace harness

- **What it runs.** Each fixture form's two twins are served against PostgreSQL in Docker, one request at a time on 127.0.0.1. There are <!--n:trace-forms-->19<!--/n--> trace forms, so one run writes <!--n:trace-reports-->38<!--/n--> reports.
- **What it judges.** Findings come from counts: the statements, rows, calls, bytes and connections of each request, query plans, and attempts at an upstream stub that fails or never answers. Memory is judged on heap slopes over soaks, and cold starts on the first request of fresh processes.
- **Its limit.** It runs on Erlang's own twins only.

## Load harness

- **What it runs.** k6 drives both twins of a form at a fixed arrival rate. There are <!--n:load-forms-->14<!--/n--> load forms. The full suite runs in CI.
- **What it judges.** Each twin is judged against the other, never against an absolute number.
- **Its limits.** It refuses any target that is not a twin it started on 127.0.0.1, and its rates and durations are capped. A defect that both twins have is not seen.
