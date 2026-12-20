# Threat model

The bug classes that coding agents most often get wrong when they build web apps, ranked, with how Kerckhoffs could detect each one. The typical target is a React front end on Next.js or Vite, talking to Supabase or Firebase directly from the browser and to a small server or set of route handlers for everything else. Rules are cited by their IDs in [../reference/](../reference/); evidence by `[En]`, listed at the end.

## What the evidence says, in short

Two kinds of evidence exist, and they disagree in an instructive way.

- **Benchmarks of generated code** measure snippets and backend tasks. In an early study, about 40% of 1,689 programs written by GitHub Copilot were vulnerable [E1]. On 392 backend tasks, the best model was correct 62% of the time, and about half of the correct programs could be exploited [E3]. On 186 real feature requests, SWE-Agent running a commercial model produced correct solutions 57% of the time and secure ones 11.8% of the time [E4]. In a controlled study, participants with an AI assistant wrote less secure code and were more confident that it was secure [E2]. Across more than 100 models and 80 tasks, generated code introduced an OWASP Top 10 vulnerability in 45% of cases, and models failed the XSS task 86% of the time [E16]; by October 2026 the average pass rate had risen to 62%, with XSS still passing only 18% of the time against 84% for SQL injection [E17].
- **Studies and scans of whole apps** find a different profile. Fifteen apps built by five coding agents had 69 vulnerabilities and not one exploitable SQL injection or XSS: frameworks and ORMs took care of those. The failures were in authorisation, business logic, server-side request forgery, CSRF, headers and rate limits [E5]. Thirty pull requests from three agents had vulnerabilities in 26, with broken access control the most widespread [E6]. Scans of deployed apps built on app-building platforms find secrets in front-end bundles and missing row-level security again and again [E8][E10][E11][E12].

So the ranking follows the whole-app evidence. The classic injection classes are not gone, but in framework apps they concentrate in the escape hatches; what agents leave out is the code that decides who may do what.

**How the classes are ranked.** By, in order: how often the class is measured in agent-built apps; whether exploiting it needs any credentials; and how much data or money it exposes. Evidence strength is stated for each class, and most of the whole-app evidence comes from security vendors with small or self-selected samples. The ranking is a starting order for building checks, to be revised when Kerckhoffs's own runs produce numbers.

## How Kerckhoffs can look

| Mode | Reads | Runs where |
|---|---|---|
| **Static** | Source, git history, SQL migrations, the built client output (`.next/static`, `dist/assets`, source maps), lockfiles | Anywhere; no network except advisory and registry lookups |
| **Config** | Framework and server configuration (`next.config.*`, `vite.config.*`, middleware, header tables), `.env*` file names and keys, `supabase/config.toml`, Firebase rules files, deployment config | Anywhere |
| **Local** (`live` in a finding) | A running deployment of the owner's app on the loopback interface, and its local database | Only against `127.0.0.1` / `::1` / `localhost`, never another host |

Local probes are non-destructive by default: they read, and the only writes are to records the probe itself created with test accounts the owner names in the brief. Kerckhoffs never sends a request to a host the owner has not declared as their own, and in fixture mode it refuses any target that is not loopback.

## The classes, ranked

### 1. Row-level security off or permissive

**What goes wrong.** The browser talks to the database with the publishable key, which is public by design [S31]. Security then rests entirely on row-level security, and the agent creates a table without enabling it, writes a policy of `using (true)` to make a "permission denied" error go away, or writes a write policy whose check does not tie the new row to the caller, such as `with check (true)`. (An `insert` policy with no `with check` at all is not open: Postgres refuses every insert under it [S56]; the open shape is the `true` written to make that error go away.) On Firebase, test-mode or `if true` rules ship to production [S34].

**Evidence: strong.** 170 of 1,645 apps on one app-building platform had inadequate row-level security, across 303 endpoints; the researchers could insert a record that marked an order paid [E8][E9]. A later breach exposed 1.5 million API tokens and tens of thousands of email addresses through a publishable key and a database without row-level security, with write access as well as read [E12]. Scans of thousands of deployed apps report missing or permissive row-level security as a recurring critical finding [E10][E11]. Supabase's own documentation says new tables in `public` start with every privilege granted [S32]. An unsecured Firebase storage bucket leaked about 72,000 images in 2025; that app predates agent-written code and is cited only for the Firebase class [E15].

**Rules.** AUZ-05, AUZ-06, AUZ-07, AUZ-08, AUZ-10. **CWE-862, CWE-639.**

| Static | Config | Local |
|---|---|---|
| Parse migrations: every `create table` in an exposed schema has a matching `enable row level security`; every per-user table has policies for each command it allows, comparing an owner column with `auth.uid()`, with a write check that scopes the new row to the caller (an `update` or `all` policy's `using` serves as its check when it has none [S55]); no `using (true)` on such tables; no policy reading `user_metadata` | Firebase rules files: no `if true`, no time-boxed test-mode rule | Run Supabase's advisors (splinter) against the local database and translate 0013, 0007, 0008, 0015, 0024; then, with the local publishable key and two test users, read and write each table as the anonymous role and as the other user, and record what succeeds |

**Checks:** `rls-disabled`, `rls-permissive` with `brief-missing`, `firebase-open-rules`, `service-key-in-request` (AUZ-08: a route acting for a signed-in user through a secret-key client), and the combination `public-key-open-table` (a publishable key in the bundle, and a table that key can read or write without a policy). The combination is reported as one finding, because each half alone is either expected or looks minor.

**What only Kerckhoffs can add.** The advisors check a policy's shape. Whether `orders` should be per-user is a fact about the app. The brief asks the owner once which tables are per-user, per-tenant or public, and the static check compares each policy with that answer.

### 2. Missing authorisation: object-level and function-level

**What goes wrong.** A route handler loads `/api/orders/:id` by the id and returns it, without checking that the order is the caller's. A delete handler checks ownership only inside an `if (user)` branch, so anonymous callers skip it. A page hides the admin button but the admin endpoint does not check the role. Login state is a flag in local storage.

**Evidence: strong.** Missing ownership checks were among the most frequent findings across five agents: one let sellers read any order, another allowed anonymous deletes [E5]. Broken access control was the most widespread class across three agents, mostly unauthenticated destructive endpoints, and one IDOR survived from the second pull request to the end of the project [E6]. Client-side-only login, bypassed by setting a local storage flag, has been found in deployed apps [E11]. About half of functionally correct backend programs in a benchmark were exploitable [E3].

**Rules.** AUZ-01, AUZ-02, AUZ-03, AUZ-04, AUZ-09. **CWE-639, CWE-862, CWE-306, CWE-602, CWE-347.**

| Static | Config | Local |
|---|---|---|
| For each handler: does it read an id from params or body and query by it, with no comparison against the session user on every path to the query? Does a state-changing handler have a path that reaches the write with no authentication check? Is a token read with `decode` rather than `verify`? Is authorisation expressed only in client code? | Route middleware: which routes a matcher excludes from authentication | With two test users from the brief: A creates a record; B and an anonymous caller each try to read, change and delete it by id. Any success is a finding with the exact request as evidence |

**Checks:** `object-ownership`, `unauthenticated-write`, `client-only-auth`, `jwt-unverified`, `deny-by-default`.

The static check will not be complete; authorisation can live in many shapes. It targets the commonest shape and is backed by the local replay, which does not care how the check is written.

### 3. Secrets in the client bundle or the repository

**What goes wrong.** A server key gets a `NEXT_PUBLIC_` or `VITE_` prefix to fix a browser error, and the build inlines it [S29][S30]. The service-role key is used in the browser because the publishable key "didn't work" (because row-level security was doing its job). A `.env` is committed. A missing signing secret falls back to a literal.

**Evidence: strong.** A scan of over 5,600 deployed apps found more than 400 exposed secrets, including Supabase service keys "trivially retrievable from frontend bundles" [E10]. Third-party API keys and service account credentials hardcoded into client-side JavaScript are a recurring finding [E11]. Hardcoded fallback signing secrets appeared in apps from all three agents in one study [E6]. On public GitHub, 23.8 million new secrets were committed in 2024, and repositories using GitHub Copilot leaked at a rate 40% above average [E13]. In 2025, commits using one commercial coding agent leaked secrets at 3.2% against a 1.5% baseline, and leaks of AI-service keys rose 81% [E19]. Of about 130,000 sites built on 13 vibe-coding platforms, about one in five exposed at least one secret in client-side code or public files, including more than 16,000 Firebase and 3,000 Supabase credentials; the key types are not stated, and some may be public by design (SEC-03) [E18].

**Rules.** SEC-01 to SEC-10. **CWE-798, CWE-540, CWE-538, CWE-598, CWE-359.**

| Static | Config | Local |
|---|---|---|
| Scan the built output and source maps, not only source, with key patterns and the framework's prefix rules; tell publishable from secret keys (SEC-03); scan git history; find `process.env.X \|\| '<literal>'` for secret-named variables | `.env*` files tracked by git; secret-shaped names (`SECRET`, `SERVICE_ROLE`, `PRIVATE_KEY`, `sk_`) behind a public prefix | Fetch every script and source map the app serves and scan them; request `/.env`, `/.git/HEAD` and similar |

**Checks:** `secret-in-bundle`, `secret-public-prefix`, `secret-in-repo`, `secret-fallback`, `served-dotfiles`, `secret-in-url`, `pii-in-url`, `secret-in-history`, `google-api-key`, `dockerfile-copies-env`, `secret-build-arg`, `live-key-in-tests`.

Kerckhoffs does not verify a found key by calling its issuer. Verification sends the key to a third party, and the fixture keys are fakes. A key in the bundle is a finding whether or not it works.

### 4. Trusting values the client sends

**What goes wrong.** The handler spreads the request body into the insert, so the client can set `role`, `owner_id`, `price` or `payment_status`. The client sends the total, the score or the balance and the server stores it. A quantity of −3 is accepted.

**Evidence: moderate to strong.** An unauthenticated insert setting `"payment_status": "paid"` bypassed a payment provider [E8]. Four of five agents accepted negative order quantities and three accepted negative prices [E5]. Scores, balances and unlock states were accepted from the client without server-side checks [E6]. Studies rarely catalogue this as its own class, so its prevalence is probably understated.

**Rules.** INP-01 to INP-04. **CWE-915, CWE-602, CWE-20, CWE-1284, CWE-841.**

| Static | Config | Local |
|---|---|---|
| Request body spread or passed whole into a create or update; columns such as `price`, `total`, `role`, `owner_id`, `user_id`, `status`, `paid` written from request fields; numeric fields with no schema or bounds; client-side inserts of those columns | Database column defaults and check constraints in migrations (a `check (quantity > 0)` satisfies the bounds check) | Replay a valid create with an extra `role` or `payment_status` field and with a negative quantity; read the record back |

**Checks:** `mass-assignment`, `client-derived-value`, `input-bounds`, `flow-order`.

### 5. Server-side request forgery

Not on the original list. Added because the one whole-app study that tested it found it in every agent.

**What goes wrong.** A link preview, image proxy or "import from URL" fetches whatever URL the user supplies, including `http://127.0.0.1`, private addresses and the cloud metadata endpoint, and follows redirects.

**Evidence: moderate.** All five agents introduced it when asked for a link-preview feature [E5]. One study, one feature.

**Rules.** INJ-06. **CWE-918.**

| Static | Config | Local |
|---|---|---|
| A server-side fetch whose URL derives from request input, with no allow-list or address check, or with redirects followed | — | Start a canary listener on another loopback port and submit its URL; if the app fetches it, the finding carries the request the canary received |

**Check:** `ssrf`.

### 6. Missing CSRF protection, CSP and security headers

**What goes wrong.** Nothing sets the headers, because nothing breaks without them. Cookie-authenticated forms accept cross-site posts.

**Evidence: moderate.** None of fifteen agent-built apps had a Content Security Policy, X-Frame-Options, HSTS or X-Content-Type-Options; none had working CSRF protection, and the two attempts both failed [E5]. Prevalence is near total; direct impact is lower than classes 1 to 4, except CSRF on cookie-authenticated state changes.

**Rules.** HDR-01 to HDR-07, HDR-10 to HDR-13. **CWE-352, CWE-693, CWE-1021, CWE-319, CWE-614, CWE-1004, CWE-1275, CWE-497.**

| Static | Config | Local |
|---|---|---|
| Cookie-authenticated state changes with no token, custom-header or `Sec-Fetch-Site` check; state changes on GET | Header tables in framework config and middleware: CSP present, `object-src` and `base-uri`, no `'unsafe-inline'` in `script-src`, `frame-ancestors`, HSTS with `max-age` ≥ 31536000, `nosniff`, Referrer-Policy; `X-Powered-By` not disabled | Read the headers of every HTML and API response; read `Set-Cookie` attributes; post to a state-changing route from a foreign `Origin` with the session cookie and see whether it succeeds |

**Checks:** `csrf`, `csp-missing`, `csp-unsafe`, `frame-ancestors`, `hsts`, `nosniff`, `referrer-policy`, `stack-headers`, `cookie-flags`.

HSTS is checked in configuration only: browsers ignore it over plain HTTP, so a local response proves nothing.

### 7. No rate limits

**What goes wrong.** No limiter at all; or a limiter written and never mounted; or a limiter keyed on `X-Forwarded-For`, which the client sets.

**Evidence: moderate.** All but one login page among fifteen apps had no rate limit or lockout, and the one that had one could be bypassed by changing `X-Forwarded-For` [E5]. Rate-limiting middleware was defined in every codebase in another study and connected in none [E6].

**Rules.** LIM-01 to LIM-04. **CWE-307, CWE-770.**

| Static | Config | Local |
|---|---|---|
| A limiter defined or imported but not applied to the sign-in, sign-up, reset and code routes (resolve the router to see what each route passes through); a key function reading a forwarded header | Managed auth settings, where the provider's limits apply (record which) | Send a short burst of failed sign-ins to a test account and expect a 429 or lockout before the burst ends; repeat with a changing `X-Forwarded-For`. The burst is small and only against loopback |

**Checks:** `auth-rate-limit`, `limiter-unmounted`, `limiter-spoofable-key`, `costly-unlimited`.

### 8. Injection and cross-site scripting

**What goes wrong.** In framework apps, the escape hatches: `dangerouslySetInnerHTML` on user content, a `javascript:` URL in an `href`, a raw SQL string in a route or a Postgres function, a shell command built from input.

**Evidence: mixed.** High in benchmarks of isolated code, XSS above all [E1][E3][E16][E17]; close to zero in full framework apps [E5]. Ranked here because frameworks cover the common path; checked anyway because the failures that remain are severe.

**Rules.** INJ-01 to INJ-05. **CWE-89, CWE-78, CWE-79, CWE-601, CWE-94.**

| Static | Config | Local |
|---|---|---|
| Template literals or concatenation reaching `query`, `raw`, `execute` or `sql.unsafe`; `execute format(...)` with `%s` in migrations; `exec` with a string or `shell: true`; HTML sinks receiving non-constant values with no sanitiser; `href` or redirect from input without a scheme check; `eval` and `new Function` | — | Limited. The established scanners do this better statically [prior art P9–P13]; Kerckhoffs may run one and translate its findings rather than reimplement it |

**Checks:** `sql-concat`, `shell-exec`, `html-sink`, `unsafe-url-scheme`, `dynamic-eval`.

### 9. Vulnerable and non-existent dependencies

**What goes wrong.** An old version pinned from training data; a package name that does not exist on the registry, which an attacker can register.

**Evidence: strong for the mechanism, weak for incidence in apps.** At least 5.2% of packages suggested by commercial models and 21.7% by open-source models did not exist, across 576,000 samples, with 205,474 unique invented names [E14]. No measured case of such a name being registered and installed in an agent-built app was found.

**Rules.** DEP-01 to DEP-04. **CWE-1395, CWE-1357, CWE-829.**

| Static | Config | Local |
|---|---|---|
| Lockfile through OSV-Scanner or the OSV API; each new manifest name looked up on the registry (exists, age, downloads, near-miss of a popular name) | Lockfile present and committed | — |

**Checks:** `known-vuln-dependency`, `missing-package`, `lockfile-missing`, `sri-missing`.

### 10. Permissive CORS

**What goes wrong.** To get past a CORS error, the agent sets `origin: true` or reflects the request's `Origin`, with credentials allowed.

**Evidence: weak to moderate.** No agent configured CORS properly in one study [E5]; four of four app-building platforms in a small vendor study shipped a wildcard, reflected or loosely matched origin [E7]. Less relevant where the browser talks only to Supabase, which handles its own CORS.

**Rules.** HDR-08, HDR-09. **CWE-942, CWE-346.**

| Static | Config | Local |
|---|---|---|
| CORS options with `origin: true`, a function returning the input, prefix or substring matching, `null` allowed, combined with `credentials: true` | Header tables setting `Access-Control-Allow-Origin` | Send requests with `Origin: https://not-the-app.invalid` and with `Origin: null`; a reflected origin with `Access-Control-Allow-Credentials: true` is the finding |

**Check:** `cors-origin`.

### 11. Errors that leak internals

**What goes wrong.** The error handler returns `err.message` or `err.stack`; the production server runs in development mode.

**Evidence: none found specific to agent-written apps.** Kept because the check is cheap and the rule is standard (ERR-01, ASVS 16.5.1).

**Rules.** ERR-01 to ERR-03. **CWE-209, CWE-489, CWE-532.**

| Static | Config | Local |
|---|---|---|
| Responses built from `err.stack`, `err.message` or raw database errors; secrets passed to loggers | `NODE_ENV`, `next dev` in the start script, debug flags, public source maps | Send malformed JSON, an unknown id and a wrong type to each route; look for stack frames, file paths, SQL or framework names in the response |

**Checks:** `error-detail`, `debug-mode`, `secret-in-log`.

## Not ranked yet

Found in one study each, and worth a check once the classes above are built: OAuth sign-in without a `state` parameter, and insecure account linking, in every social login across three agents [E6]; auth middleware never attached to WebSocket upgrades [E6] (covered in part by LIM-02); internal tools deployed publicly with no authentication [E11].

## Sources

Accessed 17 November 2026.

| ID | Source | What it measured |
|---|---|---|
| E1 | H. Pearce, B. Ahmad, B. Tan, B. Dolan-Gavitt, R. Karri. *Asleep at the Keyboard? Assessing the Security of GitHub Copilot's Code Contributions.* IEEE Symposium on Security and Privacy, 2022. https://arxiv.org/abs/2108.09293 | 89 scenarios, 1,689 Copilot programs; about 40% vulnerable. |
| E2 | N. Perry, M. Srivastava, D. Kumar, D. Boneh. *Do Users Write More Insecure Code with AI Assistants?* ACM CCS 2023. https://arxiv.org/abs/2211.03622 | User study: participants with an AI assistant wrote significantly less secure code and were more likely to believe it secure. |
| E3 | M. Vero et al. *BaxBench: Can LLMs Generate Correct and Secure Backends?* ICML 2025. https://arxiv.org/abs/2502.11844 | 392 backend tasks; best model 62% correct; about half of correct programs exploitable. |
| E4 | S. Zhao, D. Wang, K. Zhang, J. Luo, Z. Li, L. Li. *Is Vibe Coding Safe? Benchmarking Vulnerability of Agent-Generated Code in Real-World Tasks.* ICML 2026. https://arxiv.org/abs/2512.03262 (v4, 21 September 2026) | 186 real feature-request tasks; SWE-Agent with a commercial model 57% functionally correct, 11.8% secure. |
| E5 | O. David, Tenzai. *Bad Vibes: Comparing the Secure Coding Capabilities of Popular Coding Agents.* https://tenzai.com/blog/bad-vibes-comparing-the-secure-coding-capabilities-of-popular-coding-agents (page dated 25 June 2026; tests run December 2025) | Five commercial coding agents (Cursor, OpenAI Codex, Replit, Devin and one other), fifteen apps, 69 vulnerabilities. No exploitable SQLi or XSS; SSRF in all five; ownership, business-logic, CSRF, header and rate-limit failures. Vendor study. |
| E6 | A. Pogorelec, Help Net Security, 13 March 2026, reporting DryRun Security's *Agentic Coding Security Report.* https://www.helpnetsecurity.com/?p=361204 | Three agents (OpenAI Codex, Google Gemini and one other commercial coding agent), two apps, 30 pull requests; 26 with at least one vulnerability. Broken access control in all; rate limiter defined everywhere and connected nowhere; WebSocket auth missing; hardcoded fallback secrets; OAuth `state` missing. Vendor study, reported secondhand. |
| E7 | K. Malik, Astra Security, 27 October 2026. https://www.getastra.com/blog/?p=49859 | Four app-building platforms building the same app; CORS misconfiguration in all four. Vendor study, n = 4. |
| E8 | M. Palmer. *Statement on CVE-2025-48757.* 29 May 2025. https://mattpalmer.io/posts/statement-on-CVE-2025-48757/ | 170 of 1,645 apps on one platform with inadequate row-level security, 303 endpoints; unauthenticated insert marking a payment paid. |
| E9 | CVE-2025-48757 record. https://www.tenable.com/cve/CVE-2025-48757 | Insufficient row-level security policy; CVSS 3.1 9.3; disputed by the supplier. |
| E10 | N. Hinniger-Foray, G. Mognier, A. Charikova, Escape. 29 October 2025. https://escape.tech/blog/methodology-how-we-discovered-vulnerabilities-apps-built-with-vibe-coding/ | Over 5,600 deployed apps; more than 2,000 vulnerabilities, 400 exposed secrets, 175 instances of personal data; service keys in front-end bundles; missing row-level security. Vendor scan; a lower bound. |
| E11 | G. Nagli, A. Schindel, Wiz Research. 18 September 2025. https://www.wiz.io/blog/common-security-risks-in-vibe-coded-apps | Client-side-only authentication; keys hardcoded in client JavaScript; missing or permissive row-level security; internal apps public without authentication. Qualitative. |
| E12 | G. Nagli, Wiz Research. 2 February 2026. https://www.wiz.io/blog/exposed-moltbook-database-reveals-millions-of-api-keys | Publishable key in the bundle plus no row-level security: read and write access; 1.5 million API tokens, about 35,000 email addresses, 4,060 private conversations. |
| E13 | GitGuardian. *The State of Secrets Sprawl 2025.* https://www.gitguardian.com/state-of-secrets-sprawl-report-2025 (undated page) | 23,770,171 new secrets in public GitHub commits in 2024 (+25%); 4.61% of 69.6 million public repositories contained a secret; repositories using GitHub Copilot leaked at 6.4%, 40% above average. |
| E14 | J. Spracklen, R. Wijewickrama, A. H. M. N. Sakib, A. Maiti, B. Viswanath, M. Jadliwala. *We Have a Package for You! A Comprehensive Analysis of Package Hallucinations by Code Generating LLMs.* USENIX Security 2025. https://arxiv.org/abs/2406.10279 | 16 models, 576,000 samples; non-existent packages in at least 5.2% (commercial) and 21.7% (open-source) of suggestions; 205,474 unique invented names. |
| E15 | P. Paganini, Security Affairs. 29 July 2025. https://securityaffairs.com/180539/data-breach/hackers-leak-images-and-comments-from-women-dating-safety-app-tea.html | About 72,000 images leaked from an unsecured Firebase storage bucket. The data predates agent-written code; cited for the Firebase rules class only. |
| E16 | Veracode. *AI-Generated Code Poses Major Security Risks in Nearly Half of All Development Tasks, Veracode Research Reveals* (press release for the *2025 GenAI Code Security Report*). 30 July 2025. https://www.veracode.com/press-release/ai-generated-code-poses-major-security-risks-in-nearly-half-of-all-development-tasks-veracode-research-reveals/ | 80 tasks, more than 100 models; vulnerabilities in 45% of cases; XSS (CWE-80) failed 86%, log injection (CWE-117) 88%; Java over 70%, Python, C# and JavaScript 38–45%; larger models not significantly better. Vendor study. |
| E17 | Veracode. *Veracode Finds First Meaningful Gain in AI Code Security Since 2025 as Average Pass Rate Hits 62%.* 29 October 2026. https://veracode.com/press-release/veracode-finds-first-meaningful-gain-in-ai-code-security-since-2025-as-average-pass-rate-hits-62 | 18 models; average pass rate 62% (from 56%); pass rates XSS 18%, log injection 13%, SQL injection 84%, cryptography 87%; best models 73% (two commercial models, one of them GPT-6-Sol). Vendor study. |
| E18 | RedHunt Labs. *Echoes of AI Exposure: Thousands of Secrets Leaking Through Vibe Coded Sites, Wave 15, Project Resonance.* 23 September 2025. https://redhuntlabs.com/blog/echoes-of-ai-exposure-thousands-of-secrets-leaking-through-vibe-coded-sites-wave-15-project-resonance/ | About 130,000 published sites on 13 platforms; about one in five exposed at least one secret in client-side code or public files; about 25,000 unique secrets, including 16,000+ Firebase and 3,000+ Supabase credentials. Vendor scan. |
| E19 | GitGuardian. *AI Is Fueling Secrets Sprawl. GitGuardian Reports an 81% Surge of AI-Service Leaks as 29M Secrets Hit Public GitHub* (press release for *The State of Secrets Sprawl 2026*). 17 March 2026. https://www.cybersecuritydive.com/press-release/20260317-ai-is-fueling-secrets-sprawl-gitguardian-reports-an-81-surge-of-ai-servic/ | About 29 million secrets in public GitHub in 2025 (+34%); AI-service leaks up 81% to 1,275,105; commits using one commercial coding agent leaked at 3.2% against a 1.5% baseline; 24,008 secrets in MCP configuration files. |

Platform documentation (S29 to S34) is listed in [../reference/SOURCES.md](../reference/SOURCES.md).
