# Prior art

What the established tools already check, what none of them check, and where Kerckhoffs fits. Every claim below comes from the tool's own documentation, repository or registry entry, fetched on 17 November 2026. A cell marked *not documented* means the documentation says nothing either way; it is not a claim that the tool lacks the feature.

## The tools

### Semgrep (Community Edition)

Pattern and dataflow rules over source code. Engine under LGPL-2.1; community rules under the Semgrep Rules License v1.0, which is not an OSI licence. Latest release v1.185.0 (10 November 2026) [P1][P2].

- **Analysis depth.** CE "can only analyze interactions within a single function" [P3]. Cross-file and cross-function analysis, secret validation and reachability for dependencies are in the paid products [P4].
- **Rules relevant here.** `p/javascript` has CORS misconfiguration rules for Express and SQL injection rules for knex, pg, mysql and sequelize. No rule in it addresses rate limiting, object ownership or Supabase [P5]. `p/secrets` is regex rules filtered by entropy and placeholder patterns, with no validation [P5].
- **Built output.** By default Semgrep skips `build/`, `dist/`, `*.min.js`, `node_modules/`, anything in `.gitignore`, and files over 1 MB [P6]. A secret inlined into a client bundle is in exactly the files it skips, unless told otherwise.

### CodeQL

Semantic queries over a database built from the code. Supports JavaScript and TypeScript among twelve languages [P7]. Free for analysis of open-source codebases, and for CI only when that codebase is hosted on GitHub.com; any other use needs a paid GitHub Advanced Security licence [P8].

- **Queries relevant here.** `js/cors-misconfiguration-for-credentials` [P9], `js/cors-permissive-configuration` [P10], `js/missing-rate-limiting` (handlers that touch the file system, a shell or a database with no rate limiter; its one example is Express with `express-rate-limit`) [P11], `js/stack-trace-exposure` [P12], and the XSS and SQL injection families [P13]. `js/hardcoded-credentials` exists at low precision [P14].
- **Not covered.** The JavaScript query index has no query for missing authorisation or object ownership [P13].

### gitleaks

Regex rules with optional entropy thresholds, over git history (`git`), files (`dir`) or `stdin`. MIT. Suppression by config allowlists, `gitleaks:allow` comments, `.gitleaksignore` fingerprints and baselines [P15].

- **Status.** "Gitleaks is feature complete … Future releases will be security patches only." The maintainer's new work is Betterleaks [P15].
- **Not covered.** The documentation does not mention checking whether a found secret is live [P15].

### TruffleHog

Over 800 secret types; over 700 detectors can verify a credential by calling the issuing service, and report it as verified, unverified or unknown. Sources include git hosts, file systems, containers, buckets and CI systems; there is no source for a running web app. AGPL-3.0 [P16].

- **Caution for this project.** Verification sends the found credential to a third party's API. Kerckhoffs checks the owner's code only and its fixtures use documented test keys, so verification must stay off for fixtures and be opt-in for real projects.

### OSV-Scanner

Matches lockfiles and container images against the OSV.dev database. Apache-2.0, v2.7.1 [P17]. Reads `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml` and `bun.lock` [P18]. Call analysis (is the vulnerable function reached?) is on by default for Go, experimental for Rust, and not documented for JavaScript [P19]. Guided remediation for npm is experimental [P17].

### npm audit

Sends the dependency tree from the lockfile to the registry's bulk advisory endpoint and reports known-vulnerable versions. `--audit-level` sets the failure threshold only [P20]. npm's own guide notes that some advisories apply only to particular function calls, that `peerDependencies` are not checked, and that a clean result means only that no known-vulnerable package was found [P21]. `npm audit signatures` verifies registry signatures and provenance attestations [P20].

### ZAP baseline scan

Spiders a running site for one minute by default, waits for passive scanning, and "doesn't perform any actual 'attacks'" [P22]. ZAP left OWASP in September 2023 and is now an independent project supported by Checkmarx [P23]. Exit codes: 0 clean, 1 a FAIL, 2 WARN only, 3 error. Each rule can be set to WARN, FAIL or IGNORE in a config file [P22].

- **Passive rules relevant here** [P24]: 10038 CSP header not set, 10035 HSTS, 10020 anti-clickjacking, 10021 X-Content-Type-Options, 10010 / 10011 / 10054 cookie HttpOnly / Secure / SameSite, 10098 cross-domain (CORS) misconfiguration, 90022 application error disclosure, 10023 debug error messages, 10036 / 10037 server and X-Powered-By leaks, 10202 absence of anti-CSRF tokens.
- **Not covered.** No passive rule for rate limiting [P24]. A secret in served JavaScript is not one of its documented rules.
- **Local targets.** From inside its container, `localhost` does not reach the host; the docs give the bridge IP or a shared Docker network instead [P25].

### Supabase database advisors (splinter)

SQL lints run against the live Postgres. PostgreSQL licence [P26]. The ones relevant here [P27][P28]: 0013 `rls_disabled_in_public` (ERROR), 0007 `policy_exists_rls_disabled`, 0008 `rls_enabled_no_policy`, 0024 `permissive_rls_policy` (a policy of `USING (true)`, WARN), 0015 `rls_references_user_metadata`, 0002 `auth_users_exposed`, 0010 `security_definer_view`, and 0023 `sensitive_columns_exposed`. The documentation says findings "may be intentional"; the lints check the structure of policies, not whether a policy matches who should see what [P27]. Two details from the lint source [P26]: 0024 (file `0024_rls_policy_always_true.sql`) deliberately skips `select` policies of `using (true)` ("often intentional"), and it counts an `insert` policy with no `with check` as allowing every row, which Postgres's own source contradicts: such a policy contributes no check, and with none from any permissive policy Postgres refuses every new row [../reference/SOURCES.md S56].

### Mozilla HTTP Observatory

Grades response headers (CSP, HSTS, X-Frame-Options, Referrer-Policy, CORP), cookies and redirects, from 0 to 145 [P29]. A CLI, `@mdn/mdn-http-observatory`, accepts hosts with ports, MPL-2.0 [P30]. The hosted scanner publishes scan history [P31], so it must never be pointed at a deployment the owner has not made public.

### Prefix-aware secret checkers

Three tools already know that a framework's public prefix sends a variable to the browser. Each covers part of what Kerckhoffs's `secret-public-prefix` check does, so that check claims nothing new; it is the first check because it is static and can be measured exactly on paired fixtures, which proves the engine end to end.

- **@snytch/nextjs** (0.16.0, 10 June 2026, MIT, marked beta) [P32]. Next.js only, `NEXT_PUBLIC_` only. `snytch check` audits the project's `.env` files "for `NEXT_PUBLIC_` variables that expose secrets to the client", flagging values "that match known secret patterns or look high-entropy enough to be credentials". `snytch scan` reads a finished build: `.next/static/chunks`, their source maps, `__NEXT_DATA__` in `.next/server/pages`, the `env` block of `next.config.js` and the compiled middleware. It decides by value; a name is secret only when the user lists it as server-only. It also names the gap beyond prefixes: "a server-only variable without the prefix can still end up in a client bundle if it's imported by a shared module", and `--graph` will "Scan the module dependency graph for server-only modules reachable from client entry points", which "Requires a production build with `.next/trace`".
- **react-doctor** (0.9.23, 13 November 2026; the rules ship in `oxlint-plugin-react-doctor`) [P33][P34]. Recognises `NEXT_PUBLIC_`, `VITE_`, `REACT_APP_` and `EXPO_PUBLIC_`, and decides by name: a public prefix joined with one of `SECRET`, `TOKEN`, `PASSWORD`, `PRIVATE`, `DATABASE_URL`, `SERVICE_ROLE`, `AWS_ACCESS_KEY` or `AWS_SECRET`. A client-safe list keeps `SENTRY_DSN`, `*PUBLISHABLE*`, `*ANON_KEY*`, several vendors' public tokens and `ENABLE_`/`DISABLE_`/`ALLOW_`/`REQUIRE_` feature flags quiet. `artifact-env-leak` (default `error`) reads browser artifacts only ("generated bundles, .map, public/, dist/assets, .next/static, out/, storybook-static"); `package-metadata-secret` (default `warn`) reads `package.json` files and adds value patterns such as Stripe `sk_live/test_`. Its docs list the remaining false positive as "a secret-looking NAME that holds no real secret value". The registry gives the licence as `SEE LICENSE IN LICENSE`; that file is a "Modified MIT License".
- **squirrelscan**, rule `security/leaked-secrets` (0.0.183, 16 November 2026, MIT) [P35]. Crawls a running site and reads "the HTML of every crawled page, every inline `<script>`" and the external scripts it fetched. It decides by value: a value under `NEXT_PUBLIC_` "is reported by the pattern that matches its value, not by its name", and is critical when the value belongs to a server-only class. Public-by-design values (Stripe `pk_` keys, Supabase publishable and anon keys, Sentry DSNs, Google browser keys) are reported separately and never count as leaks. Its docs mention neither `.env` files nor source maps, and say "each script is read by itself".

### Row-level security, without a database

Read on 17 November 2026, for k01 to k05 ([../fixtures/CATALOGUE.md](../fixtures/CATALOGUE.md)). The structural checks are covered; Kerckhoffs's `rls-disabled` claims nothing new. What is left is judging policies against what the owner says each table is for, and joining that with what the client bundle ships.

- **splinter** (release 2026.11.0, 17 November 2026, PostgreSQL licence) [P26]. Runs against a live database only: each lint is a SQL view over the catalog, and the exposure lints read a setting PostgREST sets at run time, "**not** present in a plain `psql` connection". Studio's advisors and `supabase db advisors` (local stack or `--remote`) run the same lint set [P27][P36]. Beyond those listed above: 0026 to 0032, GraphQL exposure and security-definer or dynamic-SQL functions that `anon` or `authenticated` can execute.
- **pgrls** (0.57.1, 19 October 2026, MIT, Python) [P37]. 68 rules over a live database, a throwaway one built from the migrations (needs Docker), or **offline**: `--sql-file` parses the DDL with "no Postgres, no container", which it calls "sound but partial", listing the rules it had to skip. SEC001 and SEC032 cover RLS off; SEC006 write policies with nothing to check against (it notes that `update` and `all` reuse `USING`, and that a clause-less `insert` policy grants no write); SEC020 `WITH CHECK (true)`; SEC033 `user_metadata`; SEC049 an exposed, granted table with no effective row filter for `anon` or `authenticated`, where only a literal `true` counts as unfiltered; SEC027 (info) an owner-like column that no policy scopes by. A Z3 prover answers anonymous and cross-tenant reads. Intent is expressed only per rule (allow-lists) or for generating policies (`--model owner`); it reads no bundles. Kerckhoffs uses it as a development cross-check only (`scripts/pgrls-check.js`, run when installed).
- **react-doctor**, rule `supabase-table-missing-rls` [P38]. Static, per migration file: a `create table` in `public` with no later `enable row level security` in the same file. Its source says an enable in a different migration "is not seen", so a table secured in a later migration is reported, and a later `disable` is missed.
- **rls-doctor** (0.5.8, 11 October 2026, MIT) [P39]. Reads a live catalog, and `probe` impersonates app roles in a transaction it rolls back; for the local checks (k06, k07), not static.
- **Squawk** [P40]. Lints migrations for safe deployment (locks, breaking changes); its policy rules ban statements by name (`ban-create-policy`, `ban-alter-row-level-security`) and do not judge whether row-level security is right.

### Firebase rules, without a deployment

Read on 17 November 2026, for k04 ([../fixtures/CATALOGUE.md](../fixtures/CATALOGUE.md)). Every static tool found matches text; none reads the rules as Firebase evaluates them, and none judges them against what the owner says each path is for. What is left for Kerckhoffs's `firebase-open-rules` and `firebase-rules-permissive`: overlapping matches combined with OR (one catch-all grant overrides careful rules elsewhere), version 1 and 2 recursive wildcards, helper functions and `let`, `read` and `write` split into their methods, the Realtime Database cascade, test-mode dates judged against the scan's start, the owner mistakes agents write (create for anyone, an update that checks only the new owner, list open where get is not), and which files `firebase.json` actually deploys.

- **Firebase's own tooling** [P45][P46]. The Emulator Suite runs only the tests a developer writes with `@firebase/rules-unit-testing` (6.0.0, Apache-2.0: `assertSucceeds`, `assertFails`), and needs Java 21 or later by firebase-tools' source. The Rules Playground in the console simulates one request at a time and has no command line. `firebase deploy` (firebase-tools 15.36.0) and the MCP server's `validate_security_rules` compile rules through the Rules API: syntax and type errors, not security. The templates `firebase init` writes are the test-mode catch-all for Firestore, `auth != null` for the Realtime Database, and `if false` for Storage. Kerckhoffs uses the emulators as a development and CI cross-check of its fixtures (`scripts/emulator-check.sh`), never for a user.
- **@firebase/eslint-plugin-security-rules** (0.0.2, 21 April 2026, Apache-2.0) [P41]. Google's own. Parses `.rules` files with Firebase's ANTLR grammar, then `no-open-reads` and `no-open-writes` match the permission text with whitespace removed against `/^allow.*read.*:iftrue;?$/i`; the write rule runs only on files named `firestore.rules`. `no-redundant-matches` finds identical match paths in one scope. No dates, no `auth != null`, no Realtime Database.
- **react-doctor**, rule `firebase-permissive-rules` (0.9.23) [P42]. One regex over `firestore.rules`, `storage.rules` and `database.rules.json`: `if true`, or `if request.auth != null` unless directly followed by `&& request.auth.uid == resource.data.<field>;`.
- **Small linters, 2026** [P43][P44]. firestore-lint (0.1.1, MIT) and firecheck (0.1.0, MIT), and a handful of others with 0 to 2 stars, list test-mode dates, auth-only reads, catch-all wildcards and, for firecheck, an owner taken from the new data. Their READMEs were read, not their code, and none was run; every one describes matching patterns in the text.
- **Semgrep and CodeQL.** No rule for rules files; CodeQL models the client SDK (`Firebase.qll`).
- **Live probers** [P47]. MobSF, the Nuclei template `insecure-firebase-database` and OpenFirebase request a deployed project's data without credentials. Out of scope (Kerckhoffs reads the owner's own code), but they fix what "open" means: an anonymous read, or a path anyone can write.

## What each one sees

| | Object ownership (IDOR) | Built client bundle | Running local app | Database RLS | Rate limits | Public env prefix | Firebase rules |
|---|---|---|---|---|---|---|---|
| Semgrep CE | no rule found | skipped by default | no | no | no rule found | not documented | no rule found |
| CodeQL | no query | not documented | no | no | `js/missing-rate-limiting` | not documented | client SDK only |
| gitleaks | no | if pointed at it | no | no | no | not documented | no |
| TruffleHog | no | if pointed at it | no | no | no | not documented | no |
| OSV-Scanner | no | no | no | no | no | no | no |
| npm audit | no | no | no | no | no | no | no |
| ZAP baseline | no | served responses only; no secret rule | yes | no | no | not documented | no |
| Supabase advisors | structure of policies only | no | live database | yes, structurally | no | no | no |
| pgrls | no | no | live or throwaway database; offline in part | yes, structurally, with a prover | no | no | no |
| HTTP Observatory | no | no | yes, by host and port | no | no | no | no |
| @snytch/nextjs | no | Next.js builds, with source maps | no | no | no | `NEXT_PUBLIC_`, by value, in `.env` and the build | no |
| react-doctor | no | browser artifacts | no | no | no | four prefixes, by name, in artifacts and `package.json` | one regex: `if true`, `auth != null` |
| squirrelscan | no | served scripts only | yes, by crawling | no | no | by value; the prefix only softens a generic match | no |
| Firebase emulators | no | no | the developer's own tests | no | no | no | the real engine, for the requests a test makes |
| @firebase/eslint-plugin-security-rules | no | no | no | no | no | no | `if true` only, by text |

## The gap

Each tool answers one question well. None of them answers the questions in [threat-model.md](threat-model.md) that matter most for agent-written apps, and none of them holds work open until it is fixed.

**1. Ownership.** No tool here checks that a handler which loads a record by an id from the request also checks that the record belongs to the caller. This is the most frequent class in studies of apps written by coding agents [E5][E6]. A useful first check is narrow and structural: a route handler that reads an id from its params or body, queries by that id, and has no comparison against the session user on that path. It will not be complete. It is a gate on the commonest shape of the mistake.

**2. Policies against intent.** splinter finds a table with RLS off or a policy of `USING (true)`. It cannot know that `orders` should be readable only by its owner. Kerckhoffs can read the migrations and the app's queries together, and ask the owner once, in the brief, which tables are per-user. The check then compares the policy with that answer. The CVE that hit 170 apps was a scanner that checked a policy existed, not that it was right [E8]. Firebase rules are the same problem: `request.auth != null` is right for a collection every signed-in user may read and a breach for per-user data, and the linters above match the text without knowing which.

**3. A server-only value that reaches the browser without a public prefix.** Reading `.env` files and bundles with the frameworks' prefix rules is covered: by @snytch/nextjs for Next.js, by react-doctor for four frameworks by name, and by squirrelscan by value on a served site [P32][P33][P35]. Kerckhoffs's `secret-public-prefix` check does the same job across seven frameworks and is not new. The part that is mostly open is a value with no public prefix that still ends up in client code because a module that reads it is imported across the client boundary (a shared module, a `'use client'` file). @snytch/nextjs starts on it for Next.js with `--graph`, which needs a production build's `.next/trace` and reports a structural warning from names the user lists as server-only [P32]; no tool reviewed here documents it for other frameworks or from source. That check is planned in [../fixtures/CATALOGUE.md](../fixtures/CATALOGUE.md#later-the-import-graph).

**4. Things that are written but not connected.** One study found a rate limiter defined in every codebase and wired into none [E6]. A rule that looks for a missing limiter misses this; a rule that checks the limiter is mounted on the login, signup and reset routes catches it. The same applies to auth middleware never attached to a WebSocket upgrade [E6].

**5. Findings that only matter together.** A public key in the bundle is expected. RLS off on one table is a defect. Both together are a breach that needs no credentials. Kerckhoffs reports the combination as its own finding with its own severity, instead of two findings that each look minor.

**6. The loop.** Every tool above reports and stops. Kerckhoffs runs in the same supervisor loop as Itten (brief, lint, inspect, gate, fix): the gate holds the work open while any check fails, the fix goes back to the agent that wrote the code, and the run repeats until the gate passes. Findings use the same contract as Itten's (finding/1), so one gate covers design and security. Where they conflict, security floors come first [Itten ROADMAP, "Architecture"].

**7. Reuse, not reinvention.** Dependency advisories, header grading and secret patterns are solved problems. Kerckhoffs should run OSV-Scanner for dependencies, read splinter's output where the project uses Supabase, and translate both into finding/1, rather than maintain its own advisory database or key catalogue. Its own checks are the ones in the gap above. Which tools to wrap, and whether to require them or treat them as optional, is a structural choice for the plan, not settled here.

## Sources

Tool sources are numbered P. Evidence sources (E) are listed in [threat-model.md](threat-model.md#sources); standards and platform documentation (S) in [../reference/SOURCES.md](../reference/SOURCES.md).

| ID | Source |
|---|---|
| P1 | Semgrep releases. https://github.com/semgrep/semgrep/releases/latest |
| P2 | Semgrep README and rules licence. https://github.com/semgrep/semgrep ; https://github.com/semgrep/semgrep-rules |
| P3 | Semgrep docs, cross-file analysis. https://docs.semgrep.dev/semgrep-code/semgrep-pro-engine-intro |
| P4 | Semgrep docs, CE and paid products compared. https://docs.semgrep.dev/semgrep-pro-vs-oss |
| P5 | Semgrep registry configs. https://semgrep.dev/c/p/javascript ; https://semgrep.dev/c/p/secrets ; https://semgrep.dev/c/p/owasp-top-ten |
| P6 | Semgrep docs, ignoring files. https://docs.semgrep.dev/ignoring-files-folders-code |
| P7 | CodeQL supported languages. https://codeql.github.com/docs/codeql-overview/supported-languages-and-frameworks/ |
| P8 | CodeQL CLI licence. https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md |
| P9 | https://codeql.github.com/codeql-query-help/javascript/js-cors-misconfiguration-for-credentials/ |
| P10 | https://codeql.github.com/codeql-query-help/javascript/js-cors-permissive-configuration/ |
| P11 | https://codeql.github.com/codeql-query-help/javascript/js-missing-rate-limiting/ |
| P12 | https://codeql.github.com/codeql-query-help/javascript/js-stack-trace-exposure/ |
| P13 | CodeQL JavaScript query index. https://codeql.github.com/codeql-query-help/javascript/ |
| P14 | https://github.com/github/codeql/blob/main/javascript/ql/src/Security/CWE-798/HardcodedCredentials.ql |
| P15 | gitleaks README. https://github.com/gitleaks/gitleaks |
| P16 | TruffleHog README. https://github.com/trufflesecurity/trufflehog |
| P17 | OSV-Scanner README. https://github.com/google/osv-scanner |
| P18 | https://google.github.io/osv-scanner/supported-languages-and-lockfiles/ |
| P19 | https://google.github.io/osv-scanner/usage/scan-source |
| P20 | npm audit, CLI v11. https://docs.npmjs.com/cli/v11/commands/npm-audit |
| P21 | https://docs.npmjs.com/auditing-package-dependencies-for-security-vulnerabilities |
| P22 | ZAP baseline scan. https://www.zaproxy.org/docs/docker/baseline-scan/ |
| P23 | ZAP ownership. https://www.zaproxy.org/docs/zap-ownership/ |
| P24 | ZAP alert index. https://www.zaproxy.org/docs/alerts/ |
| P25 | ZAP in Docker. https://www.zaproxy.org/docs/docker/about/ |
| P26 | splinter. https://github.com/supabase/splinter |
| P27 | Supabase database advisors. https://supabase.com/docs/guides/database/database-advisors |
| P28 | https://supabase.com/docs/guides/database/database-linter?lint=0013_rls_disabled_in_public |
| P29 | https://developer.mozilla.org/en-US/observatory/docs/tests_and_scoring |
| P30 | https://github.com/mdn/mdn-http-observatory |
| P31 | https://developer.mozilla.org/en-US/observatory/docs/faq |
| P32 | @snytch/nextjs: registry entry https://registry.npmjs.org/@snytch/nextjs ; README https://github.com/tristandenyer/snytch-nextjs |
| P33 | react-doctor: https://github.com/millionco/react-doctor ; rule `artifact-env-leak`, https://react.doctor/docs/rules/react-doctor/artifact-env-leak |
| P34 | react-doctor rule `package-metadata-secret`, https://react.doctor/docs/rules/react-doctor/package-metadata-secret |
| P35 | squirrelscan rule `security/leaked-secrets`, https://docs.squirrelscan.com/rules/security/leaked-secrets ; https://github.com/squirrelscan/squirrelscan |
| P36 | Supabase CLI reference, `supabase db lint` (plpgsql_check only) and `supabase db advisors` (`--type`, `--level`, `--fail-on`, `--remote`). https://supabase.com/docs/reference/cli/supabase-db-lint |
| P37 | pgrls: https://pypi.org/project/pgrls/ ; https://github.com/pgrls/pgrls ; rules https://github.com/pgrls/pgrls/blob/main/docs/RULES.md |
| P38 | react-doctor rule `supabase-table-missing-rls`: https://www.react.doctor/docs/rules/react-doctor/supabase-table-missing-rls ; source `packages/oxlint-plugin-react-doctor/src/plugin/rules/security-scan/supabase-table-missing-rls.ts` in https://github.com/millionco/react-doctor |
| P39 | rls-doctor: https://registry.npmjs.org/rls-doctor ; https://github.com/subhajitlucky/rls-doctor |
| P40 | Squawk rules: https://squawkhq.com/docs/rules |
| P41 | @firebase/eslint-plugin-security-rules: https://github.com/firebase/eslint-tools |
| P42 | react-doctor rule `firebase-permissive-rules`, source in https://github.com/millionco/react-doctor |
| P43 | firestore-lint: https://github.com/KoseiTanno/firestore-lint |
| P44 | firecheck: https://github.com/Ivanko-del/firecheck ; firebase-rules-audit: https://github.com/cekuu35/firebase-rules-audit |
| P45 | firebase-tools 15.36.0: https://github.com/firebase/firebase-tools ; init templates `templates/init/firestore/firestore.rules`, `templates/init/storage/storage.rules`, `src/init/features/database.ts` ; Emulator Suite: https://firebase.google.com/docs/emulator-suite/install_and_configure |
| P46 | Firebase. *Test your Cloud Firestore Security Rules* (`@firebase/rules-unit-testing`): https://firebase.google.com/docs/firestore/security/test-rules-emulator ; *Rules Playground*: https://firebase.google.com/docs/rules/simulator |
| P47 | MobSF: https://github.com/MobSF/Mobile-Security-Framework-MobSF ; Nuclei template `insecure-firebase-database`: https://github.com/projectdiscovery/nuclei-templates ; OpenFirebase: https://github.com/Icex0/OpenFirebase |
