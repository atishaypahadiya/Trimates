# Changelog

Each section is the release's notes, as published.

## 0.9.0 (unreleased)

When Kerckhoffs says there is a problem, it is right more often, because it follows a value or a request through the code first. On 96 projects it had never seen, about 3 in 10 of the problems read were still wrong.

### Baseline-affecting

- **In a throwaway copy, `object-ownership` also tries a change as another person.** It makes a record as one test account, changes it as the other, and reads it again. It is reported only where the record then holds what the other account sent, and only tried where the code shows that the request reaches no other record.
- **Most checks read more before they speak.** Some findings go away, some are now to check by hand with the reason, and some are new. Findings that stay keep their fingerprints.
- **A fix speaks the language of the framework that serves the route.** It names `hono-rate-limiter` in a Hono app, `@fastify/rate-limit` in a Fastify app and `@nestjs/throttler` in a Nest app, and no package where more than one server could be meant.
- **A report names what stands before the route.** A sign-in, a role, a limit or a helper that is given the record and the caller is named with its line, for you to look at. None of them makes a report go away by standing there.
- **`cookie-flags` is to check by hand**, like the 19 checks before it ([how often it was wrong](docs/explanation/how-sure.md)).
- **Good practice is said apart.** `referrer-policy`, `nosniff` and `brief-missing` are info and no longer fail a run.
- **A report says what it saw, and no more.** `dependency-advisory` names the other advisories of one pin and a version that none of them covers, and says when the lockfile is out of date. The header checks name the server or the file that sets none. `secret-in-url` and `pii-in-url` say whether the address is of a request or opens in the browser. A by-hand report opens with what is in the code.
- **`secret-fallback` says nothing of a setting about a secret** where the name and the value both say so, as `JWT_EXPIRES_IN` with `7d`.
- **`secret-in-repo` is to check by hand** where only a name says the value is a secret, or where the key is in a test, an example, a script or a document.
- **A name no longer keeps a report back.** Where the code only looks safe, by a word, a path or a call whose answer was not followed, the report is now to check by hand with that reason. This makes the by-hand list longer. What a followed piece of code does prove is listed in `kerckhoffs.proved`, with its line.
- **Svelte and Vue pages are read whole.** A value with braces inside it, a link whose address stands on a line of its own, and a value the page is handed from outside are now reported to check by hand. So are a page held as text, what the browser kept, and what another module gives.
- **"Administrators only" now depends on which role is asked for.** A check for a customer, a member or the owner of a team is reported to check by hand.
- **A refusal counts only where every request passes it.** One inside a condition, one whose answer is not used, and a comparison that does not settle whose the thing is no longer keep a report back. A sign-in by a header, a limit that counts nothing and a guard known only by its name are reported again.
- A part of a value that cannot be followed no longer disappears beside a fixed part. A query, a command, a link, markup or evaluated code built from what a package's class gives back, such as `${new Filter(input).parse().sql || 'true'}`, was taken for written in the code; it is reported by hand again. The same holds for what a callback of `replace()`, `catch()` or `Array.from()` gives, getters, `||=`, names filled by taking a list apart, and options spread after `shell: false`.
- A check of the caller now has to stand before everything a route does, and not only before the first thing. `if (user) await log.create(...)` followed by an update for everyone was taken as proved; so was a second record that nothing held to the caller, a session given after a branch that asks for a password, and an answer sent before the refusal. Each is now left for a person, with the line that was not seen to be held.
- A route that signs in whoever opens its address is no longer called safe from forged requests because it reads no cookie, and the reason given for the others now says which of the two holds: a header is asked for, or no cookie is read.
- **A `SameSite=Lax` cookie is enough for a form on Hono and Fastify**, as `Strict` was, where the code sets it on the cookie that knows the user and no other host shares the domain. A GET that changes something is still reported: a link brings such a cookie along.
- What is to check by hand now opens with what was seen and says what was not followed, in `csrf`, the cookie, origin, limit, amount and payment checks.
- **`auth-rate-limit` asks for evidence of a sign-in.** An address that only holds the word session, token or refresh is to check by hand, and what a script can try is read from what the route is sent. A limit that stands there is named with its line instead of being called missing.
- **`flow-order` reports a payment state taken from an event nobody signed**. A row that is paid only where an amount is 0 is to check by hand.
- **A refusal that stands there is named.** Where something answers 400, 401, 403, 415 or 429 before the place, and what for was not judged, the value, amount, whole-body, forged-request and limit checks say so with its line, in place of saying that no check was found.
- `limiter-spoofable-key` is a warning on Express and Next.js where the limit guards neither a sign-in nor something that costs money, and names the `trustProxy` or the setting that lets the sender choose.
- `client-derived-value` names the guard a handler asks and its line, and says so where an owner picks rows and is not written.
- A list, a `Set`, a `Map` or an object that is filled at another place than under its own name, in a method, through a second name, in a function or a file that it is given to, is followed there. Where nothing is seen to fill it, that is said, and it is not taken for written in the code.
- An object or a list of the code that is handed to a function that is not followed, `_.merge(conf, req.body)` or `Object.defineProperty(conf, ...)`, or that is put in a list or an object that goes there, is no longer taken for written in the code after that, unless what gets it only reads.
- A sanitizer counts as one only with settings that are read whole and known to be harmless. `DOMPurify.sanitize(html, { ADD_TAGS: ['script'] })`, `sanitizeHtml(html, { allowedTags: false })` and the like are reported by hand, and so is every use of DOMPurify in a project that calls `setConfig()` or `addHook()`.
- A field, a list or a `Map` is taken for written in the code only where every place that names it is one of the forms that only read.
- A `Dockerfile` whose last stage copies an environment file by a name with a variable in it, such as `COPY .env.$APP_ENV .env`, is reported.
- `jwt.verify()` with a callback counts as a refusal only where the callback refuses on an error, and `express-rate-limit` as a limit only with a limit that is low enough and a key that stays the same.
- A field that a class made from another one changes, in any file, no longer counts as written in the code.
- Changing the defaults of `sanitize-html` or `xss` anywhere in a project puts every call of it by hand, also one with no settings.
- A redirect whose host is compared after it was resolved against an address, and that is sent on as it came, is by hand: `https:evil.example` passes such a check, and leads to another site from a page served over http. The fix that is named now goes to the address that was compared.
- `--live` takes an answer as the route's own only where the app answers a path it does not have in another way, now in every framework. An Express router that hangs under another path than its file says answered 404, and `unauthenticated-write` and `auth-rate-limit` read that as the route's own answer.
- The library's own `defaults` count as harmless settings of `sanitize-html`, and only those of the library itself.
- An error that is thrown on, or dropped, inside what a route sends is no longer reported as sent to the client.
- A package for cookies that is imported and never used no longer makes an app one that knows its users by a cookie.
- Names and values that are put in an object or a `Map` as the code runs are followed through `Object.entries()`, `Object.fromEntries()`, `Map` and `Promise.allSettled()`.
- **Five kinds of protection no longer count as proved, and end to check by hand:** tries counted in the project's own code, a list of allowed hosts, a role in a team, a number held between two ends in the handler, and a password checked in a helper. So do a payment looked up first, a header set on one route alone, and an Express app that reads only JSON. Code that does these right is now listed too, and the repaired half of our own test pairs says so.
- **A value typed for a command is to check by hand** where the file also answers requests or other code names it.
- **Files that do not parse, and code in a folder called `vendor`, are no longer passed over** for SQL, shell commands and links: each kind is one report to check by hand.
- **A committed file is no longer skipped when a secret's value is also a word in its name**, such as a password `production` in `.env.production`.

### Added

- **`--time <seconds>`** gives the whole run a time. What there is no time for is left, and the report says how many routes that is.
- **`route-callers`.** One note for a project, with every route whose code never asks who is calling. The routes where it does are in the report with the line of the check. It reads Express and Next.js.
- **Five checks for what a route gives away**: `unauthenticated-read`, `password-hash-sent`, `mail-relay`, `sign-in-unproven` and `redirect-filter` ([what each finds](docs/reference/checks.md)).

### Fixed

- With `--live` or `--live-db`, a Hono or Fastify project is followed once, for the probe and the report. It was followed twice, and a large one ran out of time or memory.
- In a Next.js route, a function handed `await request.json()` or `await params` is followed. Such a call was not read as one.

### Exit codes on existing projects

- **1 to 0** where only findings that are now info or gone made it fail.
- **0 to 1** where one of the new checks finds a problem.

## 0.8.0 (2026-12-27)

The route checks now read apps built on Hono and Fastify. What they find there is something to check by hand and not an error, because on 99 projects they had never seen, about 1 in 3 of the problems they reported was wrong ([how sure a finding is](docs/explanation/how-sure.md)).

### Baseline-affecting

- **Checks that were wrong too often no longer say error.** On 624 public projects, 19 checks were wrong in more than half of the reports that were read. They now say `Check by hand` with the reason, as info. A finding `--live` sees on the running app is still a problem. Fingerprints are the same ([which checks, and how often each was wrong](docs/explanation/how-sure.md)).
- A project on Hono or Fastify gains the findings of the route checks, and loses the info finding that said its routes were not read. Express and Next.js findings are the same, with the same fingerprints.
- `secret-in-history` no longer has an info finding on `.git/shallow`. A shallow clone is named among what was read in part, with how to fetch the rest.

### Added

- **Hono and Fastify.** The route checks read apps in Hono 4 and 5 and Fastify 4 and 5, followed across their files without running them ([contract](docs/CONTRACT.md#routes-frameworks-read-and-not-read)). A route that can't be followed is named in one note for each package, with the reason. What the route checks find is to check by hand, except [an open route that plainly makes an admin](docs/explanation/how-sure.md#what-plainly-makes-an-admin), which is an error.
- **`publicRoutes` and `adminChecks` in the config.** Say that a route is public on purpose, or that a function is the admin check. The report shows it as your word, not as something proved ([configuration](docs/reference/configuration.md)).
- **Hono and Fastify with `--live`.** The probes run on their routes too, and a finding seen on the running app is a problem. A route is sent only what its code shows to be harmless.
- **`secret-in-repo` on Hono and Fastify.** A token checked with a secret that is written in the code is an error: anyone who can read the repository can sign in as any user.

### Fixed

- On macOS, a long output sent through a pipe is written to its last line. It was cut off before.
- The fix named for an open redirect was not enough: a path that starts with `/\` still led to another site. It now compares the address with your own.

### Exit codes on existing projects

- **1 to 0** on a project where only those 19 checks found something. CI that counted on one of them to fail no longer does.
- **0 to 1** on a Hono or Fastify project where the code plainly lets anyone make an admin account ([what counts](docs/explanation/how-sure.md#what-plainly-makes-an-admin)), or a token is checked with a secret written in the code. A new row in `employees` or `team_members` doesn't count. Everything else the route checks find there leaves the exit code as it was.

## 0.7.2 (2026-12-23)

`secret-in-url` reports a secret in `URLSearchParams` only when it reaches a URL, and as a warning when the code doesn't show where it goes. Changing one in place, as `form.set("remoteip", ip)` does, sends it nowhere, so Cloudflare Turnstile's documented POST body is no longer reported. `unsafe-url-scheme` counts an `href` only on an element that is followed, so an SVG `<image>` or `<use>`, or a `<link>`, no longer counts.

### Baseline-affecting

- Fingerprints are unchanged. Findings on `URLSearchParams` sent as a request body are gone from `secret-in-url` and `pii-in-url`; `secret-in-url` findings whose destination the code doesn't show become warnings; `unsafe-url-scheme` findings on `<image>`, `<use>` and `<link>` are gone. A value read out of a `URLSearchParams` with `get` or `forEach` is followed: inside a URL it is reported, and kept in a name it is a warning.

### Added

- **`kerckhoffs.notJudged`**: on the info finding that says a check did not run, what it left unjudged: the routes of a framework that is not read, or the packages with no advisory file to check them against ([contract](docs/CONTRACT.md#output)). A caller can show these apart from findings.

## 0.7.1 (2026-12-22)

The live report now lists each check it ran and the route it ran it on, so a caller can tell a route judged clean from one never probed, and every report lists the routes the code shows. A 5xx answer no longer counts as a rate limit, whatever it sends with it.

### Baseline-affecting

- Fingerprints are unchanged. With `--live`, a sign-in route that answers 5xx with `Retry-After` was read as limited and is now judged by its timing, so it can gain an `auth-rate-limit` finding.

### Added

- **`kerckhoffs.live.probed`**: each live check and route it ran on, with `outcome` (`seen`, `not-seen`, `skipped`, `unclear`) and, when it did not judge the route, `reason` ([contract](docs/CONTRACT.md#live-mode)). A fix that deletes a route also removes it from the route table, so before this a caller saw no finding there and could not tell why.

- **`kerckhoffs.routes`**: each route the code shows, once, with whether it is signed in ([contract](docs/CONTRACT.md#output)). A caller that checks a running copy can send each one an ordinary request without reading the code itself.

### Changed

- **`auth-rate-limit`, `limiter-spoofable-key`**: a `Retry-After` is read as a limit on a 4xx answer only. On a 5xx it is an error, and a note says the header was sent. The control route's refusal is read the same way.

### Exit codes on existing projects

- With `--live`, **0 to 1** on an app whose sign-in route answers 5xx with `Retry-After` and doesn't slow: it was read as limited.

## 0.7.0 (2026-12-20)

`--live-db` asks the owner's local Supabase database whether the database function and protected column findings hold, without changing it. `dependency-advisory` reports as an error each critical or high advisory, from a dated table that ships with Kerckhoffs, that a lockfile's pinned version falls in. Whether the code reaches the vulnerable part is not judged in this release; that is planned for 0.8.0. An `ssrf` miss present since 0.3.0 is fixed.

### Baseline-affecting

- Without `--live-db`, existing fingerprints and findings stay as they were, except the `ssrf` fix below, which can add a finding where it missed one.
- `dependency-advisory` is a new check id: a project whose lockfile pins a version of `next`, `axios`, `jsonwebtoken` or a `react-server-dom-*` package that an advisory in the table covers gains one error per advisory, each with a new fingerprint (check, lockfile, package, version and GHSA). A baseline taken on 0.6.0 doesn't list them.
- With `--live-db`, fingerprints are the same as in a static scan, and a finding only the database shows is fingerprinted as the static check would fingerprint it.

### Added

- **`--live-db`** (AUZ-11, INP-03, decision D8): with `KERCKHOFFS_LIVE_DATABASE_URL` set to a `postgres://` or `postgresql://` URL on loopback, Kerckhoffs reads the catalogue (`has_function_privilege`, `has_schema_privilege`, `prosecdef`, `proconfig`, `has_column_privilege`, `pg_policies`) and judges each function and protected column by the static checks' own rules (S121, S122). It then calls each function in an exposed schema that has no argument without a default as `anon` and `authenticated`, and updates and inserts each protected column as a fresh signed-in user, each in a transaction that always ends in `ROLLBACK`, with `statement_timeout` and `lock_timeout` set (S123, S124).
- What a rollback can't undo is never run: sequences, `dblink`, writes to foreign tables, outbound HTTP, `COPY` to a program or file, large objects, server files, session advisory locks, server control, session settings, dynamic SQL and other languages (S125, S126). An attempt that would reach any of them is listed as skipped, with its reason.
- `function-definer-exposed`, `function-search-path` and `privilege-column-writable` merge what the database answered: a finding it shows gains `live`, one only it shows (a grant made in the dashboard) is added, and a static error or warning is contradicted, keeping its severity, only when the catalogue shows its target out of reach or every target was tried, and every attempt on it was refused with a permission error (42501). Any other static error or warning the database doesn't confirm keeps the finding, with a sentence saying why.
- `lib/pgwire.js`, a Postgres client for loopback only (trust, cleartext, MD5 and SCRAM-SHA-256 sign-in), with no new dependency.
- **Fixtures**: seeds for `functions` (k65) and `privilege-columns` (k66), and the live pairs `live-db-dashboard` (k67), `live-db-hostile` (k68) and `live-db-timeouts` (k69), left out of the fixture test and the evidence counts. `scripts/live-db-check.sh` scans each twin on the pinned Postgres image or a local Supabase from the pinned CLI, and checks that no row or sequence changed (CI: `live-db`).
- **`dependency-advisory`** (DEP-01, error): `data/advisories.json`, 62 critical and high advisories (78 rows, one per advisory and package) from the GitHub Advisory Database for `next`, `axios`, `jsonwebtoken` and the `react-server-dom-*` packages, compiled on 2026-12-16, each rechecked on its GitHub advisory page and carrying that date (S127). Each advisory a pinned version falls in is its own error at the line that pins it, with `kerckhoffs.advisory`: the GHSA, the CVE, GitHub's severity, the package, the pinned version, `fixedIn` (the lowest fixed version above it), the advisory's page and the date it was checked. On next 11.x, which has no patch for CVE-2025-29927, `fixedIn` is null and the message names 12.3.5. The table is never fetched, and reachability isn't judged. `known-vuln-dependency` still reads the owner's advisory file, so both checks may name the same advisory.
- **Fixtures**: `dependency-advisories` (k70) pins next 14.2.24, axios 1.11.0 and jsonwebtoken 8.5.1 (15, 12 and 1 findings); its clean twin pins versions no advisory covers.
- Sources S121–S127.

### Exit codes on existing projects

- **0 to 1** on a project whose lockfile pins a version of `next`, `axios`, `jsonwebtoken` or a `react-server-dom-*` package that an advisory in the table covers: each such advisory is an error, whatever the code calls. On such a project, a partial run with no other error or warning goes from **3 to 1**.
- **0 to 1** where the `ssrf` fix finds a missed request.
- With `--live-db`, **0 to 1**: a function or column finding only the database shows, such as an `execute` or column `update` granted in the dashboard.
- With `--live-db`, **0 to 3**: a database that can't be reached, signed in to or read makes the report partial.
- New: **64** for `--live-db` without `KERCKHOFFS_LIVE_DATABASE_URL`, or with a URL that is not `postgres://` or `postgresql://`; **2** for a database host that is not loopback.

### Fixed

- **`ssrf` missed a request whose URL was a template joined to input**, as in ``axios.get(`https://` + req.query.host)``, present since 0.3.0. A template or string counts as a written host only when it is the whole argument (fixture k18c).

### Contract changes

- New flag `--live-db` and environment variable `KERCKHOFFS_LIVE_DATABASE_URL`.
- `detection` may be `live` on `function-definer-exposed`, `function-search-path` and `privilege-column-writable`.
- The `kerckhoffs` extension gains `liveDb` on a finding: `catalogue`, `attempts` and `contradicts`. The run data gains `kerckhoffs.liveDb`: `target`, `attempts`, `skipped`, `contradicted` and `notes`.
- New check id `dependency-advisory`, and `kerckhoffs.advisory` on its findings: `ghsa`, `cve`, `severity`, `package`, `version`, `fixedIn`, `source` and `checked`. The table ships in `data/`, in the repository and in the Agent Skill.

## 0.6.0 (2026-12-16)

The Supabase surface past tables: views, database functions and the columns that grant power, filter strings built from requests, and the Auth settings in `config.toml`.

### Baseline-affecting

- None for existing findings: every fingerprint stays as it was. Eight new check ids bring findings of their own.

### Added

- **`view-bypasses-rls`** (AUZ-05, error): a view in an exposed schema that the API roles can read, without `security_invoker`, over a table with row-level security on, a table they cannot reach, or `auth.users`, directly or through views without `security_invoker`; one with it checks what it reads as the caller, even under another view (S113, S32, S33). **`relation-unprotectable`** (AUZ-05, warning): a materialized view or foreign table the API roles can read.
- **`function-definer-exposed`** (AUZ-11, new rule): a `security definer` function in an exposed schema that `anon` or `authenticated` may execute, whose body reads or writes a table and never asks who is calling; an error when anyone can call it, else a warning. An inverted check (raising when `auth.uid()` is not null) is an error. Overloads of a function name (other argument types) are not told apart: the name is a gap, and the run partial. Execute is followed through grants, revokes and default privileges, with Postgres's grant to `PUBLIC` and Supabase's to `anon` and `authenticated` (S111, S116, S117). **`function-search-path`** (AUZ-11, warning): a `security definer` function with no `set search_path`.
- **`privilege-column-writable`** (INP-03, AUZ-06, error): a column that grants power, which a role may write (table-wide or by column) on rows a permissive update or insert policy lets it write, when the policy's check does not name the column (S118, S114). A column counts as pinned only where the check, with no `or` or `not` in it, compares it with a constant, a list of constants or a subquery as a conjunct of its own. A before trigger that names the column (`before update of role`), or whose own function assigns `new.role`, makes it info, since Kerckhoffs does not follow what the trigger does (S115); any other trigger, such as one that stamps `updated_at`, changes nothing. With no select policy for the role, a warning: Postgres applies select policies to an update filtered on a column, so only an update with no filter gets through (S55). The columns come from the brief's new `supabase.protectedColumns`, or a default list: `role`, `is_admin`, `admin`, `plan`, `tier`, `credits`, `balance`, `verified`, `subscription_status`, `stripe_customer_id`.
- **`postgrest-filter`** (INJ-01, error): in code that uses Supabase, `.or()` given a filter string built from values in the code, `.filter()` and `.not()` given an operator or value built so, and `.match()` given the request's whole body, query or params (S119, S120).
- **`auth-config`** (ATH-01, new rule family ATH, `reference/08-authentication.md`): `supabase/config.toml`'s Auth settings, each finding saying it read `config.toml`. Warnings: a wildcard (or a user part) before the path of the site URL or a redirect URL, localhost's port included, or anywhere in an entry with no scheme, an `http://` one outside localhost, refresh-token rotation off, an email change confirmed by the new address only. Info: confirmations off with email sign-ups on, a password change without reauthentication, and `jwt_expiry` or `otp_expiry` over an hour (S59, S108). Not read: password length and leaked-password protection, which the config reference does not list, and MFA, which no key enforces.
- **`auth-implicit-flow`** (ATH-02, warning): a Supabase client created with `flowType: 'implicit'` written out, outside tests (S109, S110).
- The migrations reader follows views, materialized views and foreign tables (with `security_invoker` and the relations a view reads), functions (`security definer`, `set search_path`, the body, `execute` grants and default privileges), triggers, and grants by column.
- **Fixtures**: `auth-config` (k62), `postgrest-filter` (k63), `views` (k64), `functions` (k65) and `privilege-columns` (k66), 24 planted, 23 decoys and 1 expected info.
- **Checked by Postgres**: the Postgres job probes every planted and expected row of `views`, `functions` and `privilege-columns`, each allowed on its planted twin and denied on its clean one, and applies every fixture's migrations. Function calls, a check of what is stored after a request, and a catalog question for `search_path` were added to the probes. They corrected the two Postgres rules above before release.
- **Static only**: the database checks in this release read migrations. Calling each function and trying each protected column as a signed-in user on the owner's local stack come later.
- Sources S108–S120; S32, S33 and S59 extended.

### Fixed

- `grant execute on function` made the scan partial ("privilege cannot be read"); it is now read.
- A column grant (`grant update (name) on t`) counted as a grant on the whole table, and a column revoke (`revoke update (role) on t`) as a revoke of the whole table's privilege. Each is now kept by column, apart from the table's (S114), for every check that asks whether a role can reach a table.

### Exit codes on existing projects

- **0 to 1**: a Supabase project with any of the new errors or warnings above, or client code with a built PostgREST filter or the implicit flow written out.
- **3 to 0 or 1**: a project whose only unread statement was `grant execute on function`.
- **0 to 1, or 1 to 0**: rarely, a table whose reachability changes now that column grants and revokes are read by column.

### Contract changes

- New check ids: `view-bypasses-rls`, `relation-unprotectable`, `function-definer-exposed`, `function-search-path`, `privilege-column-writable`, `postgrest-filter`, `auth-config`, `auth-implicit-flow`.
- The brief gains an optional `supabase.protectedColumns`, without a version change.
- The `kerckhoffs` extension gains `setting`, `function` and `columns`.

## 0.5.4 (2026-12-16)

A secret in a file that only this machine's git keeps out, through `.git/info/exclude` or `core.excludesFile`, is an info note: the file is not in `.gitignore`, so a fresh clone could commit it.

### Baseline-affecting

- None. Fingerprints stay as they were; the findings on locally excluded files change severity only.

### Changed

- **`secret-in-repo` reads this machine's exclude files** when the scan root holds a `.git` directory: `.git/info/exclude`, and the file `core.excludesFile` names, in git's precedence (`.gitignore` over `info/exclude` over `core.excludesFile`, S106). `core.excludesFile` is read from the config files git reads it from, without running git (S107): `$GIT_CONFIG_GLOBAL`, or `$XDG_CONFIG_HOME/git/config` and `~/.gitconfig`, then `.git/config`, the last value winning, with `$XDG_CONFIG_HOME/git/ignore` as the default. A relative path is read against the working tree, as git reads it. The system gitconfig, `include` and `includeIf` are not read.
- A key or a secret-named value in such a file is **info**, saying which rule keeps it out and to add the file to `.gitignore`. A file `.gitignore` keeps out is still skipped, and a `!` rule in `info/exclude` does not bring it back.
- `lockfile-missing` still asks only `.gitignore` whether a lockfile is kept out.
- **Fixtures**: `secret-in-repo-excludes` (k61), with 2 planted info findings (a key in `.env` behind `info/exclude`, one in `.env.local` behind `core.excludesFile`) and 1 decoy (a `.gitignore` rule that an `info/exclude` negation does not undo).

### Exit codes on existing projects

- **1 to 0**: a project whose only failing findings were `secret-in-repo` errors or warnings on files that `.git/info/exclude` or `core.excludesFile` keeps out. They were errors without a readable `.git/index` and warnings with one; both are info now.
- Nothing else moves.

### Contract changes

- A scan with a `.git` directory at its root also reads git's config and excludes files, which may be outside the scan root, and the environment variables that place them (`HOME`, `XDG_CONFIG_HOME`, `GIT_CONFIG_GLOBAL`). It still starts no process and runs no git (CONTRACT.md, Network).

## 0.5.3 (2026-12-16)

A URL whose user and password are filled in from other variables is no longer reported under a secret name, in Compose files and `.env` files alike.

### Baseline-affecting

- None. Fingerprints stay as they were; some warnings no longer appear.

### Changed

- **What a value holds as written** is worked out once, for Compose files (S100) and `.env` files as dotenv-expand reads them for Next.js and Vite (S101–S104). In an `.env` file, `${NAME}` and a bare `$NAME` in capitals are filled in (a bare `$word` in lower or mixed case stays written, as loaders differ on it), `\$` is a literal `$`, a default or alternative (`${NAME:-value}`, `${NAME:+value}`) is written text, and a single-quoted value is never expanded. 0.5.2 skipped an `.env` value only when it was all one `${NAME}`.
- **A URL with only its punctuation and host names written** is not a secret written under a secret name (S77, S105): `DATABASE_URL=postgres://${PGUSER}:${PGPASSWORD}@db:5432/app` is not reported. What may be written is a scheme, `:` `/` `@` `.` `-`, host names (or a bracketed IPv6 address) in the host position, a port, and, for a database URL (`postgres`, `postgresql`, `mysql`, `mariadb`, `mongodb`, `mongodb+srv`, `redis`, `rediss`, `amqp`), one path segment of letters, digits, `_` and `-` up to 63 characters. A user name, a password, any other path, a query string or a fragment written in the file is still judged, so a webhook URL whose path is written still warns.
- A key recognised by its value is still an error wherever it is written, a default included.
- **Fixtures**: `secret-in-repo` (k12) has 13 planted and 14 decoys, `secret-in-repo-compose` (k59) 9 planted and 14 decoys: URL templates as decoys, and a written webhook path, a 72-character path segment and a single-quoted value as planted warnings.

### Exit codes on existing projects

- **1 to 0**: a project whose only warnings were URL templates like these under secret names.
- Nothing else moves.

### Contract changes

- None. The `.env` reader keeps each value's quote kind for this, an internal change.

## 0.5.2 (2026-12-16)

Docker Compose files are read, with a YAML reader of Kerckhoffs's own, and keys known only from their issuers' examples are recognised in those examples' shapes.

### Baseline-affecting

- **A key in a compose file's `environment`** is fingerprinted by its variable, as in an `.env` file (`secret-in-repo|docker-compose.yml|SUPABASE_SERVICE_KEY|1`), not by its issuer and kind (`…|supabase-secret key|1`), which no longer matches.
- **A Dockerfile a compose file builds with another context** is judged against that context. A finding from the Dockerfile's own directory may go, and one from the compose context is fingerprinted by its root-relative path (`dockerfile-copies-env|docker/api.Dockerfile|services/api/.env`).
- Every other fingerprint stays as it was.

### Added

- **A YAML subset reader** (`lib/yaml.js`), written so workflow files can use it later: block and flow mappings and sequences, plain, single- and double-quoted scalars, literal and folded block scalars, comments, anchors, aliases and merge keys (`<<`). Values are never converted, so `on:` and `no` stay as written. Anything else (a tag, a directive, a complex key, a second document, a tab in indentation, a duplicate key, an alias to an anchor not defined before it) makes that file partial, naming its line. Aliases may expand to at most 10,000 nodes and nesting goes 64 deep, so a "billion laughs" file is refused, not a hang. In compose files only, Compose's own `!reset` and `!override` tags are read with their documented meaning: `!reset` sets the attribute back to its default, `!override` replaces it; any other tag still makes the file partial.
- **Compose files** (`compose.yaml`, `docker-compose.yml` and their `override` and suffixed variants):
  - `environment:`, as a map or a list, is judged as an `.env` file's lines are: a recognised key is an error, a documented secret name a warning. What is written is judged: a variable Compose fills in (`${NAME}`) is not written; a default (`${NAME:-value}`), text after `$$`, and a value under `!reset` (which Compose ignores but the file still holds) are. A variable written once in an anchor and merged into several services is reported once, where it is written. The fix keeps the compose file committed: `NAME: ${NAME}`, or a top-level `secrets:` entry.
  - `env_file:` names environment files, whatever they are called, judged committed or ignored like an `.env` file.
  - `build:` gives `dockerfile-copies-env` the context and Dockerfile to judge, including a Dockerfile no name pattern would find; a secret-named `build: args` entry is `secret-build-arg` at the compose file, with `build: secrets:` as the fix. A Git URL as a context, a path outside the scan root and an inline Dockerfile are notes.
- **Keys from issuers' examples** (SEC-03; sources S92, S94, S95): a Resend API key in the shape of Resend's example (`re_`, 8, an underscore, 24), or any `re_` value under a Resend variable name; a QStash signing key in the shape of Upstash's (`sig_`, 28); a Pinecone key in its documented format (`pckey_<label>_` and 32 hex). Short `re_` words, such as Python's `re_compile`, are not keys. Pinecone's `pcsk_` has only `pcsk_abc123` as its example, so it stays known by name only.
- **Documented examples are not secrets under a secret name either**: Upstash's published local signing key, AWS's example key ID, and Resend's and Pinecone's example keys.
- **Fixtures**: two new pairs, `secret-in-repo-compose` (k59, 7 planted, 11 decoys) and `dockerfile-compose` (k60, 2 planted, 4 decoys).

### Changed

- A name-only warning keeps an issuer's name as written ("a name that says Twilio's auth token"); 0.5.1 lower-cased it.
- The scope page no longer lists Compose under what is not read. Three planning sections left `fixtures/CATALOGUE.md`, which only catalogues what is built.

### Exit codes on existing projects

- **0 to 1**: a committed compose file with a documented secret name in `environment:` or a secret-named build arg; a file named by `env_file` holding a secret name; a Dockerfile whose compose context holds an `.env` that nothing excludes; a Resend, QStash or Pinecone key in those shapes anywhere, history included.
- **0 to 3**: a project with no other findings whose compose file uses YAML outside the subset, such as a tag other than Compose's `!reset` and `!override`.
- **1 to 0**: a project whose only finding was `dockerfile-copies-env` against the Dockerfile's own directory, when its compose context holds no `.env`; or a documented example value under a secret name.
- Nothing else moves.

### Contract changes

- None. The check list and the config file are unchanged; a compose file outside the YAML subset is a new reason for a partial run.

## 0.5.1 (2026-12-16)

Git history is read through worktrees, submodules and shared object stores, newest first, and says whether a key was pushed. More issuers' keys are known, by prefix or by name.

### Baseline-affecting

- **A key in the current `yarn.lock` or `bun.lock`** is reported by `secret-in-repo` (`secret-in-repo|yarn.lock|…`), which now reads both. In 0.5.0 `secret-in-history` reported it as still in that file, under its own fingerprint, which no longer matches.
- **Past a history budget**, the newest versions are read and the oldest are not (0.5.0 read oldest first), so a history over budget can report different keys.
- Every other fingerprint stays as it was. A key is still reported at the oldest commit that has it.

### Added

- **Pushed or not** (SEC-04). A key only in commits no remote branch reaches has not left the clone: the finding says to take it out of the local commits before pushing (`git commit --amend`, `git rebase -i`). A key a remote branch reaches, or in a clone with no remote branches, is to be rotated, as before. "Not pushed" is said only when every version was read: past a budget or `history.since`, with an object missing, or with a remote branch's tree unreadable, the key is to be rotated.
- **`history.since`** in `kerckhoffs.config.json`: a commit id (7 to 40 hex characters) or a date. Versions introduced before it are not read, and a note says how many commits were left out (a date is judged by committer times, so a commit counts as before it only when its ancestors do too); it is the owner's choice, so the run stays complete. A commit that is not in `.git`, an id that is not a commit, or a date that does not exist refuses the scan.
- **Worktrees, submodules and shared stores.** A `.git` file is followed to its `gitdir`, and to `commondir` for a worktree; `objects/info/alternates` is followed, chains included, as `git clone --shared` writes it. A `.git` file or an alternate that names a directory that is not there makes the run partial, naming it (0.5.0 left the history unread, in a note).
- **Partial clones** (a `.promisor` pack, or `extensions.partialClone`): objects never fetched make the run partial, with the fix (remove the remote's `partialclonefilter`, then `git fetch --refetch`, or clone in full). An object missing from a full clone is named as damage, with `git fsck` (0.5.0 skipped it silently).
- **Newest first.** History is read in two passes: every tree, then the file versions newest first, so past a budget the oldest go unread and the reason names the commit where reading stopped.
- **`secret-in-repo` reads `yarn.lock` and `bun.lock`.**
- **Firebase keys in environment files** (`NEXT_PUBLIC_FIREBASE_API_KEY`, `VITE_FIREBASE_API_KEY`, `FIREBASE_API_KEY`) get the same `google-api-key` info finding as a Firebase config in code.
- **Seven issuers** (SEC-03; sources S90 to S97). Vercel tokens by their documented prefixes (`vcp_`, `vci_`, `vca_`, `vcr_`, `vck_`). Resend, Twilio, Upstash, Pinecone, Mailgun and Postmark document no prefix, so their keys are known by the names their documentation gives them (`RESEND_API_KEY`, `TWILIO_AUTH_TOKEN`, `UPSTASH_REDIS_REST_TOKEN`, `QSTASH_TOKEN`, `PINECONE_API_KEY`, `MAILGUN_API_KEY`, `POSTMARK_SERVER_TOKEN` and others), with or without a public prefix. A Resend `whsec_` webhook secret is named Resend's by its variable or import. Not secrets: a Twilio SID (`AC`/`SK` and 32 hex digits, an identifier) and Postmark's test token `POSTMARK_API_TEST`.
- **Fixtures**: three new pairs (`secret-in-history-local`, `secret-in-history-since`, `secret-in-history-layout`) and new rows in `secret-in-repo` (k12i to k12k) and `google-api-key` (k55-env). Partial clones, budgets and real worktrees and shared clones are tested in `scripts/unit-test.js`, since a partial run cannot be a clean twin.

### Exit codes on existing projects

- **0 to 1**: a project with a Vercel token in its files or history; a committed or public-prefixed variable under one of the issuers' documented secret names; a key only in objects reached through a `.git` file or an alternate store.
- **0 to 3**: a project with no other findings whose `.git` file or alternates name a directory that is not there, whose history names objects `.git` does not hold, or that is a partial clone with objects it never fetched.
- **1 to 0**: a project whose only finding was a Twilio SID or `POSTMARK_API_TEST` under a secret name.
- Info findings move nothing: a Firebase key in an environment file stays at 0.
- Nothing else moves.

### Contract changes

- `kerckhoffs.config.json` gains `history.since`; a commit it names that is not in `.git` refuses the scan.
- The check list is unchanged.

## 0.5.0 (2026-12-15)

Kerckhoffs recognises keys from more issuers, reads git history, and checks URLs and Dockerfiles for more ways a secret or personal data gets out.

### Baseline-affecting

- **New check ids** can appear on an unchanged project: `secret-in-history`, `google-api-key`, `pii-in-url`, `dockerfile-copies-env` and `secret-build-arg`.
- **A value Kerckhoffs now recognises** is reported by its value. In an `.env` file, a line that was a name-only warning (fingerprint `secret-in-repo|<file>|<NAME>`) becomes an error with the value-based fingerprint (`secret-in-repo|<file>|<NAME>|<n>`), so a baseline entry for the warning no longer matches it. Under a public prefix, `secret-public-prefix` keeps its fingerprint and moves from warning to error.
- **A Stripe or Supabase value with fewer than 12 characters after its prefix**, or one character repeated (`sk_live_x`, `sk_test_xxxx`), is no longer counted as a key. Every documented key is longer. Findings on such values go away; a name-based finding on the same line still applies.
- **Stripe's `pk_`, `sk_` and `whsec_` shapes are Clerk's too.** A finding names Clerk when the variable is a `CLERK_` name, the file imports `@clerk/*`, or the nearest `package.json` depends on Clerk and not Stripe; Stripe on the same signs for Stripe; and both issuers, with both ways to replace the key, when nothing decides. Fingerprints keep the shape's issuer and do not move; the extension's `secret.issuer` is `clerk` when Clerk is decided.

### Added

- **More issuers' keys** (SEC-03), each from its issuer's documentation (`reference/SOURCES.md`, S69 to S78): Stripe webhook signing secrets (`whsec_`), Anthropic and OpenAI API keys, GitHub tokens, AWS access key IDs, Slack tokens, SendGrid keys, private keys in PEM, and database URLs with a password in them. Every check that reads key values uses the list: `secret-in-repo`, `secret-in-bundle`, `secret-in-url`, `secret-fallback`, `secret-public-prefix`, `live-key-in-tests` and the new `secret-in-history`. Not keys: AWS's documented example ID, a PEM block with its body elided, an encrypted private key, a database URL on this machine, on a one-label container host, on a host reserved for examples, or with a placeholder password.
- **Google API keys (`AIza…`)** (SEC-03). In a project that uses the Gemini API (a dependency on `@google/genai` or `@google/generative-ai`, a call to `generativelanguage.googleapis.com`, or a `GEMINI` or `GOOGLE_AI` name in code or environment files), every Google API key is a secret, and the value-based checks report it as an error: enabling Gemini makes an unrestricted key a Gemini credential (S88). Elsewhere it is public, and the new **`google-api-key`** check (info) reports one in a Firebase config, saying to restrict it to its APIs and referrers.
- **`secret-in-history`** (SEC-04, error): a key that was committed and is no longer in the files, named by path and the oldest commit that has it. History is read from the object files in `.git` (loose objects, packs, both kinds of delta); git is never run. No object is inflated past the size its header declares. A version over 1 MB, such as a large `package-lock.json`, is searched in 1 MB windows that overlap by 8 KB, each key counted once. A key still in the files is left to `secret-in-repo`, except in a current file `secret-in-repo` does not read (one over 1 MB, a `yarn.lock` or a `bun.lock`): that one is reported here, saying where it still is. A test key under a test path is not reported. Lockfiles (`package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`) are read in history, `yarn.lock` and `bun.lock` included, and have a budget of their own, 1 GB; every other file has 256 MB. Past one budget, the versions it covers are not read and the others still are. A file version over 64 MB is not read, and the run is partial, naming each one with its commit and size; so is a run past 20,000 commits or either budget, and the reason names which budget was passed. In a shallow clone (`.git/shallow`), an info finding says history before the clone's depth was not read, with the fix (`fetch-depth: 0` on `actions/checkout`, or `git fetch --unshallow`); the run is not partial.
- **`secret-in-url` reads fragments** (SEC-07): `#access_token=…` is reported, with its own reason (history and every script on the page, not the server's logs). Parameters joined with `+` (`'/x?api_key=' + key`) are read too.
- **`pii-in-url`** (SEC-09, warning): an email address or phone number in a query string or fragment, in the same shapes `secret-in-url` reads. A one-time link sent by email (reset, verify, invite, confirm, magic link, unsubscribe) may name the account; a fixed address in code is the app's own.
- **`dockerfile-copies-env`** (SEC-10, error): a `COPY` or `ADD` that puts an environment file into an image, by name or through `COPY . .` while `.dockerignore` does not exclude it.
- **`secret-build-arg`** (SEC-10, warning): an `ARG` whose name says it holds a secret.
- **Rules SEC-09 and SEC-10**, and 21 sources (S69 to S89). SEC-03, SEC-04 and SEC-07 name the new issuers, the shared shapes, history and fragments.
- **Fixtures**: five new pairs (`google-api-key`, `pii-in-url`, `dockerfile`, `secret-in-history`, `secret-in-history-shallow`) and new rows in `secret-in-repo` (k12e to k12h) and `secret-in-url` (k43e). The history twins are written into `.git` by the test, with no git needed. A Google API key, like the live Stripe key, is a placeholder in tracked files and a key only in the copy under `dist/`. Keys of the other issuers, and how Clerk and Gemini are decided, are tested in `scripts/unit-test.js`; the history reader is checked there against repositories git itself wrote.

### Changed

- **Messages.** A database URL in a committed file says anyone who can read the repository "can connect to the database as that user". `secret-in-url` says "puts the secret in tokens.accessToken into a URL" where it said "puts tokens.accessToken, which holds one in a URL". A private key's step reads "Make a new key pair and revoke the old one wherever it is trusted". `live-key-in-tests` names the issuer it decided, or both.

### Exit codes on existing projects

- **0 to 1**: a project with a newly recognised key in its files, a key left in its history, a Google API key in a committed file, client output or public variable of a project that uses Gemini, a secret in a URL fragment or a `+`-joined query string, an email address or phone number in a URL, a Dockerfile that copies an environment file, or a build argument named for a secret.
- **0 to 3**: a project with no other findings whose history holds a text file version over 64 MB, passes 20,000 commits, 1 GB of lockfile versions or 256 MB of other files, holds a commit or tree over 64 MB, or holds an object that can't be read. A large `package-lock.json` (under 64 MB) is read, not skipped, and moves nothing; a monorepo with 635 MB of `package-lock.json` history and 183 MB of other files stays within both budgets. `secret-in-history` alone is partial; every other check runs.
- **1 to 0**: a project whose only findings were on Stripe or Supabase values under 12 characters after the prefix.
- Info findings move no exit code: a shallow clone and a Firebase web key in a project without Gemini stay at 0.
- Nothing else moves.

### Contract changes

- The check ids `secret-in-history`, `google-api-key`, `pii-in-url`, `dockerfile-copies-env` and `secret-build-arg` are added to the list a finding's `check` comes from.
- The kerckhoffs extension gains `commit`, the full id of the oldest commit holding a key that `secret-in-history` reports; `secret.issuer` can be `clerk` or `google`.
- The Network section says a scan reads files only and starts no process: history comes from the object files in `.git`, and git itself is never run.

## 0.4.3 (2026-12-09)

A `kerckhoffs.brief.json` that is a directory gets its own reason. Nothing else changes.

### Baseline-affecting

- Nothing moves.

### Fixed

- **A brief that is a directory** was reported as "not read, a symlink on the way". The reason now says `kerckhoffs.brief.json: not read, a directory, not a file`, and a symlinked brief keeps "a symlink on the way". The run is partial in both cases, as before.

### Contract changes

- The 64 row reads "a file named on the command line, other than the directory to scan, that is missing, unreadable or the wrong kind". A missing `<dir>` was refused (2) before this release and still is: no exit code moves.

## 0.4.2 (2026-12-09)

An `--out` path that can't be written is bad usage, found before the scan starts. Nothing else changes.

### Baseline-affecting

- Nothing moves.

### Changed

- **`--out` is checked before the scan.** A path that is a directory, a file that can't be written, or a directory that can't be created or written exits 64 with one line on standard error naming the path and what is wrong, for example `--out dist/locked/r.json: the directory cannot be written (EACCES)`. Nothing is scanned or written.
- **The exits for bad input files are tested**, in `scripts/cli-test.js`: the config refuses the run (2); an advisory file, the brief and the migrations path it names make the run partial; a missing or unreadable `<dir>`, and the GitHub Action's inputs, keep their exits.

### Exit codes on existing projects

- A bad `--out` path moves from 70 to 64: a directory, a file that can't be written, or a parent directory that can't be created or written. A report that can't be written once the scan has finished still exits 70.

### Contract changes

- The 64 and 70 rows now read:
  - 64: the command was given wrongly: an unknown flag, a bad flag value, or a file named on the command line that is missing, unreadable or the wrong kind, including an --out path that can't be written. This is checked before any work starts, and nothing is written.
  - 70: a failure outside the checks, including a report that can't be written once the run has finished.
- A new sentence after the table: a file that belongs to the scanned project (config, brief, advisory file) refuses the run or makes it partial, and the report records why.

## 0.4.1 (2026-12-08)

Everything Kerckhoffs prints writes the names Itten, Kerckhoffs and Erlang. Nothing else changes.

### Baseline-affecting

- Nothing moves. Every finding keeps its fingerprint: a message is not part of one.

### Changed

- **Messages name the tool as Kerckhoffs**, not KERCKHOFFS, on standard output and in the report:
  - Findings from `rls-permissive`, `public-key-open-table` and `firebase-open-rules` on a condition Kerckhoffs cannot evaluate, and the reasons they give.
  - `ssrf`'s live finding, `secret-in-repo`'s finding on a name that says secret, `known-vuln-dependency`'s finding when no advisory file is configured, and "Routes in <language> are not read".
  - Notes from `cookie-flags`, `security-headers`, `known-vuln-dependency` and live `object-ownership`.
  - The summary line's count of findings that can't be verified.
  - The reason a `--live` target that is not loopback is refused.
- **The GitHub Action's errors** begin "Kerckhoffs action:".

### Exit codes on existing projects

- Nothing moves.

### Contract changes

- Nothing moves. Tool ids, field names and enum values stay lower case (`kerckhoffs`), and the schemas pinned from Itten at `f79c18f` are unchanged.

## 0.4.0 (2026-12-08)

Adds an Agent Skill and a GitHub Action, reads files in any text encoding, and rebuilds live mode's rate-limit probe. Each change is built and tested.

### Baseline-affecting

- **Files 0.3.1 could not read are scanned.** What a UTF-16 file, or text that is not UTF-8, holds shows as new.
- **A route whose guard sits inside a top-level `try`** is no longer reported by `unauthenticated-write` or the checks that read the same guard. A baseline sees those findings as gone.
- **`dynamic-eval` no longer reports `setTimeout` or `setInterval` given a function written in place.** A baseline sees those findings as gone.
- **`auth-rate-limit` judges each sign-in route anew** (below). A route limited by a delay, or only in `RateLimit` headers, is no longer a finding. A baseline sees it as gone.
- **New info findings** from `auth-rate-limit`: "Not tested" for a route the request budget does not reach, "limited by a delay", and "Timing unreliable" in its new sense. A baseline sees them as new.
- **`limiter-spoofable-key` also follows a falling count**, not only a refusal, so it can report routes 0.3.1 did not.

### Changed

- **Files in any text encoding are read.**
  - UTF-16 is decoded as UTF-16.
  - Other text that is not UTF-8 is read as UTF-8, with U+FFFD for the bytes that are not. Its code, lines and columns stay right.
  - Neither makes a run partial.
- **Binary files.** A file is binary when more than one byte in twenty is a control character.
  - A binary `.env` file, migration, Firebase rules file, `package.json` or lockfile is unread, and the report is partial.
  - Any other binary file is skipped, named in the scope notes and counted in the summary line.
- **`auth-rate-limit` reads counts first.**
  - A 429, a `Retry-After` on a 4xx or 5xx answer, or a falling remaining count is a limit.
  - The count comes from `RateLimit-Remaining`, `RateLimit-Limit` and `RateLimit-Reset`, their `X-RateLimit-` spellings, or the single `RateLimit` field with `RateLimit-Policy`.
  - A `Retry-After` on a 2xx or 3xx answer is noted, not taken as a limit.
- **Timing is read only without a limit.**
  - Each sign-in route gets 5 rounds. A round is one attempt, then a burst of 20, sent one request at a time and never in parallel, under a name no other round uses: at most 105 attempts a route.
  - Each round is compared with the first attempt, both less a control `GET` outside sign-in.
  - No round slowed is a finding. Every round slowed is info: limited by a delay, which does not stop parallel clients. A mix is info, "Timing unreliable".
  - The load gate and the 10% spread lock are gone.
- **Live mode treats the target as untrusted.**
  - Headers over 16 KB make that request unreadable. A body is read to 1 MB, and a cut JSON body is not parsed. A request ends after 10 s, quiet or trickling.
  - Names the app sends (headers, cookie attributes, rate-limit policies, CSP directives) never reach an object's prototype.
  - What the app sent reaches a message only as a short printable value.
  - A request that cannot be read leaves only its route unjudged. The report is partial, and every other verdict stands.
  - A request budget replaces the five-route cap. The rate-limit probe sends at most 565 requests: five sign-in routes at their most, 113 each. Every request it sends counts: the attempts, the control requests and the two that test what the limit is keyed on. A route with a limit stops early and costs only what it sent, so more routes fit. A route the budget does not reach is sent nothing and gets an info finding, "Not tested", naming it.
- **`--version` names no commit of an enclosing repository.** An installed skill prints the ref and repository `gh skill install` recorded; any other copy outside its own checkout prints `commit unknown`.

### Added

- **An Agent Skill** in `skills/kerckhoffs/`.
  - `SKILL.md` tells a coding agent when to scan, to ask before live mode, how to read the report and how to apply fixes.
  - It carries copies of the command, checks, schemas, rules and contract, and needs no setup.
  - Install it with `gh skill install atishaypahadiya/Kerckhoffs kerckhoffs --pin v0.4.0`.
- **A GitHub Action**, `action.yml`: one step that scans a path, writes the findings to the job summary and uploads the report.
  - Outputs: the status, the error, warning and info counts, the exit code and the report path.
  - `fail-on` (`errors`, `warnings` or `never`, default `warnings`) and `partial` (`fail` or `pass`, default `fail`) decide whether the step fails. With the defaults, it fails exactly when the command exits non-zero.
  - Text from the scanned code appears in the summary as text, never as markdown.
- **Exit code 70** for a failure outside the checks: a bug in the command, or a report that cannot be written. Standard error says what failed.

### Fixed

- **Run through a symlink, the command scanned nothing and exited 0.** This hit a symlinked checkout, a symlink to `bin/kerckhoffs.js`, and the links `npm link` and a global install make. It now runs by any path.
- **A run that read no file exited 0 as complete.** An empty directory, or one whose every file is excluded, is now partial. With `--live`, the probes still run.
- **A guard inside a top-level `try` was missed.** It now counts when it leaves the function whichever way it goes. A guard that throws to a catch that only logs protects nothing, and stays a finding.
- **`dynamic-eval` flagged `setTimeout(() => ..., ms)`** when the function's body built a template. A function written in place is now skipped; a string or a template is still a finding.
- **Since 0.3.0, one file in another encoding made a whole run partial.** It is now read (above).

### Exit codes on existing projects

- A run through a symlink exited 0 without scanning. It now exits as a direct run does.
- An empty directory, or one with every file excluded, exited 0 and now exits 3.
- A text file that is not UTF-8, or a binary file of a kind no check exists to read, made a run partial. It can go from 3 to 0, or to 1 when the file holds a finding.
- A route guarded inside a top-level `try`, or a timer given a function, no longer fails a run: a run can go from 1 to 0.
- A sign-in route limited by a delay, or only in `RateLimit` headers, no longer fails a run: a run can go from 1 to 0. A limit keyed on a spoofable header behind a falling count is a new finding: a run can go from 0 to 1.
- An internal failure crashed with exit 1. It now exits 70.
- "Not tested", "limited by a delay" and "Timing unreliable" are info and never fail a run.

### Contract changes

- The exit codes are the ones Itten, Kerckhoffs and Erlang share: 70 is added, 75 is reserved and never used, and precedence is 70, 1, 75, 3, 0.
- `complete` means every file a check depends on in particular was read. The contract states the UTF-16 limit: a file is read as UTF-16 when nine byte pairs in ten fit, so up to a tenth of it can be bytes in another encoding, read as the wrong characters.
- The summary line says how many binary files were skipped, and `scope.skipped` holds the count.
- `kerckhoffs.live.timing` holds the control and the rounds (`control`, `controlFirst`, `baseline`, and `rounds` of `first`, `median`, `control`, `net`, `slowed`), replacing `values` and `spread`.
- `kerckhoffs.live.requests` is empty for a route reported as not tested.
- New sections: the command runs by any path; running as an Agent Skill; and live mode's limits for a target that is not trusted.

## 0.3.1 (2026-11-19)

Refines the `allowedOrigins` check from 0.3.0 and stops silence on backends in other languages. Each change is built and fixture-tested.

### Baseline-affecting

- **`csrf`'s `allowedOrigins` finding is now one per wildcard entry**, fingerprinted by the entry. A 0.3.0 baseline sees its one finding as gone and the per-entry ones as new.
- **New info notes** for projects in Python, Go, Ruby or PHP (below). A baseline sees them as new.

### Changed

- **`allowedOrigins` severity follows what an entry admits.**
  - Warning: the wildcard sits directly under a public suffix (`*.vercel.app`, `**.co.uk`, `*.com`), two wildcard labels deep under a suffix the list covers with a wildcard rule (`**.ck`), or has no fixed label (`*.*`).
  - Info: under an ordinary domain; anyone who can create a subdomain there is trusted.
  - Info: entries Next.js matches to no host (`*`, `**`, `app-*.example.com`), saying the entry does nothing.
- Public suffixes come from the Public Suffix List, both sections, bundled at a pinned commit in `vendor/publicsuffix/` (MPL-2.0). It is never fetched; its README says what the bundled copy leaves out.

### Added

- **"Routes in <language> are not read"** for Python, Go, Ruby and PHP backends, from each route check, as info.

### Fixed

- 0.3.0 said `'**'` admits any host. Next.js has never matched a bare `*` or `**`.

### Exit codes on existing projects

- A wildcard under an ordinary domain, or a bare `*` or `**`, was a warning in 0.3.0 and is info now: a run can go from 1 to 0.
- A wildcard with no fixed label (`*.*`) is now a warning: a run can go from 0 to 1.
- The language notes never fail a run.

### Contract changes

- The routes table lists Python, Go, Ruby and PHP as not read, and says how a project in each is recognised.
- The `csrf` entry for server actions gives the three outcomes above.

## 0.3.0 (2026-11-19)

Adds 42 checks across all eleven threat classes, a live mode for the owner's own app on loopback, and reading of TypeScript and the Next.js App Router. Each new check is built and fixture-tested: it catches the defects planted in its fixture and stays quiet on the clean twin and the decoys. Fixtures are not real projects, so this says nothing about how often a check is right on yours. Below 1.0 a minor bump marks a breaking change, and this one breaks four things: projects that passed can now fail, the security-header fingerprints changed, suggested fixes use a new edit format, and an unknown option exits 64.

### Baseline-affecting

- **Security-header fingerprints changed.** `csp-missing`, `csp-unsafe`, `frame-ancestors`, `hsts`, `nosniff`, `referrer-policy` and `stack-headers` built their fingerprints from a file and line; they now use the file, the header rule's scope and an ordinal, so they stay put when a file is edited. A baseline recorded with 0.2.0 sees those findings as new once, and the old ones as gone.
- **Suggested fixes follow Itten's shared edit unit.** A new file's text is `content`, not `text`; a create over an existing file is refused; `line` and `column` are 1-based, `column` and `length` count UTF-16 code units, and paths are relative to the project root. Consumers that apply fixes must read the new shape.
- **More files are read, so more may be found.** TypeScript and JSX (`.ts`, `.mts`, `.cts`, `.tsx`, `.jsx`) and Next.js App Router routes are now read. A baseline taken before sees what they turn up as new.

### New checks, built and fixture-tested

By threat class (`research/threat-model.md`). The rules, strengths and fixes are in `reference/`; what each check does not read is in its source header.

- **Missing authorisation:** `object-ownership`, `unauthenticated-write`, `client-only-auth`, `jwt-unverified`, `deny-by-default`, and `service-key-in-request` (a service-role key used in a request handler that is not an admin route).
- **Secrets:** `secret-in-repo`, `secret-fallback`, `secret-in-url`, `live-key-in-tests`, and `served-dotfiles` (live mode only).
- **Trusting client values:** `mass-assignment`, `client-derived-value`, `input-bounds`, `flow-order`.
- **Server-side request forgery:** `ssrf`.
- **CSRF, security headers and cookies:** `csrf`; `csp-missing`, `csp-unsafe`, `frame-ancestors`, `hsts`, `nosniff`, `referrer-policy`, `stack-headers`; `cookie-flags`.
- **Rate limits:** `auth-rate-limit`, `limiter-unmounted`, `limiter-spoofable-key`, `costly-unlimited`.
- **Injection:** `sql-concat`, `shell-exec`, `html-sink`, `unsafe-url-scheme`, `dynamic-eval`.
- **Dependencies:** `known-vuln-dependency`, `missing-package`, `lockfile-missing`, `sri-missing`. `known-vuln-dependency` reads advisory files your own tooling wrote (`npm audit --json`, `osv-scanner --format json`), named under `advisories` in `kerckhoffs.config.json`; without one, an info finding says dependencies were not checked against advisories. `missing-package` uses the offline sign only (a declared dependency the lockfile never resolved).
- **Permissive CORS:** `cors-origin`.
- **Errors that leak internals:** `error-detail`, `debug-mode`, `secret-in-log`.

### Live mode

- `--live <url>` sends non-destructive requests to your app running on this machine and reports what it observes with `detection: ["live"]`, merged into the static finding on the same check and endpoint.
- **Loopback only.** The target must be `127.0.0.1`, `::1` or `localhost` (resolving to those only), over http or https. Any other host or scheme, or credentials in the URL, is refused with exit 2 before a request is sent. Redirects are never followed.
- **Test accounts** are named in the brief's new optional `live` section by the environment variables that hold their credentials, never the credentials themselves; the variables must start with `KERCKHOFFS_LIVE_`.
- **Non-destructive.** Reads, writes to ids that do not exist, and records created as test account `a` from the brief's examples.
- **Timing lock.** A timing-based finding stands only when at least three measurements agree within 10% and the load is below half the CPUs; otherwise it is info, "Timing unreliable", and never fails a run.
- **One project.** When the routes under the scanned directory belong to more than one project, the route probes are not sent and the run is partial.
- A scan never contacts a third party, with or without `--live`.

### Next.js reading and the "not read" notes

- **Read:** Next.js App Router route handlers (`app/**/route.{js,ts}`), `middleware.{js,ts}` or `proxy.{js,ts}` with its matcher, and server actions (`'use server'`), TypeScript included. A server action is a POST anyone can send, and middleware never counts for it.
- **`csrf` and server actions.** Server actions are left to Next.js's own Origin check while `experimental.serverActions.allowedOrigins` is absent or lists specific hosts; a wildcard entry is a warning naming the setting.
- **Never silence.** A project that uses a framework whose routes are not read (the Pages Router, Fastify, Koa, Hono, NestJS, hapi, Elysia, tRPC, SvelteKit, Remix, React Router, Nuxt, Astro) gets an info finding per route check: `Routes in <framework> are not read`. It never fails a run.

### Fixed

- **Projects in one scan no longer affect each other.** `object-ownership` read every project's SQL migrations together; a project now sees its own and those of the directories above it. `client-only-auth` paired a page with any project's route of the same path; a page now meets its own project's routes (a front end with no routes still meets the API beside it).

### Exit codes on existing projects

- **0 can become 1.** The new checks' errors and warnings fail a run. Their info findings (`sri-missing`, an advisory with no fix, the "not read" notes, "Timing unreliable") never do.
- **An unknown option is bad usage (64).** 0.2.0 ignored it and ran.
- **New partial runs (3):** an advisory file named in `kerckhoffs.config.json` that cannot be read; `--live` with routes from more than one project; a file a new check reads and fails on.
- **New refusals (2):** `--live` with a target that is not loopback.

### Contract changes

See `docs/CONTRACT.md`.

- **Invocation:** `--live <url>`; an unknown option, or `--live` without a URL, is bad usage (64).
- **Inputs:** what live mode needs; `advisories` in `kerckhoffs.config.json` (`schema/config.schema.json`); a table of the frameworks whose routes are read and not read; projects in one scan are judged apart.
- **Output:** the new check names; `detection` may be `live`; fingerprints are built only from what the subject declares, never from a value measured at run time; the optional `kerckhoffs.live` extension field with the requests that show a finding (`schema/finding-kerckhoffs.schema.json`).
- **Brief:** an optional `live` section (`schema/brief.schema.json`). Every brief valid before stays valid.
- **Network:** none without `--live`; never a third party.
- **Live mode:** a new section.
- **Suggested fixes:** Itten's shared edit unit.
- The exit-code table now lists 64 in the table.

### Known limits

- Routes are read for Express and the Next.js App Router only. A backend in another language (Python, Go, Ruby, PHP) has no `package.json`, and gets no "not read" note yet.
- Within the frameworks read: routes registered in a loop or from a table, routers mounted from another file, handlers passed through a wrapper call, and checks done in a helper the handler calls are not followed.
- `limiter-unmounted` has no live form: over HTTP an unmounted limiter looks like none, which `auth-rate-limit`'s burst reports.

## 0.2.0 (2026-11-19)

A Supabase policy condition Kerckhoffs can't evaluate is now reported as "can't verify" instead of an error. Such conditions include a function call, a subquery or column it doesn't recognise, or a restrictive policy beside an open one. Below 1.0 a minor bump marks a breaking change: the same projects can now give different severities and exit codes.

### Behaviour changes

- **Conditions Kerckhoffs can't evaluate are "can't verify", not errors.**
  - On a table or write half the brief declares server, including a `public-read` table's writes, a policy that admits clients under such a condition is a **warning**: the brief says server-only, the policy admits clients when `<condition>`, and Kerckhoffs can't evaluate it, so either the brief or the policy is wrong. It still fails the run (exit 1).
  - Everywhere else (owner and tenant tables, and buckets) it's **info**, starting "Can't verify:", with the reason. Info doesn't fail the run.
- **Fewer partial runs.** An unevaluable condition on an owner or tenant table used to make the run partial (exit 3). Now the run is complete and exits 0, with an info finding naming the policy.
- **Fewer failing runs.** These used to be errors:
  - a server table, or a `public-read` table's writes, under an unevaluable condition: now warnings
  - an open policy narrowed by a restrictive policy Kerckhoffs can't evaluate: now warning or info, since Postgres applies the restrictive policy and it may close what the open one allows
  - `public-key-open-table` on such a condition: a warning where the brief says server-only, info elsewhere
- **Still errors:** anything Kerckhoffs can evaluate as open, including an open branch beside an unevaluable one, e.g. `is_staff() or true`.
- **The accepted cost:** a condition on an owner table that really is open is now info and doesn't fail the run.

### Brief

- `server` now means no client can ever access this, including admin and staff users. If you're unsure, leave a table undeclared (a `brief-missing` warning) rather than declare it server. The format is unchanged; only the meaning is now stated.

### Report

- The condition is quoted as written in the migration.
- The summary line counts conditions that can't be verified: "N can't be verified".

### Contract changes

See `docs/CONTRACT.md`.

- New optional extension field `kerckhoffs.unverified`, holding the reason.
- Info and warning findings can now be can't-verify. They use the same fingerprint an error on that table and command would have, so if a later version can evaluate the condition and finds it open, the same finding gets worse.
- Exit codes keep their meaning; only which findings land at which severity changed.

### CI

- Both workflows run on every change except Markdown-only ones, and on every `v*` tag.

## 0.1.0 (2026-11-18)

First tagged release. Everything since the last untagged state (`035f852`) is here.

Below 1.0 a minor bump marks a breaking change, and three parts of this one break existing callers: findings can now be `info`, exit codes changed meaning, and the same briefs can now produce new warnings, errors and partial runs.

### Behaviour changes

Existing projects may see different results.

- **Info findings never fail a run.** A run whose only findings are info exits 0 when complete and 3 when partial; before, any finding exited 1. The summary line counts info findings separately.
- **New `brief-missing` warnings for undeclared Supabase Storage buckets.** Every bucket a migration creates or a `storage.objects` policy names now needs an entry under `supabase.buckets`. Projects with buckets get one warning per bucket and fail until they declare them, with or without a brief.
- **New bucket errors.** Policies on `storage.objects` are judged bucket by bucket against the brief. A bucket created public, when the brief does not make its reads public, is an error; the fix is a migration that makes it private.
- **New partial runs (exit 3 where there was 0).** A migration that writes `storage.buckets` in a way the reader cannot follow makes the run partial rather than silently judging it. That covers:
  - a public flag that is not a plain value
  - `on conflict do update`
  - a write inside a `with`, `merge`, `copy`, trigger, `do` block or function body
  - a `storage.objects` update policy that tests different buckets in `using` and `with check`
- **A brief explains a finding but never erases it.**
  - A write allowed with no condition (`if true`) is an error even on a path the brief declares public. Before, the brief excused it.
  - A read allowed with no condition, on a path declared public or public-read, is reported as info with the brief's reason. Before, it was not reported.
- **Firebase recursive catch-alls** (Firestore `{document=**}`, Storage `{allPaths=**}`) are always reported, whatever the brief says.
  - Warning: a write that lets in anyone or any signed-in user, or that depends on a condition other than a role check (an email-domain match, for example).
  - Info: a catch-all that grants only reads, or whose writes are limited to a role check (a token claim compared with a fixed value, or a role read from another document).

### New in the brief

All optional, and still `brief: 1`: every brief valid before stays valid and is judged as before.

- **Reads and writes declared separately**, `{ "read": …, "write": … }`, for "anyone reads, only the owner writes". `public-read` keeps its meaning (read public, write server).
- **`publicWhen`**: rows or Firestore documents whose column or field holds a value are public to read, never to write. Judged for Cloud Firestore only; on Storage and Realtime Database paths it is a note.
- **Quoted camelCase names**: table and column names are written as Postgres stores them, so Prisma's `"Post"` and `"authorId"` can be declared.
- **Supabase Storage buckets** under `supabase.buckets`: owner by a folder of the file's path or by `owner_id`, `public-read`, `public`, `server`, or read and write declared separately.

### Fixes

- A nested Realtime Database brief path under a parent grant is judged instead of crashing.
- An `allow` written directly at the Firestore documents root or the Storage bucket root grants nothing; it is now a note instead of breaking the rules file.
- An open read says "anyone, with no sign-in" when it lets in callers who are not signed in.

### Contract changes

See `docs/CONTRACT.md`.

- `severity` gains `info` (it was `error` or `warning`). Consumers that match on severity must handle it.
- Exit codes: 0 and 3 now allow info findings, 1 means errors or warnings, and info never fails a run.
- The brief section adds Storage buckets, separate read and write access, `publicWhen` and how names are written. All additive.
- The finding extension (`schema/finding-kerckhoffs.schema.json`) gains two optional fields: `declared: { read, write }` when the brief splits reads and writes, and `bucket` (with `table` set to `storage.objects`). `access` names the half that was judged.

### Known limits

- `publicWhen` is judged for Cloud Firestore only.
- Buckets defined in `config.toml` or the dashboard are unknown unless a migration or policy names them; a bucket test under an `or`, or written as `bucket_id in (...)`, makes a policy count for every bucket; `public-key-open-table` does not join a public key with an open bucket.
- The bucket reader fails closed, so some runs may be partial that need not be (a function that mentions `buckets` and writes something else).
