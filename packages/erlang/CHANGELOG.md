# Changelog

## Unreleased

Patterns built at run time, a linear-time engine in the fix, and three rows from axios's own advisories in L09, on fixtures which plant 138 defects: the static checks find all 138; the trace finds 74, with 2 documented expected misses and 62 it does not exercise; the load forms find 33, with 1 documented expected miss and 104 they do not exercise.

- **Added: fixtures.** Two rows in L09, each the pattern a published axios version shipped, with the fixed version's code as the clean twin and a trace step: the `data:` URL pattern of `fromDataURI` in 1.16.1 to 1.19.0 (GHSA-c29m-xwm3-cm6r), quadratic on a run of slashes with no comma, and the trailing-dot trim `/\.+$/` of `shouldBypassProxy` in 1.15.0 to 1.19.0 (GHSA-mghh-pgcx-3jjj), quadratic on a run of dots that does not end the host. `blocking-work` already named both shapes.
- **Added: patterns built at run time.** `blocking-work` reports `new RegExp(...)` or `RegExp(...)` whose source holds request input that was not escaped first: whoever sends the request writes part of the pattern, and a repeat inside a repeat in it makes the match exponential on a few dozen characters of any text. Escaped means `RegExp.escape`, escape-string-regexp, lodash's `escapeRegExp`, a `replace` whose replacement is `'\\$&'`, a function of the project's that returns one of those, or `Number`, `parseInt` and `parseFloat`. The finding is a warning under OVL-13 with `growth` `exponential` and no `degree`. Its fix names `RegExp.escape` when the project's Node has it (Node 24 is the first; read from `engines` in `package.json`, `.nvmrc` or `.node-version`) and escape-string-regexp otherwise. eslint-plugin-security's `detect-non-literal-regexp` and Semgrep report the same line statically; what Erlang adds is the trace. L09-14 is axios's cookie reader before 1.16.0 (GHSA-hfxv-24rg-xrqf) on a route of its own: the trace sends the name `(a+)+$` with a Cookie header of 27 characters and measures the stretch, and the clean twin escapes the name with escape-string-regexp 5.0.0. Two decoys build a pattern around escaped input.
- **Changed: the fix for a slow pattern names a linear-time engine.** Beside rewriting the pattern or limiting the input's length, the guided fix now says whether RE2 (the `re2` package on npm) can run the pattern, and what V8's experimental non-backtracking engine would do. RE2 has no lookaheads, lookbehinds or backreferences; a pattern that uses one is told so and keeps the rewrite, or the length limit where the time is a power of the length, as its fix. V8's engine is a flag on node's command line for the whole process (`--enable-experimental-regexp-engine-on-excessive-backtracks`, which `NODE_OPTIONS` does not accept), and measured on Node 26.13.1 it does not take over a pattern with the `i` or `u` flag, a lookahead or a backreference (`docs/numbers.md`). The claim is held to the engines: `re2` 1.27.2 is a devDependency, and the unit tests compile on it every L09 pattern, every pattern the reader's own cases name and one of each construct the claim turns on, 58 in all. One RE2 is said to run must refuse 50,000 characters of its slow input in under 250 ms and agree with V8 on short inputs; one it is said not to run must be refused or read differently. Running them showed more than the README says: RE2 also refuses a repeat count over 1,000 and the empty class `[^]`, and refuses or reads differently a backslash before a letter that JavaScript reads as the letter (`\Z`, `\A`), and V8's engine stops at a repeat count over 16; the fix says each. V8's side is held the same way on Node 26, through the `l` flag.
- **Changed: installing.** `npm install --omit=dev` is enough to scan, and is what the action now runs. A plain `npm install`, for `npm test`, also fetches re2, a native addon with prebuilt binaries.
- **Fixed: the advice for an app that compresses nothing.** For Fastify it now awaits the registration, since `@fastify/compress` reaches only routes added once it is loaded. For Express it leaves live streams out, whose events would wait in the compressor.
- **Added: compression that does not reach every route.** A Fastify app whose `@fastify/compress` is loaded after a route, or not waited for, was taken for one that compresses. It is now told which routes are left out.
- **Added: Hono.** An app that `@hono/node-server` serves is judged too. Hono has its own compression, so from hono 4.13 on the fix comes as edits. They compress the files it hands out and none of its own answers, and come only where nothing else can answer through the same call.
- **Added: no compression where it gives a secret away.** An app that answers with a secret beside what the caller sent is to check by hand, unless the edits are for its files alone.
- **Changed: `oversized-payload` and the server in front.** Where the repository names Render, Railway or Fly.io, whose own edge compresses, an app that compresses nothing is to check by hand. Elsewhere the report says that a server in front may do it.
- **Fixed: `dynamic-page` sees next-auth 5's session read.** A page that calls the `auth` its project's own module takes from `NextAuth(...)` (`export const { auth } = NextAuth(...)`, then `await auth()`) reads the session, and `force-dynamic` on it is no longer reported. The binding is followed through the import, whatever it is renamed to; importing it without calling it is not a read. L20 named `next-auth` 5.0.0, which was never published, and imported `auth` from the package, which does not export it: its twins are now on 5.0.0-beta.32 with their own `auth.ts`, a lockfile and a tsconfig.
- **Fixed: the release gate judges a commit by its own rows.** `scripts/release-gate.sh` read each form's planted rows from the checked-out files, so judging 0.5.0's commit from a branch that had since planted three rows in L09 reported 15 missing rows and said the gate did not hold. It now reads the commit's own `trace.json` files from git.
- **Trace forms.** A request in `trace.json` can carry `headers`, which L09-14's Cookie header needs.

## 0.5.0

Four additions that read what a deployed app's own code does to its capacity, on fixtures which plant 135 defects: the static checks find all 135; the trace finds 71, with 2 documented expected misses and 62 it does not exercise; the load forms find 33, with 1 documented expected miss and 101 they do not exercise.

- **Added: `client-load`.** It reads React code for load nobody asked for: a `useEffect` that calls the API on every render (CLT-01), `setInterval` polling that goes on in hidden tabs (CLT-02), SWR and TanStack Query hooks on their refetch defaults for an endpoint of the project whose handler reads the database (CLT-03), and a WebSocket that reconnects with no jitter (CLT-04).
- **Added: `dynamic-page`.** For the Next.js App Router without Cache Components: a layout whose request read makes pages under it dynamic that read nothing themselves (RND-01), an uncached fetch on a page that does not read the request (RND-02), and `force-dynamic` or `revalidate = 0` on such a page (RND-03).
- **Added: `deadline-order`.** A fetch, axios, got or pg timeout at or above the deadline of the request that makes the call: Next.js `maxDuration`, a Node server's `requestTimeout`, Fastify's `requestTimeout`, or `connect-timeout` (TMO-05). Retries are counted, from the policy `retry-policy` resolves: a call given less than the deadline is reported when its attempts, the timeout for each and the waits between them reach it (TMO-05, RTY-01). axios-retry is not multiplied in unless `shouldResetTimeout` is true, because it takes every attempt out of axios's one timeout.
- **Added: regular expressions in `blocking-work`.** A pattern whose matching time is exponential in its input, or grows as a power of its length from the square up, matched against request input, is a warning (OVL-13). The power is the number of unbounded repeats in a row over the same characters, and one more when the pattern may start anywhere and the row begins it: `/^\d+\.?\d*$/` is quadratic, and Cloudflare's `.*(?:.*=.*)` is cubic. The finding carries `growth` and, for a power, `degree`, and the unit tests measure each degree as the slope of log time on log length. A quadratic pattern is not reported when the input is cut to 10,000 characters or fewer first, a cubic one at 464 or fewer. Reading a pattern is bounded in size, depth and time, so a pattern written to stall or crash the reader is left unjudged and the scan goes on. Repeats side by side are found through a group that only brackets a sequence, and of several slow shapes in one pattern the worst is the one named.
- **Added: rules.** OVL-13, and two files, `reference/rules/09-client-load.md` (CLT-01 to CLT-04) and `reference/rules/10-rendering.md` (RND-01 to RND-03), with sources S48 to S61. The reference now holds 84 rules in 10 files.
- **Added: fixtures.** L16 (`client-load`, 7 planted defects), L20 (`dynamic-page`, 5), a deadlines form of L07 (7) and six patterns in L09, each with a clean twin and decoys. L09's six have a trace step; the rest are static only.
- **Changed: a load form's bar on its clean twin is on the median.** L09's export step holds its clean twin's longest event-loop stretch to 100 ms. The bar was on every pair, and one release run failed on it: of 30 clean pairs in six CI runs, 29 measured 3 to 44 ms and one 157 ms, a stall on the runner, while the planted twin measured 660 to 673 ms in that run. At one pair in 30, five runs in a row pass only about 43% of the time. The bar is now on the median of the five pairs. Every pair is still printed, and one over the bar is named as an outlier. What separates the twins is held on every pair: the planted twin's stretch must be at least 5 times the clean twin's median.
- **Baseline-affecting.** A project gets the new findings where it has such code: React effects and hooks, App Router pages, stated deadlines, and patterns on request input. No existing fingerprint changes. One finding can go: `retry-policy` no longer counts a got POST as retried because the call or its instance sets `retry`, since got retries a POST only where `retry.methods` names it, so a retry around such a call is no longer reported as layered (RTY-02).
- **Contract changes.** `check` gains `client-load`, `dynamic-page` and `deadline-order`. The extension's `blocking` gains `regex`. A regex finding carries `growth` (`exponential`, `quadratic`, `cubic`, `polynomial`) and, unless exponential, `degree`. `rules` can hold CLT and RND ids. A `deadline-order` finding for retries carries `attempts`. In a trace form, a request can state the `status` it expects and the `rule` its stretch is reported under, and a body can hold `{ $chars, times, before, after }` for a long string. Exit codes are unchanged.

## 0.4.0

Erlang now reads the stack many new apps ship on: supabase-js, row-level security, and functions that run one instance for each request. It adds one check, `rls-cost`, and a supabase-js reader to five checks, on fixtures which plant 110 defects: the static checks find all 110; the trace finds 65, with 2 documented expected misses and 43 it does not exercise; the load forms find 33, with 1 documented expected miss and 76 they do not exercise.

- **Added: supabase-js.** `n-plus-one`, `per-row-writes`, `unbounded-query`, `missing-index` and `oversized-payload` read `client.from('table')` chains and `client.rpc()`: a call per item, a select with no `limit`, `range` or `single`, a page size the client sets, `select('*')` on a list, and filters and sorts on columns the SQL migrations do not index. The client is found from `createClient`, `createServerClient` and `createBrowserClient`, directly or through a project function.
- **Added: `rls-cost`.** It reads `CREATE`, `ALTER` and `DROP POLICY` from the SQL files and reports a policy that calls `auth.uid()`, `auth.jwt()`, `auth.role()` or `auth.email()` bare (HST-01), filters on a column with no index (HST-02), or runs a subquery that names the row's own column (HST-03). The first two are fixed by a new migration.
- **Added: serverless connections in `pool-sizing`.** Where each concurrent request can run in its own function instance, a pool of more than 2 connections is a warning with its `max` set to 1 (HST-05), and so is a pool that connects straight to the database: a Supabase direct host, Supabase's pooler in session mode, or a variable named for the direct connection (HST-04). On any platform, Prisma 6 or earlier through Supabase's transaction pooler with no `pgbouncer=true` is a warning (HST-06). URLs are read from the code and from example environment files such as `.env.example`, never from `.env`.
- **Added: Next.js with no deployment file is read as serverless.** A project that depends on `next`, with no Compose, Kubernetes, fly, serverless or Docker file, has its route handlers counted as functions.
- **Added: rules.** `reference/rules/08-hosted-platforms.md` holds HST-01 to HST-06, with their sources in `reference/SOURCES.md` (S42 to S47). The reference now holds 76 rules in 8 files.
- **Added: fixtures.** L14 (supabase-js, 10 planted defects), L15 (`rls-cost`, 9) and a serverless form of L13 (5), each with a clean twin and decoys. They are static only: no trace or load form.
- **Changed: imports through `@/` and `~/`.** Every check now follows these aliases to a file at the project's root or under `src/`, so helpers imported that way are read. A project's own `tsconfig` paths are still not read.
- **Changed: request input through `new URL(request.url)`.** A value read from `new URL(...)` or `new URLSearchParams(...)` made from the request counts as request input, so a page size taken from a query string in a Next.js handler is reported.
- **Changed: rows used through an object shorthand.** `unbounded-query` follows rows into `Response.json({ rows })` as it does into `Response.json({ rows: rows })`, and it no longer treats a total computed from the rows and stored in a variable as the rows themselves.
- **Added: a `v*` tag cannot be made before the release gate holds.** v0.3.1 was tagged with one green run where the gate needs five, and its `release-gate` job failed until the other four were run. A `reference-transaction` hook (`scripts/pre-tag.sh`, tested by `scripts/pre-tag-test.sh`) now refuses to create or move a `v*` tag unless `scripts/release-gate.sh` holds for its commit.
- **Baseline-affecting.**
  - On a serverless platform, a pool of more than 2 connections used to give one info per platform ("no ceiling"); it now gives a warning per pool, with a new fingerprint. A pool of 1 or 2 gives nothing where it gave that info. A pool whose size cannot be read still gives an info, with a new fingerprint and message.
  - A Next.js project with no deployment file can now get `pool-sizing` findings where it had none.
  - A project that imports through `@/` or `~/`, or that reads page sizes from `new URL(request.url)`, can get findings in code Erlang could not follow before.
  - `unbounded-query`: rows sent through an object shorthand are now an error where they were a warning; a total stored in a variable and then sent is now a warning where it was an error.
  - A project that uses supabase-js, or has row-level policies in its SQL files, gets the new findings. No existing fingerprint of a `pg` or Prisma finding changes.
- **Contract changes.** `check` gains `rls-cost`. The `erlang` extension's `client` gains `supabase-js`, and it gains a `policy` field, set by `rls-cost`. `rules` can now hold HST ids. Exit codes are unchanged. `core/` stays at Kerckhoffs 0.4.1.

## 0.3.1

`erlang <dir>` reports the same findings as 0.3.0, with the same fingerprints, severities and exit codes. The changes are in the load harness, in L09's load form and in the documents.

- **Changed: how L09's export step is judged under load.** The load form sends one export every 4 s and judges the step on the event loop's longest stretch, at 200 ms and three times the other twin's, as it judges signup. It used to send 2 a second and judge the share of avatar requests answered late. At a rate the clean twin can serve, that share stays under its 0.3 bar (0.19 to 0.28 in CI run 48569336262), so it could no longer find the planted export. The static and trace findings for L09 are unchanged.
- **Changed: the load harness records each background request.** `raw.json` lists, for a step's background, when each request started and ended, its status, k6's error text, and whether it was still in flight when the step's time was up. A rate under one a second is now accepted.
- **Fixed: L09's clean twin was over capacity.** The clean twin was given more export work than it could finish: one export every 0.5 s against about 0.7 s of work each, so its exports queued for the whole step and slow runners timed the last ones out, which failed the form (CI run 48548112936).
- **Fixed: k6's output on a failure.** The load harness now waits for k6's stderr to close before it reports "k6 exited", so the message keeps the end of k6's output. It read on the process's exit, when the last lines could still be arriving.
- **Changed: the fixture catalogue's name.** `fixtures/PLAN.md` is now `fixtures/CATALOGUE.md`, since it records the fixtures that exist, and every reference to it is updated, in earlier entries of this file too. `research/first-check.md` and `research/trace-harness.md` are titled design notes. `research/held-out-set.md` is removed from the repository.
- **Baseline-affecting.** None. No fingerprint, rule, severity or exit code moves, and no field of a report is added, removed or renamed. `raw.json` of a load run gains the background records above. `core/` stays at Kerckhoffs 0.4.1.

## 0.3.0

`erlang <dir>` reports the same findings as 0.2.2, with the same fingerprints and severities. Two things change around it: the trace no longer misses a retry wait that was there, and a bad file named on a command line exits 64 with one line.

- **Fixed: "wait not observed" on a wait that was there.** The trace harness now stamps each timer as it fires and matches a retry's wait on that stamp. Through 0.2.2 it matched on the timer's set time plus its delay, and missed a declared wait by under 0.1 ms when Node fired the timer over 1 ms before that sum. That was the cause of the four infos on L06 on 9 December 2026, which 0.2.2 put down to a stall on the runner. Under the new rule the L06 trace showed the info in 0 of 20 parallel CI runs, with the planted rows found in all 20 (run 48282040509).
- **Changed: `--out` is checked first.** A path that is a directory, sits under a file, or cannot be written is refused before the scan, and nothing is written.
- **Changed: config reasons.** An `erlang.config.json` that cannot be read, or is a directory, now says so. Both used to say "is not valid JSON". The run is still refused with exit 2.
- **Changed: harness inputs.** `scripts/compare-reports.js`, both `judge-main.js` scripts and `scripts/docs/blocks.js` name a missing, unreadable or wrong-kind input in one line. `scripts/release-gate.sh --local` says its directory is missing where it used to report that the gate does not hold.
- **Baseline-affecting.** No fingerprint, rule or severity moves. An info "wait not observed" that the trace harness raised on a wait the code did declare goes away. A gap of 20 ms or more with no timer in it is still reported.
- **Exit codes.** These move from 70 to 64, each with one line on stderr in place of a stack trace:
  - `erlang <dir> --out <path>` where the path is a directory, is under a file, or is in a directory that cannot be written.
  - `scripts/compare-reports.js` given a report that is not a JSON object.
  - `scripts/trace/judge-main.js` and `scripts/load/judge-main.js` given a form directory that is missing, or a `trace.json` or `load.json` that is missing, unreadable or not a JSON object.

  Two move from 1 to 64: `scripts/docs/blocks.js` given a page it cannot read, and `scripts/release-gate.sh --local` given a missing directory. A report that cannot be written once the scan has finished stays 70, now with one line and no stack trace. A bad `erlang.config.json` stays 2.
- **Contract changes.** The release gate goes back to requiring an info "wait not observed" to match exactly across the runs; the set-aside 0.2.2 added is removed. The 64 and 70 rows of `docs/CONTRACT.md` are reworded to the text Itten and Kerckhoffs share, and a sentence says a file that belongs to the scanned project refuses the run or makes it partial. The trace's `raw.json` gains a `fired` time on each timer. No field of a report is added, removed or renamed. `core/` stays at Kerckhoffs 0.4.1.

## 0.2.2

`erlang <dir>` reports the same findings as 0.2.1, with the same fingerprints, severities and exit codes. What it prints now writes the names as Erlang and Itten.

- **Changed: printed names.** Finding messages, the lock and harness lines, the generated k6 script's header and the unit labels say Erlang and Itten where they said ERLANG and ITTEN. A message such as "its options or signal come from code Erlang cannot read" differs from 0.2.1 in letter case only.
- **Changed: shared core.** `core/` is now copied from Kerckhoffs 0.4.1 (commit d3edf87). Its fixture scorer sets expected rows aside itself and fails a pair that misses one on either twin, so the fixture test's own layer for that is removed. The scorer can also match a row by endpoint, which Erlang's fixtures do not use. The finding/1 and report/1 schemas are unchanged, and the Itten contract stays pinned at v0.3.5 (f79c18f).
- **Baseline-affecting.** Nothing moves. Every finding keeps its fingerprint, which is built from the check, the place and the kind and never from the message. A tool that matches on message text sees the new letter case.
- **Exit codes.** Nothing moves.
- **Contract changes.** One, in the release gate and not in what `erlang` writes: the gate sets an info "wait not observed" on a row with nothing planted aside, as it does "timing unreliable", because a stall on a shared runner can open the 20 ms gap it turns on. The control is recorded in `docs/release-gate.md`. No report field is added, removed or renamed, and the tool id `erlang` and every enum value stay as they are.

## 0.2.1

`erlang <dir>` and its static checks give the same findings as 0.2.0. This release closes the open items the 0.1.0 entry recorded, all in Erlang's own harnesses and fixtures.

- **Error statuses under load.** The load judge now fails a form when either twin fails or refuses a request, a step's background requests included, as the trace stops on a status of 400 or over. A form says in `load.json` which twin's failures belong to it (`plantedFailures`, `cleanFailures`), and a step can say so for its background alone.
- **Agreement across repeats.** The repeats of a count must agree on the verdict. A mix fails the form and lists each repeat's count. A timed verdict keeps its rule: a mix is the info "timing unreliable" and never fails a run.
- **L09's signup margin.** Both twins hash with PBKDF2 at 800,000 iterations, up from 600,000. The bar stays 50 ms and the margin 100 ms.

  | Form | Quantity | At 600,000 | At 800,000 | Bar |
  |---|---|---|---|---|
  | L09 trace | planted signup stretch (`POST /signup`, `crypto.pbkdf2Sync`), median | 121.96 ms on the Mac (1.22 times the margin), 253.36 ms in CI | median 154.93 ms on the Mac and 217.58 ms in CI: 1.55 and 2.18 times its margin, over the 1.3 the sizing rule asks for | 100 (2x the bar 50) |
  | L09 trace | clean signup stretch, median | 1.48 ms in CI | 1.39 ms on the Mac, 1.49 ms in CI | 25 (half the bar 50) |
  | L09 load | planted signup stretch, median | 258.87 ms in CI | 394.26 ms in CI | 100 (2x the bar 50) |
  | L09 load | clean twin's signup stretch | ≤ 34 ms | ≤ 12.5 ms in CI, median 9.35 ms | 25 (half the bar 50) |
  | L09 headroom | clean twin's main thread at the signup step's rate | busy 0.015 in CI | busy 0.007 on the Mac, 0.014 in CI | 0.2 |

  The Mac figures are from a local trace on 8 December 2026 under macOS 27.3. The CI figures are from run 48013364516 at 600,000 and run 48024826900 at 800,000.
- **A decoy's title.** L09's decoy in `scripts/seed.js` is titled with bcryptjs, the library it calls.
- **Reference pages.** `docs/reference/` lists the commands, thresholds, exit codes, output and config. The pages are generated from the source, and `npm test` fails when they drift.
- **Docs checks.** Every push runs markdownlint, four Vale styles, a link check and the blocks a page marks to run, in a `docs` workflow of its own. It also renders each page through GitHub's Markdown API and parses each mermaid diagram.
- **Recorded evidence.** `docs/explanation.md` explains how Erlang works, and `docs/evidence/umami.json` records one static run of v0.2.0 on an outside project.

## 0.2.0

Erlang now runs as one step in your CI.

- **GitHub Action.** Add Erlang to a workflow with one `uses:` step. It scans the path you give it, uploads the report as an artifact, and fails the job when Erlang reports failing findings. See [In CI](docs/usage.md#in-ci).
- **Front page.** The README is a short front page, and the detail lives in `docs/`.
- **Wording.** Erlang is a verifier for the services coding agents write: it verifies the load, beside Itten for the design and Kerckhoffs for the security.
- **Commit hygiene.** The hygiene check reads every file as bytes, catches a listed term split by regex characters, and refuses private paths at any depth and in any letter case.

The checks, the harnesses and the judges are the same as in 0.1.0.

## 0.1.0

The first release. Built and fixture-tested on Erlang's own fixtures (L01a to L13), which plant 86 defects: the static checks find all 86; the trace finds 65, with 2 documented expected misses and 19 it does not exercise; the load forms find 33, with 1 documented expected miss and 52 they do not exercise. No clean twin reports anything. Recall and precision are 1.00 in each mode, stated over the defects that mode exercises and excluding the documented expected misses, on five consecutive CI runs whose trace reports agree. Nothing is claimed for code outside the fixtures; the held-out set has not been planted or scored. finding/1 and report/1 come from a pinned copy of the shared core, to be re-pinned when it gains expected rows.

### Static checks (`erlang <dir>`)

These read source and configuration only. They run nothing and open no socket. Every finding is finding/1 inside report/1, and each comes with a suggested fix: automatic where it is safe, guided where it is not.

- `no-timeout` (TMO-01): outbound calls with no time limit, through fetch, axios, got, `node:http`/`https` and `pg`.
- `n-plus-one` (DAT-01) and `per-row-writes` (DAT-02): one query or write per item of a list, through `pg` and Prisma. Prisma's batching follows what was observed for 7.10.1.
- `unbounded-query` (STB-04): list reads with no limit, or with a page size the client chooses and nothing caps.
- `pool-sizing` (CAP-08, OVL-11): pools across every process that Compose, Kubernetes or PM2 starts, against the database's connection limit; a pool made per request.
- `retry-policy` (RTY-01, -02, -03, -06) and `retry-budget` (RTY-05):
  - retries with no cap, no backoff or no jitter;
  - retries of replies that cannot succeed;
  - retries stacked at several layers;
  - retries with no limit across requests.
- `missing-index` (DAT-03): filtered, joined and sorted columns, and foreign keys, with no index, read from SQL migrations and `schema.prisma`.
- `pool-exhaustion` (STB-08, -09): a connection not released on every path, or held across a call to another service.
- `blocking-work` (OVL-12): synchronous calls on the request thread. bcryptjs at cost 10 or more is reported in every form, with a guided fix.
- `oversized-payload` (DAT-04, -08, -09): `SELECT *` on many rows, no compression, and page code calling its own service once per item.
- `memory-growth` (STB-05): module-level collections that requests add to and nothing removes from.
- `no-cache` (DAT-06): a read repeated with the same arguments, and an unfronted whole-table aggregate (as info).
- `cold-start` (STB-10): set-up a request does on first use instead of at startup.
- `no-load-shedding` (OVL-02, -03): a server with nothing capping the requests in flight.

Request handlers are found in Express, Fastify, `node:http` and Next.js.

`erlang.config.json` can set:

- `exclude`;
- `handlers`;
- `smallTables`;
- `database.maxConnections`;
- `warmup`: a GET or HEAD path for the cold-start trace.

### Trace harness (`npm run trace`)

- Each fixture's twins are served against PostgreSQL in Docker, seeded at 1x and 10x, one request at a time on 127.0.0.1, at nice 15.
- Findings come from counts: statements, rows, calls, bytes and connections per request; query plans; attempts at an upstream stub that fails or never answers.
- **Memory (L05):** heap slopes over soaks, judged on each twin alone. A leak needs at least 512 bytes a request with a fit of R² 0.9 or better.
- **Cold start (L11):** first-request cost in fresh processes, after a warm-up. The warm-up is the configured route, or else a 404 to a path that does not exist. The report says which ran and that the 404 warms the framework but not the database driver.
- **Event-loop stretches (L09):** judged under the relative timing rule.

### Load harness (`npm run load`)

- k6, which you install yourself, at a fixed arrival rate. It targets only twins the harness started on loopback, with rates and durations capped per step and per run (workstation, CI, and CI long). The full suite runs in CI.
- **Judging:** each twin against the other, never against an absolute number.
  - Counts and shares are judged as measured: statements, rows read, shared blocks, attempts, connections, bytes, failed requests.
  - The heap slope is judged per pair, and a pair counts only with a fit of R² 0.5 or better (the trace's soaks need 0.9).
  - Timed verdicts (latencies, the event loop's longest stretch, late shares, the shedding gap) are judged under the relative timing rule.
- **Headroom:** `scripts/trace.sh --headroom` measures each load form's clean twin, one request at a time: at every step's rate, its main thread must be busy at most 0.2 of the time, or a verdict that compares the twins under load would turn on the machine's speed. CI checks every form.
- **Postgres** is pinned by digest, with a random password per run, and the container is removed afterwards.
- **Local smoke:** `npm test` ends with `scripts/load-smoke.sh`: one load form for a few seconds per twin, priming start included and nothing judged. It is skipped, with a message, when k6 or Docker is absent or Itten's timing lock is active, and it notes when the local k6 differs from CI's (v2.3.0).

### Timing rules

- **Count-based verdicts** never depend on the machine's load.
- **The relative timing rule (c):** for a verdict comparing two conditions measured together. Five repeats; a finding when every repeat clears the threshold, none when no repeat does, and unreliable (info, never failing) for a mix. Pairs alternate twin order. Spread and load average are recorded but gate nothing.
- **Absolute waits** (L06's fixed wait between retries): judged on the delay the code declares, recorded from the twin's timers (the global `setTimeout`, `node:timers`, and `node:timers/promises`' `setTimeout` and `scheduler.wait`), not on a clock; no load average or spread gates it. Retries spaced apart with no timer seen are info, "wait not observed", never clean.
- **Priming start:** before the judged repeats of a timed form, trace or load, each twin is started once with the warm-up and one request per judged route; nothing from it is judged, and its figures are kept in the raw output, marked unjudged.
- **Planted margin:** the fixture suite fails when the median of a planted defect's samples clears its bar by less than 2x (for a share bounded by 1, half way to 1 when twice is past it), or when any one sample falls below the bar.
- **Headroom** is judged on the median of ten measurements a step, one a request, each with the garbage collections inside it; two or more measurements over 0.3 fail outright, and a single one is printed as an outlier with its collection time. It fails only on judged steps; warm-up steps are printed.
- **Decoy margin:** in a timed form, the median of every decoy's samples stays at most half way to its bar on at least one of the bar's conditions, and no single sample reaches the bar; the judges print it on `DECOY` lines.
- **Outliers:** a single sample past a margin but inside the bar is printed on an `OUTLIER` line with its diagnostics, not failed: one-off stalls on shared runners move one sample, not the median. Both margins cover the heap slope too.
- **Diagnostics in CI:** every run uploads the twins' `raw.json`, their logs (every garbage collection) and the database server's log, for the trace, headroom and load jobs.
- **Itten's timing lock:** the harnesses generate no load while it is active. They wait and log every wait (phase, taken, expires, duration). A lock in an unknown format counts as active. A running Lima VM (`limactl list`) counts as a lock too: a benchmark harness on the same Mac runs 2-CPU VMs, and the harnesses wait while one runs, logging the wait with the VM's name; where limactl is absent, as in CI, nothing changes.

### Exit codes

| Code | Meaning |
|---|---|
| 0 | Complete, no failing findings |
| 1 | Failing findings (error or warning) |
| 2 | Refused (unreadable directory or config; for the load harness, k6 missing or over its caps) |
| 3 | Partial with no failing findings; for the harnesses, also a planted defect judged only "timing unreliable" (UNRELIABLE, never a pass) |
| 64 | Bad usage |
| 70 | Internal failure: a crash, not a refusal and not bad input, including a module that fails to load. Stderr says `internal failure` and what failed. (Until now a crash exited 1, which read as failing findings.) |
| 75 | Harnesses only: Itten's lock stayed active, nothing was judged, retry later. `erlang <dir>` never returns it. |

Error and warning fail a run; info never does.

### Release gate

A `v*` tag is cut only when its commit's last five CI runs are green and their trace reports are identical apart from what each finding lists as measured, as is a local run on a second machine (`docs/CONTRACT.md`, "Release gate"; `scripts/release-gate.sh`). Every planted row's finding must be present in all five runs with the same rule, severity and fingerprint, and never read "timing unreliable"; no row with nothing planted may be an error or a warning. An info "timing unreliable" on a row with nothing planted is counted and printed rather than compared, and the gate fails if one row has one in two or more runs, or one run has more than two. CI checks the gate again on the tag.

### Findings

A trace or load finding carries the values its message quotes: `erlang.values.measured` (what the run measured), `erlang.values.declared` (what the code, the fixture or the judge declares) and `erlang.template` (the message with each value as `{name}`). finding/1's `measured` lists the measured paths, so runs are compared by template and declared values without knowing any check. Proposed for the shared format (`docs/CONTRACT.md`).

### Judge fixes

- **Load heap slope (L05):** a slope fitted to noise could previously clear the bar. A pair now counts only when its fit has R² 0.5 or better, for planted and decoy rows alike (CI run 44783787423: L05's decoy orderLines cleared in one pair at 130.5 B/request with R² 0.08).

### Fixture checks

- **The planted twin answers (load):** a load step whose planted twin fails or refuses any request, in any repeat, fails the form, unless `load.json` says why failures belong to it (`plantedFailures`).

- **Fit margin (L05):** a planted row judged on a fitted heap slope needs a fit with room over the judge's R² bar: the median R² at least half way from the bar to 1 (0.95 for the trace's 0.9, 0.75 for the load form's 0.5), and no sample under the bar (`scripts/fit-margin.js`). Under load the samples are a run's repeats; in a trace each run fits once, so the median is taken across runs by the release gate, and one run's fit under 0.95 is printed as an outlier.
- **L05's placeCart soak:** the trace reads the heap at 600, 1,200, 1,800, 2,400, 3,000 and 3,600 requests, not 600 to 1,100: the same 3,000-request span as createOrder's, so collections between readings move the fit less.
- **L09's export (trace form):** the overlay seeds 350,000 orders, not 200,000, so the planted gzipSync's stretch on the Mac is about 150 ms, 1.5 times its 100 ms margin, rather than 86 ms, short of it. The load form is unchanged.
- **Sizing:** margins in milliseconds are sized on the fastest machine in use, headroom and clean-twin limits on the slowest (`fixtures/CATALOGUE.md`).
- **L11's countries:** the seed loads 75,000 countries, not 50,000, so the planted first request under load sits at an estimated 1.5 times its margin on CI rather than 1.13 (fixtures/CATALOGUE.md).

### Harness fixes

- **Database volumes:** each run's database lives in a volume of its own, named and labelled `erlang.trace`, and removed at the end of the run; leftovers of a killed run are removed by the next. Before, the image's anonymous volume was left behind on every run.

### Release gate fixes

- A report lists its own measured run-level paths in `erlang.measured` (the trace's warm-up times), and the comparison drops them as it drops a finding's: until now, the four L11 trace reports differed in every pair of runs on their warm-up times alone, so the gate could not hold.

### Known limits

- **Detection floor (L05).** A leak under about 512 bytes a request (trace), or under three times the clean twin's own retention per pair (load), is not detected. L05's `POST /orders`, about 83 to 215 bytes an order, is kept as a documented expected miss. It is reported on an EXPECTED line, not deleted.
- **Thin margins,** all on Erlang's own fixtures. One crossed on 21 November: L05's placeCart fit read R² 0.89 in CI run 44896867537, and the trace missed the leak; its readings now span 3,000 requests (Fixture checks, above).

  | Form | Quantity | Observed | Bar |
  |---|---|---|---|
  | L05 trace | placeCart's fit | R² 0.89 to 0.95 on four CI runs with readings at 600 to 1,100 requests (0.91, 0.95, 0.94, 0.89); 1.00 on the Mac with readings at 600 to 3,600 | 0.9 |
  | L05 load | createOrder's closest pair | 193 B/request | 203 |
  | L09 load | clean twin's signup stretch | ≤ 34 ms | 50 |
  | L09 trace | planted signup stretch (`POST /signup`, `crypto.pbkdf2Sync`) | median 114.43 ms on the Mac under macOS 27.2 and 121.96 ms under macOS 27.3: 1.14 and 1.22 times its margin, under the 1.3 the sizing rule asks for. Widened in 0.2.1 | 100 (2x the bar 50) |
  | L11 load | decoy price | ≤ 53 ms | 80 |
  | L11 trace, warm-up form | decoy above the baseline | 4 to 7 ms | 20 |
  | L11 trace, fallback form | clean twin's largest extra | 12 ms | 25 |

- **Routes that commit on L11:** a route whose first request writes to the database can read "timing unreliable" in the cold-start trace, because each commit waits on the disk's flush and that wait varies by several milliseconds. The remedy for a trace database is `synchronous_commit = off`, set on the database (trace.json `database`), not in app code; both of L11's forms run with it.
- **The 404 fallback** (a GET and a POST with a small JSON body to a random path that cannot match a route) warms the framework and its body parser, not the database driver. A route whose first request pays for the driver can look cold until a `warmup` route is configured.
- **Stacks:**
  - Node only; no Python set yet.
  - Database access through `pg` and Prisma; Drizzle is not read.
  - postgres.js, mysql2 and Knex pools are not counted.
  - Only Express, Fastify, `node:http` and Next.js handlers are found.
- **Static blind spots,** listed in `fixtures/CATALOGUE.md` under Known gaps:
  - statements built at run time;
  - lists from the client;
  - queue-draining loops;
  - partial jitter;
  - other retry libraries and other pools;
  - growth, repeated work and set-up done through code Erlang cannot follow;
  - an unknown Prisma version (batching assumed).
- **L09-4** (a small synchronous file read) is confirmed statically only, because no trace can separate it from the asynchronous read.
- **L09-5** (bcryptjs's asynchronous hash on every password change) is an expected miss of the trace: it yields between 100 ms slices, so its longest stretch is under the 70% share the trace requires. It is confirmed statically.
- **L12** (load shedding) is testable only under load.
- **The name in capitals.** Some printed messages still write the name as ERLANG. They change in a later release, so that the check and judge code scored for 0.1.0 is not edited before scoring. Changed in 0.2.2.
- **The trace and load judges differ** (an audit of 20 November 2026; no judge changed for 0.1.0). Each form's two harnesses measure different quantities with their own bars, so one can find a defect the other misses. The two marked **for a later release** are to be fixed first.
  - **Marked for a later release: error statuses.** The trace stops on any error status (400 or over) from a judged request; the load judge has no such check, so a twin that answers errors is judged on what it measured. Affects the load forms of L01a, L01b, L02, L03, L08, L09, L10, L11 and L13 (L12 has only its below-the-knee control). Since 0.1.0 a planted twin that fails requests, errors included, fails the fixture check, unless its form says failures belong to it; the clean twin's errors are not checked. Fixed in 0.2.1.
  - **Marked for a later release: agreement across runs.** In the trace, a count must come out the same in every run, and a mix is reported as info. Under load, a count is the median of three repeats with no agreement check, so one odd repeat is outvoted. Affects the load forms of L01a, L01b, L02, L03, L04, L06, L07, L08, L10 and L13. Fixed in 0.2.1.
  - **In-between results:** the trace reports a count in its uncertain band as info; under load a step either clears or reports nothing. L01a, L01b, L02, L04.
  - **Linking to a static finding:** the trace needs the repeated statement on a source line; the load judge links on check, rule and route alone. L01a, L01b, L02, L03, L10.
  - **Severity:** under load a finding that is not linked to a static finding is always a warning; the trace takes the severity from the rule. It matters only for a decoy or an unresolved static finding. Every load form.
  - **One twin against the other:** under load each twin is judged against the other, so a defect both twins have is not seen; the trace judges each twin alone. Every load form.
  - **Small tables:** the trace leaves out tables it declares small (`countries`); under load the countryByName decoy is held off only by the ratio to the other twin. L03.
  - **Defects with no load step:** L02's streamed decoy (`exportEvents`); L04's DAT-01 on `/products/:id/price` and DAT-08 on `/products` (load covers 2 of 4); L06's two RTY-03 defects (`accounts.test`, `recs.test`; a missing wait changes no count); L07, 1 of 10 defects; L08's STB-08 connections kept after the response (`dailyReport`, `importRows`); L09's expected miss, `PUT /password`; L13's `daily` decoy.
  - **Conditions one side lacks:** L06's RTY-06 under load has no condition on the status class (the trace needs a 4xx other than 408 or 429). L09 under load has no share-of-the-request condition and no warm-up run per step (the trace drops its first of six), and its `codes` decoy has no trace counterpart. L11 under load has no warm-up or full collection before a step's first request beyond the priming start, and its bar is 80 ms and 5 times the other twin's against the trace's 20 ms and 3 times a baseline. L05 under load does not check that each heap reading followed a full collection, a pair with too few points simply does not clear (the trace stops), its fit needs R² 0.5 against the trace's 0.9, and the trace's soaks have no margins.
  - **Fixture checks only under load:** headroom and L09's `cleanMax` have no trace counterpart.
- **No load forms for the Prisma twins,** by decision.
- **The held-out set** has not been planted or scored, so accuracy outside the fixtures is not measured.
- **Owner's services only.** The load harness refuses any target that is not a twin it started on loopback.
