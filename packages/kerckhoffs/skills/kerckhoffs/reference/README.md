# Security rules

A reference set of security rules for web applications, with the source behind each rule and the bug classes it maps to. It is the rule base for Kerckhoffs's checks, and is written so a person can use it without the tool.

The set is built on the OWASP Application Security Verification Standard 5.0.0 [S2], mapped to the OWASP Top 10:2025 [S1] and to CWE 5.0 [S3], and extended with the OWASP Cheat Sheet Series, the web platform standards, and the documentation of the frameworks and back-end services the checks target. Every rule carries an identifier, a strength, an evidence level and its mappings, so it can be cited in a finding, checked by a tool, or overridden on purpose.

## Files

| File | Prefix | Covers |
|---|---|---|
| [01-secrets.md](01-secrets.md) | SEC | Keys and credentials in source, history, client bundles and deployments |
| [02-authorisation.md](02-authorisation.md) | AUZ | Access to functions and objects, row-level security, tokens |
| [03-input.md](03-input.md) | INP | Trusting values the client sends: validation, mass assignment, server-derived fields |
| [04-injection.md](04-injection.md) | INJ | SQL and command injection, cross-site scripting, server-side request forgery |
| [05-browser.md](05-browser.md) | HDR | Content Security Policy, security headers, CORS, cookies, cross-site request forgery |
| [06-limits-and-errors.md](06-limits-and-errors.md) | LIM, ERR | Rate limits and anti-automation; error responses and logs |
| [07-dependencies.md](07-dependencies.md) | DEP | Known-vulnerable, missing and untrusted packages |
| [08-authentication.md](08-authentication.md) | ATH | Sign-in settings and flows: redirects, token lifetimes, confirmations |

Prefixes do not overlap Itten's, so findings from both can share one gate.

## Rule format

```
### AUZ-01 · Check ownership on every object access
Strength: MUST · Evidence: standard · Applies to: handlers that load a record by an id from the request
Maps to: CWE-639, CWE-566 · A01:2025 · ASVS 8.2.2 (L1)
<rule>
*Why:* <reason> [S2][S13]
```

**Strength** follows RFC 2119, as in Itten: **MUST** (a violation is a defect), **SHOULD** (deviate only with a recorded reason), **MAY** (an option worth considering). In the gate, a SHOULD finding holds the work open until it is fixed or an override with its reason is recorded.

**Evidence** states what kind of authority stands behind a rule:

| Level | Meaning | Changes when |
|---|---|---|
| `standard` | A requirement in a published standard: ASVS, the WHATWG Fetch standard, a W3C specification. | A new version of the standard is published. |
| `platform` | The documented behaviour or instruction of a framework or service (Next.js, Vite, Supabase, Firebase). | The vendor changes the behaviour or the documentation. |
| `research` | A measured finding, from a published study or a disclosed incident. | New evidence contradicts it. |
| `craft` | Expert consensus without a normative requirement, chiefly the OWASP Cheat Sheet Series. | Practice changes. |
| `taste` | A stated preference of this repository's owner. | The owner changes their mind. |

**Maps to** gives the CWE entries (CWE List 5.0), the Top 10:2025 category those entries are mapped to on OWASP's own pages, and the ASVS 5.0.0 requirement with its level. ASVS IDs are written without the version prefix; in a finding they are written in full, as `v5.0.0-8.2.2`, as ASVS recommends [S2]. A rule with no Top 10 category maps to a CWE that OWASP did not place in any 2025 category.

Rule identifiers are stable. A retired rule keeps its number and is marked retired.

## How strengths were set

1. An ASVS Level 1 requirement is a MUST.
2. An ASVS Level 2 requirement is a SHOULD, unless a source the corpus cites describes the weakness being exploited in apps of the kind Kerckhoffs checks, or a cheat sheet calls it mandatory. Then it is a MUST, and the rule says why. These rules are SEC-01, SEC-04, SEC-05, INP-02, INJ-06 and HDR-11.
3. A rule backed only by a platform's documentation takes the platform's own wording: "never" is a MUST.

## Mapping notes

- **No CWE covers row-level security.** CWE 5.0 has no entry for a database table left open by missing or permissive row-level policies. The rules map it to CWE-862 (Missing Authorization) when no policy applies, and to CWE-639 or CWE-566 when a policy lets one user's key reach another user's rows [S3].
- **Some CWEs are not for findings.** CWE-16, CWE-1035 and CWE-937 are categories whose mapping use MITRE marks Prohibited. CWE-200, CWE-284, CWE-285 and CWE-693 are marked Discouraged. The rules use a more specific entry wherever one exists. HDR-01 maps to CWE-693 only because no narrower entry covers a missing Content Security Policy [S3].
- **CWE titles.** CWE 5.0 dropped the alternate terms that used to follow some titles in brackets, so CWE-89 is now "Improper Neutralization of Special Elements used in an SQL Command". OWASP's 2025 pages still use the older titles [S1][S3].
- **Rate limits have no Top 10 category.** CWE-770 is mapped to no 2025 category; CWE-307 is in A07 [S1].

## Scope

The set covers web applications: a browser front end, its API, and the database or back-end service behind it. It is weighted to the stacks coding agents most often produce, chiefly React-based front ends on Next.js or Vite with Supabase or Firebase behind them, because those are where the failures in [../research/threat-model.md](../research/threat-model.md) were measured. Rules that depend on one platform say so in *Applies to*.

Kerckhoffs applies these rules to the owner's own code and deployments only. Nothing in this set is a licence to test anyone else's.

Not covered yet: authentication design (password storage, MFA, account recovery), OAuth and OpenID Connect, file uploads, WebSockets beyond authorisation, and mobile clients. These are ASVS chapters V5, V6, V10 and V17 in part, and are candidates for later versions.

## Sources

Every citation `[Sn]` resolves in [SOURCES.md](SOURCES.md). Standards and cheat sheets are paraphrased, not reproduced. ASVS, the Top 10 and the Cheat Sheet Series are published by the OWASP Foundation under CC BY-SA 4.0; CWE is © The MITRE Corporation.

This project is independent and is not affiliated with or endorsed by the OWASP Foundation or MITRE.
