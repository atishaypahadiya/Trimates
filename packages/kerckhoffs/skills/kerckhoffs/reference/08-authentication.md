# Authentication

### ATH-01 · Keep the sign-in settings that guard accounts on
Strength: MUST · Evidence: platform · Applies to: Supabase Auth, as `supabase/config.toml` sets it
Maps to: CWE-601, CWE-613, CWE-287 · A01:2025, A07:2025

Sign-in, magic-link and password-reset redirects go only to hosts listed exactly, over https (http for localhost only). Refresh tokens rotate. An email change is confirmed by the old address as well as the new one. For a project real users sign up to, email addresses are confirmed before use, a long-lived session reauthenticates before changing the password, and access tokens and emailed codes last an hour or less.

*Why:* the Site URL and redirect list are "an allow-list for redirects" [S59], and Supabase's `*` and `**` match across a host's labels, which Supabase advises against in production [S108]: a wildcard over a shared domain lets anyone who can deploy there receive a user's tokens. Without rotation "the refresh token will never expire"; without double confirmation "only the new email is required to confirm" [S59], so a stolen session can take the account. Email confirmations and reauthentication before a password change are off in the CLI's defaults [S59], fine for a local stack and not for real users; Kerckhoffs reports those as info.

### ATH-02 · Use the PKCE flow for sign-in links and OAuth
Strength: SHOULD · Evidence: platform · Applies to: Supabase clients in browser code
Maps to: CWE-598 · A06:2025

Create Supabase clients with `flowType: 'pkce'`, and exchange the returned code on the redirect page.

*Why:* in the implicit flow "the access and refresh tokens are contained in the URL fragment" [S109], where browser history, synced tabs and screenshots keep them. The PKCE flow returns a code instead, valid for five minutes and exchangeable once [S110].
