# Injection

Untrusted data that reaches an interpreter (a database, a shell, the browser's HTML parser, a server's HTTP client) as code or as a destination instead of as data.

### INJ-01 · Parameterise every query
Strength: MUST · Evidence: standard · Applies to: SQL and NoSQL queries in application code, and dynamic SQL in database functions
Maps to: CWE-89, CWE-943 · A05:2025 · ASVS 1.2.4 (L1)

Pass values as parameters, through the driver's placeholders, a query builder or an ORM. Never build a query by concatenating or interpolating input, including in template literals and in Postgres functions that run `execute` on a built string. Where an identifier such as a column or sort order must vary, take it from a fixed allow-list. With Supabase, filter with the specific methods (`.eq`, `.ilike`, `.in`), not a filter string built from input for `.or()`, `.filter()` or `.not()`, and never pass the request's whole body to `.match()`.

*Why:* ASVS 1.2.4 [S2]. The SQL Injection Prevention cheat sheet makes parameterised queries the primary defence, allow-lists the defence for identifiers, and calls manual escaping "strongly discouraged" [S10][S11]. Coding agents mostly get this right in full apps [E5]; the rule stays because the exceptions are the raw-SQL paths a framework does not cover. supabase-js passes the string `.or()` takes, and the operator and value of `.filter()` and `.not()`, to PostgREST as written, and asks the caller to make sure it is "properly sanitized" [S119]; PostgREST reads `,` `.` `:` `*` `(` `)` in a filter as syntax [S120].

### INJ-02 · Never pass input to a shell
Strength: MUST · Evidence: standard · Applies to: `child_process`, `subprocess` and equivalents
Maps to: CWE-78 · A05:2025 · ASVS 1.2.5 (L1)

Call programs with an argument array and no shell (`execFile`, `spawn` without `shell: true`). Never build a command string from input.

*Why:* ASVS 1.2.5 [S2].

### INJ-03 · Render untrusted content as text
Strength: MUST · Evidence: standard · Applies to: React, Vue, Svelte and plain DOM code
Maps to: CWE-79 · A05:2025 · ASVS 3.2.2, 1.3.1 (L1)

Render user or third-party content with the framework's escaping, or with `textContent`. Where HTML must be rendered (`dangerouslySetInnerHTML`, `v-html`, `{@html}`, `innerHTML`, `insertAdjacentHTML`), sanitise it first with a maintained sanitiser such as DOMPurify.

*Why:* ASVS 3.2.2 and 1.3.1 [S2]. The XSS Prevention cheat sheet names framework escape hatches, including `dangerouslySetInnerHTML`, as the places frameworks stop protecting [S12]; the DOM XSS cheat sheet lists the dangerous sinks [S13]. Generated code fails XSS defences far more often than SQL injection defences in benchmark tasks [E16][E17]; in full framework apps built by coding agents, auto-escaping prevented exploitation [E5], so the risk concentrates in the escape hatches.

### INJ-04 · Allow only safe schemes in URLs built from input
Strength: MUST · Evidence: standard · Applies to: `href`, `src`, redirects and links built from user data
Maps to: CWE-79, CWE-601 · A05:2025, A01:2025 · ASVS 1.2.2 (L1)

Accept `https:` (and `http:` or `mailto:` where needed). Reject `javascript:` and `data:` URLs. Redirect only to paths on the same site or to an allow-list.

*Why:* ASVS 1.2.2 requires that only safe URL protocols are permitted [S2]. React escapes text but renders a `javascript:` URL in `href` as a link.

### INJ-05 · No dynamic code execution on input
Strength: MUST · Evidence: standard · Applies to: `eval`, `new Function`, string `setTimeout` and `setInterval`, template engines compiled from input
Maps to: CWE-94, CWE-95 · A05:2025 · ASVS 1.3.2 (L1)

*Why:* ASVS 1.3.2 [S2]; the DOM XSS cheat sheet [S13].

### INJ-06 · Fetch only allowed destinations from the server
Strength: MUST · Evidence: standard · Applies to: link previews, webhooks, image proxies, imports from a URL
Maps to: CWE-918 · A01:2025 · ASVS 1.3.6, 15.3.2 (L2)

When the server fetches a URL that came from a user, check the scheme, host and port against an allow-list; resolve the host and refuse private, loopback and link-local addresses, including the cloud metadata address; and do not follow redirects.

*Why:* ASVS 1.3.6 and 15.3.2 [S2]; the SSRF Prevention cheat sheet [S21]. A Level 2 requirement held at MUST here: every one of five coding agents introduced server-side request forgery when asked to build a link-preview feature [E5].
