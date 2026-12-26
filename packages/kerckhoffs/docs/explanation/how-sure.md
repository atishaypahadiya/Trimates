# How sure a finding on Hono or Fastify is

On these two frameworks the route checks point at places to look, and leave the verdict to you. Each of their findings says `Check by hand` with the reason, and doesn't fail a run.

## Why they don't say error yet

A check may call something a problem only when at most 1 in 10 of its reports is wrong on projects it has never seen. None of them has shown that yet: in the measurement below, about 1 in 3 of the reports they were ready to call problems was wrong.

## What was measured

On 25 December 2026, 99 public projects that nobody had tuned the checks for were scanned once. Readers who hadn't worked on the checks read 325 of the reports against the code: at most four problems and one note by hand for each check and project, picked at random.

A report that a careful person could call either way counts as read and not as wrong.

| Check | Reports read | Wrong |
|---|---|---|
| `auth-rate-limit` | 45 | 14 |
| `client-derived-value` | 13 | 6 |
| `costly-unlimited` | 12 | 6 |
| `csrf` | 18 | 4 |
| `deny-by-default` | 11 | 4 |
| `error-detail` | 109 | 23 |
| `flow-order` | 6 | 5 |
| `input-bounds` | 22 | 15 |
| `limiter-spoofable-key` | 21 | 7 |
| `limiter-unmounted` | 1 | 0 |
| `mass-assignment` | 2 | 2 |
| `object-ownership` | 12 | 7 |
| `ssrf` | 6 | 4 |
| `unauthenticated-write` | 47 | 26 |

With fewer than 30 reports read, a check's real share could be far from the one here.

## What they missed

Another reader looked for holes in 100 random routes of the same projects without seeing any findings, and was sure of 19. The checks passed over none of them in silence.

That is a small sample, and most of the 19 were error texts and rate limits.

## What still says error

- **An open route that makes an admin or a member of staff.** This was tried on small apps only: none of the 99 projects had one.
- **A finding `--live` sees on the running app.** It is no longer in doubt.

## Routes that were not judged

A route a check couldn't follow is named with the reason. This is common: `error-detail` could not judge at least 42% of the routes in those projects, and `object-ownership` at least 39%.

## Express and Next.js

Findings there are not weighed this way, and none of these numbers are about them.
