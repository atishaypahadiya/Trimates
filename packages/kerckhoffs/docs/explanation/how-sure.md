# How sure a finding is

Kerckhoffs is measured on projects it wasn't written for. A check that was wrong too often there says `Check by hand` with the reason, and doesn't fail a run.

## A sign and a proof

A sign may lower a report to `Check by hand`, and only a proof may keep one back. A middleware called `requireAdmin` is a sign. A proof is its code, followed to where it refuses whoever is no administrator, before anything is read. What was proved is listed in the report under `kerckhoffs.proved`, with its line.

## The checks turned down everywhere

On 26 December 2026, 624 public projects were scanned, and readers who hadn't worked on the checks read 1,663 of the reports against the code. These checks were wrong in more than half of what was read, with at least 10 read, so they no longer say error:

| Check | Reports read | Wrong |
|---|---|---|
| `client-derived-value` | 11 | 9 |
| `cookie-flags` | 21 | 12 |
| `cors-origin` | 20 | 11 |
| `csrf` | 50 | 44 |
| `dockerfile-copies-env` | 28 | 16 |
| `dynamic-eval` | 29 | 26 |
| `html-sink` | 60 | 57 |
| `input-bounds` | 65 | 50 |
| `live-key-in-tests` | 13 | 8 |
| `mass-assignment` | 15 | 12 |
| `missing-package` | 60 | 40 |
| `object-ownership` | 12 | 11 |
| `secret-fallback` | 60 | 36 |
| `secret-in-history` | 13 | 11 |
| `secret-in-log` | 60 | 49 |
| `secret-public-prefix` | 10 | 7 |
| `shell-exec` | 60 | 59 |
| `sql-concat` | 60 | 55 |
| `unauthenticated-write` | 34 | 28 |
| `unsafe-url-scheme` | 60 | 60 |

`cookie-flags` was added on 27 December. Its numbers are from the 250 of those projects that no fix was made from.

`secret-in-repo` is to check by hand where only a variable's name says the value is a secret, and where a key is in a test, an example, a script or a document. A key in the code or in an environment file is still a problem.

What a file reports is to check by hand where nothing starts or imports it. So are `error-detail`, `costly-unlimited` and `auth-rate-limit` in an app that refuses each request not sent to localhost, `csp-missing` where nobody signs in and nothing can be changed, and `secret-in-url` where the link is signed for one file or used once.

Each of them says what was seen, and what is open of that one place. `sql-concat`, `shell-exec` and `dynamic-eval` still say error where the code shows a value go from the request straight into the query, the command or the code, with no schema, test or function on the way.

A finding seen on the running app, by `--live` or in a Trimates run, is still a problem. The other checks were right more often, or too few of their reports were read to say.

## Good practice

`referrer-policy`, `nosniff` and `brief-missing` name something worth doing. Their findings open with `Good practice, not a problem`, are info, and don't fail a run, whether they were read in the code or seen on the running app.

## Hono and Fastify

On these two frameworks the route checks point at places to look, and leave the verdict to you. Each of their findings says `Check by hand` with the reason, and doesn't fail a run.

### Why they don't say error yet

A check may call something a problem only when at most 1 in 10 of its reports is wrong on projects it has never seen. None of them has shown that yet: in the measurement below, about 1 in 3 of the reports they were ready to call problems was wrong.

### What was measured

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

### What they missed

Another reader looked for holes in 100 random routes of the same projects without seeing any findings, and was sure of 19. The checks passed over none of them in silence.

That is a small sample, and most of the 19 were error texts and rate limits.

### What still says error

- **An open route that plainly makes an admin.** This was tried on small apps only: none of the 99 projects had one.
- **A finding `--live` sees on the running app.** It is no longer in doubt.

### What plainly makes an admin

No check of the caller was seen, and the code shows one of these:

- A new account with a password goes into a table named for admins, staff, moderators or operators.
- A sign-up, such as `POST /register`, writes such a role in the code: `role: 'admin'`, `isSuperuser: true`.
- A sign-up takes the role from the request, and nothing in the code limits which.

It isn't an error when something may limit it or couldn't be read: a list of roles, a setting, an invitation, the first account only, a row that belongs to a team. Nor is the role `owner` or `manager`, which often means an ordinary account.

A new row in `employees` or `team_members` is never an error. The route is named as not judged, or as one to check by hand.

### Routes that were not judged

A route a check couldn't follow is named with the reason. This is common: `error-detail` could not judge at least 42% of the routes in those projects, and `object-ownership` at least 39%.

### Express and Next.js

The numbers in this part are not about them. What the first table lists is turned down there too.
