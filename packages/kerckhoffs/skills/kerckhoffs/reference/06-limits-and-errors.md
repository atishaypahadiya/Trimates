# Limits and errors

## Rate limits

### LIM-01 · Rate-limit authentication
Strength: MUST · Evidence: standard · Applies to: sign-in, sign-up, password reset, one-time codes and token refresh
Maps to: CWE-307 · A07:2025 · ASVS 6.1.1, 6.3.1 (L1)

Limit attempts per account and per client on every authentication endpoint, and document the limits. Where a managed auth service provides the limits, record that it does and which endpoints it covers.

*Why:* ASVS 6.1.1 and 6.3.1 [S2]; the Authentication cheat sheet's protection against automated attacks [S28]. In one study, all but one login page among fifteen agent-built apps had no rate limit or lockout [E5].

### LIM-02 · Mount the limiter on the routes it protects
Strength: MUST · Evidence: research · Applies to: rate-limit and auth middleware

A limiter that is defined but not applied to a route protects nothing. Check that it is mounted on each route in LIM-01, and that the same holds for every transport that reaches the handler, including WebSocket upgrades.

*Why:* in one study, rate-limiting middleware "was defined in every codebase, but no agent connected it to the application", and auth middleware built for REST routes was never attached to the WebSocket upgrade [E6].

### LIM-03 · Key limits on something the client cannot change
Strength: MUST · Evidence: craft · Applies to: limiters keyed by client address
Maps to: CWE-307 · A07:2025

Key a limit by account and by the connection's address as seen by the server or a proxy the server trusts. Do not key it on `X-Forwarded-For` or another header the client can set, unless a trusted proxy overwrites it.

*Why:* the Denial of Service cheat sheet's rate-limiting guidance [S25]. The one agent-built login limiter in [E5] could be bypassed by changing `X-Forwarded-For`.

### LIM-04 · Limit costly and abusable functions
Strength: SHOULD · Evidence: standard · Applies to: sending email or SMS, calling paid APIs, uploads, exports, search
Maps to: CWE-770 · ASVS 2.4.1 (L2)

*Why:* ASVS 2.4.1 covers anti-automation against data exfiltration, quota exhaustion and "overuse of costly resources" [S2]. CWE-770 is not mapped to any Top 10:2025 category [S1].

## Errors and logs

### ERR-01 · Return generic errors
Strength: SHOULD · Evidence: standard · Applies to: every error response
Maps to: CWE-209 · A10:2025 · ASVS 16.5.1 (L2)

An unexpected error returns a generic message and a reference id. Stack traces, query text, file paths, framework names and secrets go to the server log only.

*Why:* ASVS 16.5.1 [S2]; the Error Handling cheat sheet's global handler [S17]. An error that names the query and table tells an attacker where to aim INJ-01.

### ERR-02 · Turn off debug modes in production
Strength: SHOULD · Evidence: standard · Applies to: framework and server configuration
Maps to: CWE-489 · A02:2025 · ASVS 13.4.2 (L2)

Run the production build (`NODE_ENV=production`, `next start` not `next dev`, no debug flag in the server). Do not ship source maps publicly unless the source is public.

*Why:* ASVS 13.4.2 [S2]. Development servers show full stack traces and source in the browser. A source map's `sourcesContent` holds the original source itself [S53]; Next.js keeps browser source maps off in production for that reason [S54], while Create React App writes them by default [S50].

### ERR-03 · Keep secrets and tokens out of logs
Strength: SHOULD · Evidence: craft · Applies to: request logging, error reporting, analytics
Maps to: CWE-532 · A09:2025 · ASVS 16.2.5 (L2)

Do not log passwords, access tokens, session ids or API keys; mask them when a log must record that one was present.

*Why:* the Logging cheat sheet [S18]; ASVS 16.2.5 [S2]. Logs are kept longer and read by more people than the systems they record.
