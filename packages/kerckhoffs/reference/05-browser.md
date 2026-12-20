# Browser controls

Headers and cookie attributes that tell the browser what a page may load, who may read its responses, and when to send credentials. Most can be checked in configuration and confirmed against a running local deployment.

## Content Security Policy and headers

### HDR-01 · Send a Content Security Policy
Strength: SHOULD · Evidence: standard · Applies to: every HTML response
Maps to: CWE-693 · A06:2025 · ASVS 3.4.3 (L2)

Every HTML response carries a `Content-Security-Policy` header that includes at least `object-src 'none'` and `base-uri 'none'`, and restricts scripts with an allow-list, nonces or hashes.

*Why:* ASVS 3.4.3 sets this as the minimum policy [S2]. A policy limits what an injected script can do when INJ-03 fails. No coding agent in one study set a Content Security Policy [E5]. CWE-693 is a Discouraged mapping, used because no narrower entry covers a missing policy [S3].

### HDR-02 · Make the policy strict: nonces or hashes, no `'unsafe-inline'` for scripts
Strength: SHOULD · Evidence: craft · Applies to: the `script-src` directive

Prefer a strict policy, `script-src 'nonce-{random}' 'strict-dynamic'` or the hash-based equivalent, with a fresh nonce per response. Do not use `'unsafe-inline'` or `'unsafe-eval'` in `script-src`.

*Why:* the CSP cheat sheet recommends a strict policy and flags both keywords [S14]. Nonces, hashes and `'strict-dynamic'` are defined in CSP Level 3, a W3C Working Draft whose header is widely supported [S5][S6]. ASVS requires a per-response nonce or hash policy only at Level 3 [S2], so this is SHOULD.

### HDR-03 · Forbid framing unless it is needed
Strength: SHOULD · Evidence: standard · Applies to: every response
Maps to: CWE-1021 · A06:2025 · ASVS 3.4.6 (L2)

Set `frame-ancestors 'none'` (or `'self'`, or the hosts that may embed the page) in the Content Security Policy. `X-Frame-Options` may be added for old browsers but is not relied upon.

*Why:* ASVS 3.4.6, which calls `X-Frame-Options` obsolete [S2]; the Clickjacking Defense cheat sheet [S27].

### HDR-04 · Send HSTS for at least a year
Strength: MUST · Evidence: standard · Applies to: production responses over HTTPS
Maps to: CWE-319 · A04:2025 · ASVS 3.4.1 (L1)

Send `Strict-Transport-Security` with `max-age` of at least 31536000 on all responses, with `includeSubDomains` where every subdomain serves HTTPS.

*Why:* ASVS 3.4.1 [S2]; the HSTS cheat sheet recommends two years and a short trial value during roll-out [S16]. Browsers ignore the header over plain HTTP, so on a local deployment this is checked in the production configuration, not in the local response.

### HDR-05 · Send `X-Content-Type-Options: nosniff`
Strength: SHOULD · Evidence: standard · Applies to: every response
Maps to: ASVS 3.4.4 (L2)

*Why:* ASVS 3.4.4 [S2]; HTTP Headers cheat sheet [S15]. Stops the browser from running a response as a different type than it was served as.

### HDR-06 · Set a Referrer-Policy
Strength: SHOULD · Evidence: standard · Applies to: every response
Maps to: ASVS 3.4.5 (L2)

Use `strict-origin-when-cross-origin` or stricter.

*Why:* ASVS 3.4.5 [S2]; the HTTP Headers cheat sheet's recommended value [S15]. Stops paths and query strings leaking to third parties.

### HDR-07 · Do not advertise the stack
Strength: SHOULD · Evidence: craft · Applies to: every response
Maps to: CWE-497 · A01:2025 · ASVS 13.4.6 (L3)

Remove `X-Powered-By` and keep `Server` free of product versions.

*Why:* the HTTP Headers cheat sheet [S15]. Version headers tell an attacker which advisories to try.

## Cross-origin resource sharing

### HDR-08 · Allow origins from a fixed list
Strength: MUST · Evidence: standard · Applies to: every response that sets `Access-Control-Allow-Origin`
Maps to: CWE-942, CWE-346 · A02:2025, A07:2025 · ASVS 3.4.2 (L1)

`Access-Control-Allow-Origin` is a fixed value, or the request's `Origin` matched exactly against an allow-list. Never echo the request's `Origin` unchecked, never allow `null`, never match by prefix or substring, and send `Vary: Origin` when the value depends on the request. Use `*` only on responses with nothing private in them.

*Why:* ASVS 3.4.2 [S2]; the HTTP Headers cheat sheet's CORS guidance [S15]. No coding agent in one study configured CORS properly [E5], and four of four app-building platforms in a small vendor study shipped a wildcard, reflected or loosely matched origin [E7].

### HDR-09 · Never combine credentials with a wildcard or a reflected origin
Strength: MUST · Evidence: standard · Applies to: responses with `Access-Control-Allow-Credentials: true`
Maps to: CWE-942 · A02:2025 · ASVS 3.4.2 (L1)

*Why:* the Fetch standard forbids `*` when credentials are included [S4], so the common workaround is to reflect the request's origin with credentials allowed. That lets any site read the user's private responses, and is worse than the error it removed. The cheat sheet allows credentials only with an exact-match allow-list [S15].

## Cookies and cross-site requests

### HDR-10 · Mark session cookies `Secure` with a `__Host-` or `__Secure-` prefix
Strength: MUST · Evidence: standard · Applies to: cookies that carry a session or other credential
Maps to: CWE-614 · A02:2025 · ASVS 3.3.1 (L1)

*Why:* ASVS 3.3.1 [S2]. The Session Management cheat sheet recommends `__Host-` for session ids (`Secure`, no `Domain`, `Path=/`) [S23].

### HDR-11 · Mark session cookies `HttpOnly`
Strength: MUST · Evidence: standard · Applies to: cookies that scripts do not need to read
Maps to: CWE-1004 · A02:2025 · ASVS 3.3.4 (L2)

*Why:* ASVS 3.3.4 [S2]. A Level 2 requirement held at MUST because the Session Management cheat sheet calls `HttpOnly` mandatory for session cookies [S23]: without it, any script injection reads the session.

### HDR-12 · Set `SameSite` on every cookie according to its purpose
Strength: SHOULD · Evidence: standard · Applies to: all cookies
Maps to: CWE-1275 · A01:2025 · ASVS 3.3.2 (L2)

`Lax` or `Strict` for session cookies; `None` only where a cross-site request genuinely needs the cookie, and then with `Secure`.

*Why:* ASVS 3.3.2 [S2]; Session Management cheat sheet [S23].

### HDR-13 · Verify that state-changing requests come from the app
Strength: MUST · Evidence: standard · Applies to: endpoints authenticated by cookies
Maps to: CWE-352 · A01:2025 · ASVS 3.5.1, 3.5.3 (L1)

Requests that change state use POST, PUT, PATCH or DELETE, never GET, and are checked for forgery: an anti-forgery token, a custom request header that forces a CORS preflight, or a check of the `Sec-Fetch-Site` header. `SameSite` cookies alone are a second layer, not the control.

*Why:* ASVS 3.5.1 and 3.5.3 [S2]; the CSRF Prevention cheat sheet [S26]. In one study none of fifteen agent-built apps had working CSRF protection; two attempts both failed [E5]. Apps that authenticate with a bearer token in a header, not a cookie, are not exposed in this way.
