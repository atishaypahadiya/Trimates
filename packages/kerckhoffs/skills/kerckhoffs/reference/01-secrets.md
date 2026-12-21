# Secrets

A secret is any value that grants access on its own: an API key that can spend money or read data, a database key that bypasses row-level security, a token-signing key, a password. Some keys are public by design and are not secrets; SEC-03 separates the two.

### SEC-01 · No secret in the client bundle
Strength: MUST · Evidence: standard · Applies to: everything shipped to a browser
Maps to: CWE-798, CWE-540 · A07:2025, A01:2025 · ASVS 13.3.1 (L2)

No secret may appear in any file served to the browser: JavaScript bundles, source maps, HTML, JSON fetched at load, or inlined environment values. Check the built output, not only the source, because build tools inline values that never appear as literals in source.

What is served depends on the framework, and the check reads only that: Vite's `dist` (only `dist/client` when the SSR layout splits client and server) [S46][S47]; Next.js's `.next/static`, never the rest of `.next`, and `out` for a static export [S48][S49]; Create React App's `build` [S50]; Astro's `dist`, or `dist/client` beside `dist/server` [S51]; SvelteKit's client output and its adapters' client directories [S52]. The same secret in server output is not a finding.

*Why:* ASVS states that secrets "must not be included in application source code or included in build artifacts" [S2]. Anything sent to a browser can be read by anyone who loads the page. This is a Level 2 requirement held at MUST here because secrets in served JavaScript have been found across thousands of deployed apps of the kind Kerckhoffs checks, including database keys that bypass row-level security [E10][E11][E18].

### SEC-02 · Never give a secret a public prefix
Strength: MUST · Evidence: platform · Applies to: Next.js, Vite, Create React App, Expo, Vue CLI, SvelteKit, Astro and any framework that exposes variables by prefix
Maps to: CWE-798, CWE-540 · A07:2025, A01:2025

A variable whose name starts with the framework's public prefix must hold only values that are safe to publish: `NEXT_PUBLIC_` in Next.js, `VITE_` or the configured `envPrefix` in Vite, `REACT_APP_` in Create React App, `EXPO_PUBLIC_` in Expo, `VUE_APP_` in Vue CLI, `PUBLIC_` (or the configured `publicPrefix`) in SvelteKit 2 and `PUBLIC_` in Astro. A secret stays in an unprefixed variable read only by server code.

*Why:* Next.js inlines `NEXT_PUBLIC_` values into the JavaScript sent to the browser at build time [S29]. Vite exposes `VITE_` values in client source and says they "should not contain sensitive information" [S30]; a configured `envPrefix` replaces the default [S37]. Create React App embeds `REACT_APP_` values "into the build, meaning anyone can view them" [S38]; Expo's are "visible in plain-text in your compiled application" [S39]; Vue CLI's are "statically embedded into the client bundle" [S40]. SvelteKit 2 exposes `PUBLIC_` variables through `$env/static/public`, deprecated in SvelteKit 3 [S41][S42], and Astro makes `PUBLIC_` variables available in client-side code [S43]. Adding the prefix is the usual way to make a "missing variable" error go away in the browser, and it publishes the value.

### SEC-03 · Know which keys are public by design
Strength: MUST · Evidence: platform · Applies to: services that issue both a public and a secret key
Maps to: CWE-798 · A07:2025

Treat a publishable key (Supabase `sb_publishable_…` or the legacy `anon` key; Stripe `pk_…`) as public, and protect data with authorisation rules (AUZ-05 to AUZ-07), not by hiding the key. Never send a secret key (Supabase `sb_secret_…` or the legacy `service_role` key; Stripe `sk_…` or `rk_…`) to a browser, even on localhost.

Keys with no public half are secret wherever they appear: Stripe webhook signing secrets (`whsec_…`), OpenAI and Anthropic API keys, GitHub tokens, AWS access key IDs, Slack tokens, SendGrid keys, Vercel tokens (`vcp_`, `vci_`, `vca_`, `vcr_`, `vck_`) [S90][S91], Pinecone keys (`pckey_`) [S95], Resend keys and QStash signing keys in the shape of their issuers' examples (`re_`, `sig_`) [S92][S94], private keys in PEM, and database URLs with a password in them [S69]–[S77]. Some shapes are shared. Stripe and Clerk both issue `pk_` and `sk_` keys and `whsec_` webhook secrets [S35][S86][S87]: the variable's name or the file's imports say which, and when nothing does, name both. A Google API key (`AIza…`) identifies a Firebase project and is public by design [S78], but a key works for every API its Google Cloud project allows, and enabling the Gemini API makes an unrestricted key a Gemini credential [S88]. In a project that uses Gemini, treat every Google API key as secret; elsewhere, restrict each one to the APIs it needs and the sites or apps that call it [S89]. Keys whose issuers document no prefix (Resend, Twilio, Upstash, Pinecone, Mailgun, Postmark) are known by the names their documentation gives them, such as `RESEND_API_KEY` or `TWILIO_AUTH_TOKEN` [S92]–[S97]; a Twilio SID is an identifier, and Postmark's `POSTMARK_API_TEST` a documented test token, so neither is a secret.

*Why:* Supabase documents its publishable key as safe to expose because it only reaches what row-level security allows, and its secret and `service_role` keys as bypassing row-level security entirely [S31][S32]. Stripe documents only publishable keys as safe to expose [S35]. A checker that flags every key produces noise; one that flags none misses the key that matters.

### SEC-04 · No secret in source or history
Strength: MUST · Evidence: standard · Applies to: the repository, including every commit
Maps to: CWE-798, CWE-540 · A07:2025, A01:2025 · ASVS 13.3.1 (L2)

Keep secrets out of source files, committed `.env` files, configuration (a compose file's `environment`, and any file it names as an `env_file`) and git history. A secret that reached history stays compromised after the file is deleted; rotate it. A secret only in commits that were never pushed has not left the machine: take it out of those commits before pushing. Container images are SEC-10.

*Why:* ASVS 13.3.1 [S2]. GitHub's guidance for a committed secret is to "first revoke or rotate the secret": commits taken out of history stay reachable by their id, and forks keep them [S81]. The Secrets Management cheat sheet recommends detecting secrets before commit, in the editor or a pre-commit hook, and never passing secrets through container `ENV` or `ARG` [S7]. A Level 2 requirement held at MUST here: millions of secrets are committed to public repositories each year [E13].

### SEC-05 · No hard-coded fallback for a missing secret
Strength: MUST · Evidence: standard · Applies to: code that reads a secret from the environment
Maps to: CWE-798 · A07:2025 · ASVS 13.3.1 (L2)

When a required secret is missing, fail at start-up. Do not fall back to a literal, as in `process.env.JWT_SECRET || 'dev-secret'`.

*Why:* the fallback is a hard-coded credential that is used in production whenever the variable is not set, and anyone who reads the source can forge tokens with it [S2][S3]. Hard-coded fallback signing secrets were found in apps built by all three agents in one study [E6].

### SEC-06 · Never serve repository or environment files
Strength: MUST · Evidence: standard · Applies to: deployments
Maps to: CWE-538 · A01:2025 · ASVS 13.4.1 (L1)

`/.git/`, `/.env` and similar files must not be reachable on a deployed site.

*Why:* ASVS 13.4.1 (L1) requires deploying without source-control metadata or making it inaccessible [S2]. A served `.git` directory lets anyone rebuild the source, history and any secret in it.

### SEC-07 · No secret in a URL
Strength: MUST · Evidence: standard · Applies to: requests the app makes or links it generates
Maps to: CWE-598 · A06:2025 · ASVS 14.2.1 (L1)

Never put an API key or session token in a URL, in its query string or its fragment. Send it in a header or the body.

*Why:* ASVS 14.2.1 names API keys and session tokens as data that must not appear in URLs [S2]. URLs are written to server logs, proxy logs and browser history, and leak to third parties in the `Referer` header. A fragment stays in history and every script on the page can read it; OAuth's security practice drops the implicit grant so that access tokens "are not exposed in URLs" [S83].

### SEC-08 · Use documented test secrets in tests and fixtures
Strength: SHOULD · Evidence: craft · Applies to: test suites, fixtures, examples and documentation

Where a test needs a value shaped like a secret, use a test format the issuer documents (Stripe's `sk_test_` prefix, AWS's published example key pair) or a value that is plainly not a key. Never use a realistic live-key shape.

*Why:* the Secrets Management cheat sheet recommends standard test secrets used across the organisation, so that scanners can be tuned to them and real leaks stand out [S7]. Stripe documents its sandbox prefixes [S35]; AWS publishes `AKIAIOSFODNN7EXAMPLE` as an example access key ID [S36].

### SEC-09 · No personal data in a URL
Strength: SHOULD · Evidence: standard · Applies to: requests the app makes or links it generates
Maps to: CWE-598, CWE-359 · A06:2025 · ASVS 14.2.1 (L1)

Do not put an email address or phone number in a URL. Send it in the body of a POST, or name the person by the session or an opaque id. A one-time link sent by email may name the account it was sent to.

*Why:* ASVS 14.2.1 keeps sensitive information out of URLs and query strings [S2]. A URL is kept by server logs, proxies, analytics and browser history, and sent to other sites in the `Referer` header. SHOULD, not MUST: a parameter's name is the only evidence that its value is personal.

### SEC-10 · Keep secrets out of container images
Strength: MUST · Evidence: platform · Applies to: Dockerfiles and their build contexts
Maps to: CWE-538 · A02:2025 · ASVS 13.3.1 (L2)

Do not copy an environment file into an image, by name or with the rest of the build context, and do not pass a secret as a build argument, in a Dockerfile or in a compose file's `build: args`. The build context is the one the compose file names, when one does [S100]. Exclude `.env*` in `.dockerignore`, give the container its values when it runs, and give the build any secret it needs as a secret mount.

*Why:* Docker: "Build arguments and environment variables are inappropriate for passing secrets … because they persist in the final image" [S79][S84]. A file copied in is in a layer of the image, for anyone who can pull it; `.dockerignore` is how a file stays out of the context [S80].
