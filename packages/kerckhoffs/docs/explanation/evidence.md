# Evidence

Numbers written with a hidden mark in this page's source are recomputed from the repository by `scripts/readme-numbers.js`, which `npm test` runs. The other numbers are measurements, each with its date and source, and continuous integration does not check them.

## What it checks

Version 0.9.0 reports <!--n:checks-->71<!--/n--> check ids: <!--n:checks-static-->70<!--/n--> from reading files, in <!--n:check-modules-->45<!--/n--> modules, and <!--n:checks-live-only-->1<!--/n--> that exists only with `--live`. Each one, with its rules and limits, is in [the checks reference](../reference/checks.md).

- Secrets: `secret-in-repo`, `secret-in-history`, `secret-in-bundle`, `source-map-sources`, `secret-public-prefix`, `google-api-key`, `service-key-in-request`, `secret-fallback`, `secret-in-url`, `pii-in-url`, `dockerfile-copies-env`, `secret-build-arg`, `live-key-in-tests`, and `served-dotfiles` with `--live` only.
- Database rules: `rls-disabled`, `rls-permissive`, `public-key-open-table`, `view-bypasses-rls`, `relation-unprotectable`, `function-definer-exposed`, `function-search-path`, `privilege-column-writable`, `firebase-open-rules`, `firebase-rules-permissive`, and `brief-missing`.
- Sign-in settings: `auth-config`, `auth-implicit-flow`.
- Authorisation on routes: `object-ownership`, `unauthenticated-write`, `client-only-auth`, `jwt-unverified`, `deny-by-default`.
- Trusting values from the client: `mass-assignment`, `client-derived-value`, `input-bounds`, `flow-order`.
- Injection and server-side requests: `sql-concat`, `postgrest-filter`, `shell-exec`, `html-sink`, `unsafe-url-scheme`, `dynamic-eval`, `ssrf`.
- The browser: `csrf`, `cors-origin`, `cookie-flags`, `csp-missing`, `csp-unsafe`, `frame-ancestors`, `hsts`, `nosniff`, `referrer-policy`, `stack-headers`.
- Limits and errors: `auth-rate-limit`, `limiter-unmounted`, `limiter-spoofable-key`, `costly-unlimited`, `error-detail`, `debug-mode`, `secret-in-log`.
- Dependencies: `missing-package`, `lockfile-missing`, `sri-missing`, `known-vuln-dependency`, `dependency-advisory`.

Each finding cites rules from `reference/`, a set of <!--n:rules-->57<!--/n--> rules with <!--n:sources-->127<!--/n--> sources behind them, written so a person can use it without the tool.

## On the fixtures

Each fixture is a planted twin and a clean twin of the same small app, written for this repository. Source: `fixtures/*/defects.json`.

| | Pairs | Planted defects | Decoys that must stay silent |
|---|---|---|---|
| Read as files | <!--n:fixture-pairs-static-->54<!--/n--> | <!--n:planted-static-->279<!--/n--> | <!--n:decoys-static-->323<!--/n--> |
| Run on loopback | <!--n:fixture-pairs-live-->3<!--/n--> | <!--n:planted-live-->37<!--/n--> | <!--n:decoys-live-->13<!--/n--> |
| All | <!--n:fixture-pairs-->57<!--/n--> | <!--n:planted-->316<!--/n--> | <!--n:decoys-->336<!--/n--> |

Every planted defect is caught, no decoy is reported, and the clean twins give nothing but what is planted there to check by hand: `npm test` fails otherwise. The fixtures were written alongside the checks, so this says the checks do what they were built to do, and nothing about code they have not seen.

## On unseen cases

Source: measured on 26 November 2026 by a separate scoring harness, on a held-out set of Supabase and Firebase rule cases, without access to the checks. Not checked by continuous integration.

| Measure | Mode | Result | 95% interval | Method |
|---|---|---|---|---|
| Recall, strict | Brief | 48 of 64 (0.75) | 0.63 to 0.84 | Wilson |
| Recall, strict | No brief | 40 of 64 (0.63) | 0.50 to 0.73 | Wilson |
| Precision, first count | Either | 0.41 | 0.20 to 0.57 | Case-level bootstrap |
| Precision, second count | Either | 0.83 | 0.75 to 0.96 | Case-level bootstrap |

The first counts only findings still present after the owner fixed the case, so most true alarms are already gone from it; the second counts the findings the fix removed as caught defects. The real figure lies between. The README's "64 held-out cases … it caught 48" is the first row.

Three commits written on 26 November change which files make a scan partial. They followed the partial-status reasons from the held-out run, which came back that day. They were not in the scored build. The next held-out measurement counts them as informed by the held-out set.

The held-out set holds 86 cases. 22 were marked seen during development and are left out; the 64 are the rest. Before the 26 November measurement, the set was run 7 times: 5 scored passes, one repeat of a pass with identical results, and one run that crashed before writing a result. Between runs, what came back was counts, split by rule shape, check, verdict and table declaration, and the error text of 2 crashes. On 26 November, the reasons some scans finished partial also came back once. The score without a brief is 40 of 64.

Source for the counts below: the held-out session, 6 December 2026. `scripts/readme-numbers.js` holds the paragraph above to them, and to the table above.

| The held-out set | Count |
|---|---|
| Cases in the set | 86 |
| Cases marked seen during development, left out | 22 |
| Runs before the 26 November measurement | 7 |
| Scored passes among those runs | 5 |
| Partial-status reasons returned | 1 |

## What fails the build

- `npm test`, in the `self-test` workflow on every push: a failing unit test, a planted defect missed, a decoy or a clean twin reported, a suggested fix that leaves its finding, a documented invocation with the wrong exit code, a finding in a scan of this repository, a marked number or a shown command in the README or these pages that no longer matches, or a reference page that differs from the code.
- The `postgres`, `emulator` and `live` workflows: a fixture row that Postgres's policy engine, Firebase's emulators or the running app judges differently from the fixture table. All three ran and passed on tag `v0.3.1`.
- Every scan: a report or finding that does not match the pinned `report/1` and `finding/1` schemas, or a finding that holds a value a check read, such as a key.
