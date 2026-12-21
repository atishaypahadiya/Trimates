# Authorisation

Who may call a function, and which records they may touch through it. In apps where the browser talks to the database directly, the database's row-level rules are the authorisation layer, so they are covered here too.

## Functions and objects

### AUZ-01 · Check ownership on every object access
Strength: MUST · Evidence: standard · Applies to: handlers that read, change or delete a record named by an id from the request
Maps to: CWE-639, CWE-566 · A01:2025 · ASVS 8.2.2 (L1)

When a handler loads a record by an id taken from the path, query or body, it must also check that the caller may act on that record: scope the query to the caller (`where id = $1 and owner_id = $2`), or compare the record's owner with the session user before acting. An unguessable id is not a check.

*Why:* ASVS 8.2.2 requires data-specific access to be restricted to consumers with explicit permission to the item, naming IDOR and BOLA [S2]. The IDOR cheat sheet notes that random identifiers make guessing harder but "access control checks are essential" [S9]. Missing ownership checks were among the most frequent findings in apps built by coding agents [E5][E6].

### AUZ-02 · Require authentication and permission for every sensitive function
Strength: MUST · Evidence: standard · Applies to: every route, server action and RPC that changes state or returns private data
Maps to: CWE-862, CWE-306 · A01:2025, A07:2025 · ASVS 8.2.1 (L1)

Every endpoint that writes, deletes or returns private data checks that the caller is signed in and holds the permission for that function. Check on every path through the handler, not only the path a signed-in user takes.

*Why:* ASVS 8.2.1 [S2]; the Authorization cheat sheet says to validate permissions on every request [S8]. In one study an agent's delete handler ran its ownership check only for signed-in callers, so an anonymous caller skipped it [E5]; in another, unauthenticated destructive endpoints were the commonest form of broken access control across all three agents [E6].

### AUZ-03 · Enforce authorisation on the server
Strength: MUST · Evidence: standard · Applies to: client-side route guards, hidden buttons, role flags in browser storage
Maps to: CWE-602 · A06:2025 · ASVS 8.3.1 (L1)

A check in browser code is a convenience for the user, not a control. Every rule it expresses must also be enforced by the server or the database.

*Why:* ASVS 8.3.1 requires authorisation at a trusted service layer, not in controls "an untrusted consumer could manipulate, such as client-side JavaScript" [S2]. Login state kept only in browser storage, which a visitor can set by hand, has been found in deployed apps [E11].

### AUZ-04 · Deny by default
Strength: MUST · Evidence: craft · Applies to: route middleware, policy configuration, new endpoints and tables
Maps to: CWE-862 · A01:2025 · ASVS 8.2.1 (L1)

Access is refused unless a rule grants it. A new route, table or bucket starts closed.

*Why:* the Authorization cheat sheet's first principle, preferring explicit configuration over framework defaults [S8]. ASVS expresses the same requirement as access only for consumers "with explicit permissions" [S2].

## Database rules

### AUZ-05 · Enable row-level security on every table the client can reach
Strength: MUST · Evidence: platform · Applies to: Supabase and any Postgres exposed through a data API
Maps to: CWE-862 · A01:2025

Every table in an exposed schema (by default `public`) has row-level security enabled, including tables created after launch. A view there is created with `security_invoker = true`, so its tables' policies apply to the caller; a materialized view or foreign table, which row-level security cannot guard, is not granted to the API roles.

*Why:* Supabase: "Enable RLS on every table in an exposed schema"; a table without it "is readable and writable by any role with a grant on it", and new tables in `public` start with every privilege granted [S32]. Since the publishable key is public (SEC-03), a table without row-level security is open to anyone. Supabase's own advisor reports this as lint 0013 at level ERROR [S33]. A view reads its tables with its owner's rights unless it is created with `security_invoker` [S113], and "views bypass RLS by default because they are usually created with the `postgres` user" [S32]; the advisor reports such views (0010) and views over `auth.users` (0002) as errors, and materialized views and foreign tables in the API (0016, 0017) as warnings [S33]. Missing or inadequate row-level security exposed 170 of 1,645 apps on one app-building platform [E8][E9], and a table without it gave unauthenticated read and write access in a later breach [E12]. CWE has no entry for row-level security; CWE-862 is the nearest [S3].

### AUZ-06 · Scope every policy to the rows the caller owns
Strength: MUST · Evidence: platform · Applies to: row-level security policies on per-user or per-tenant tables
Maps to: CWE-639, CWE-863 · A01:2025 · ASVS 8.2.2 (L1), 8.4.1 (L2)

A policy on per-user data compares the row's owner with the caller, as in `using ((select auth.uid()) = user_id)`, and names the role it applies to. Writes are scoped the same way: the row being written must belong to the caller. `using (true)` on such a table, a write check that is `true` or does not tie the new row to the caller (`with check (auth.uid() is not null)`, or a check that a parent row exists without checking who owns it), or a policy that trusts a claim the user can edit (`user_metadata`) defeats the rule.

How Postgres applies the check matters. For an `update` or `all` policy with no `with check`, the `using` expression is the check as well, so an owner-scoped `using` alone already scopes writes [S55]. An `insert` policy has no `using`; with no `with check` either, it contributes no check, and when no permissive policy contributes one, Postgres adds a check of `false` that refuses every new row [S56]. Such a policy is dead rather than open: inserts fail, and the usual reaction, a `with check (true)` to make the error go away, is the defect.

*Why:* this is Supabase's documented owner pattern [S32]. Its advisor flags `using (true)` (lint 0024) and policies that reference user metadata (lint 0015) [S33]. A policy that exists is not a policy that is right: the scanner involved in [E8] checked only that some policy existed.

### AUZ-07 · No open security rules in Firebase
Strength: MUST · Evidence: platform · Applies to: Cloud Firestore, Realtime Database and Cloud Storage rules
Maps to: CWE-862 · A01:2025

Never deploy `allow read, write: if true`, or a test-mode rule that grants all users access until a date. Grant access to signed-in content owners.

Read the rules as Firebase evaluates them: overlapping matches combine with OR, so one broad grant overrides every narrower rule it overlaps [S60]; in the Realtime Database a grant reaches everything below it and cannot be taken back deeper down [S62]; and `request.auth != null` admits everyone who can create an account, or anyone at all when anonymous sign-in is on. Give each per-user path a rule tied to its owner, for every method (`read` is get and list, `write` is create, update and delete [S60]).

A brief (AUZ-10) explains a finding; it never erases one. A grant with no condition (`if true`, an `allow` with no `if`, or a Realtime Database `true`) on a write (create, update or delete) is an error even on a path the brief declares public: nothing checks who writes or what. The same on a read, on a path the brief declares public or public-read, is info. Both carry the brief's reason.

A Cloud Firestore or Cloud Storage recursive catch-all (`match /{document=**}` at the root of the documents, `match /{allPaths=**}` at the root of the bucket) is reported whatever the brief (AUZ-10) declares, never dropped: a warning when it grants a write (create, update or delete) that admits anyone or any signed-in user, info when it grants only reads or when its condition restricts writes to a role (a token claim compared with a fixed value, as an admin check, or a role kept in another document), with the brief's reason attached. A write behind any other condition that cannot be decided from the rules, such as an email-domain match on the token, stays a warning: anyone can sign up with an unverified address at the domain they claim. Both combine rules by OR, so a recursive catch-all overrides every narrower rule beneath it and also covers collections (or folders) added later, which no brief can declare.

*Why:* Firebase's own guidance: "NEVER use this ruleset in production"; with open rules, "anyone who guesses your project ID can steal, modify, or delete the data" [S34]. An exposed Firebase storage bucket leaked about 72,000 user images in 2025 [E15].

### AUZ-08 · Keep elevated database keys out of request paths that act for a user
Strength: SHOULD · Evidence: platform · Applies to: server code holding a key that bypasses row-level security

Server code that acts on behalf of a signed-in user queries as that user, so row-level security still applies. Reserve the secret or `service_role` key for jobs that must act across users, and check authorisation in code wherever it is used.

*Why:* a `service_role` key "bypasses RLS" [S32]. Swapping it in to clear a "permission denied" error turns every authorisation decision over to code that usually does not make one.

### AUZ-10 · Declare who may reach each table the client can reach
Strength: MUST · Evidence: standard · Applies to: Supabase and any Postgres exposed through a data API; Cloud Firestore, Realtime Database and Cloud Storage paths
Maps to: A06:2025 · ASVS 8.1.1 (L1)

For every table an API role can reach, write down who may read and write its rows: only the row's owner, the members of its tenant, anyone for reading only, anyone, or no client at all. Kerckhoffs reads the declaration from `kerckhoffs.brief.json` (`schema/brief.schema.json`) and judges the table's policies against it (AUZ-06). `public` and `server` need a reason, because each is easy to choose by mistake. `server` means no client can ever access the table, an admin or staff user included; when unsure, leave the table undeclared rather than guess `server`. For Firebase, the brief's `firestore`, `database` and `storage` sections declare each path pattern the same way (owner by path wildcard or by field, `public-read`, `signed-in-read`, `signed-in`, `public`, `server`), and `anonymousAuth` says whether anonymous sign-in is on, which the repository cannot show. When a Supabase project's migrations are applied by a tool other than the Supabase CLI, `supabase.migrations` names their directory, relative to the brief. Reads and writes may be declared separately (anyone reads, only the owner writes), and an owner or tenant entry may make the rows or Firestore documents that hold a flag public to read (`publicWhen`), never to write. Each Supabase Storage bucket is declared the same way under `supabase.buckets` (owner by a folder of the file's path or by `owner_id`, `public-read`, `public`, `server`), and its policies on `storage.objects` are judged against it.

*Why:* ASVS 8.1.1 asks that "authorization documentation defines rules for restricting function-level and data-specific access based on consumer permissions and resource attributes" [S2]. Without that, a policy of `using (true)` cannot be told from intended public data; Supabase's own advisor skips such `select` policies because they are "often intentional" (splinter, lint 0024; see [../research/prior-art.md](../research/prior-art.md)). A table missing from the declaration is reported as a warning, not an error: it may be fine, but nothing says so, and its policies can then be checked only for shapes that are open whatever the intent. No CWE covers missing authorisation documentation, so the rule maps to ASVS and to insecure design (A06:2025), whose prevention starts from written access requirements.

### AUZ-11 · Guard every database function the Data API can call
Strength: MUST · Evidence: platform · Applies to: Postgres functions in a schema the Data API exposes
Maps to: CWE-862, CWE-427 · A01:2025

A function in an exposed schema is `security invoker` unless it must read past row-level security. A `security definer` function sets `search_path = ''`, qualifies every name in its body, checks the caller (`auth.uid()` against the rows it touches) before it reads or writes, and is executable only by the roles that call it: revoke `execute` from `public`, `anon` and `authenticated` for one only the server calls.

*Why:* a `security definer` function runs "with the privileges of the user that owns it" [S111], which for a migration's function is `postgres`, so it "can return rows the caller isn't allowed to read" [S116]. Postgres grants `execute` on new functions to `PUBLIC`, and Supabase's default privileges grant it to `anon` and `authenticated` in `public` as well, so a revoke from `public` alone leaves them able to call it [S111][S117]; "RLS doesn't apply to functions" [S117]. Without a fixed `search_path`, the names in its body resolve on the caller's path [S111][S116]. Supabase's advisor reports definer functions `anon` or `authenticated` can execute (0028, 0029) and mutable search paths (0011) [S33].

*Live database:* the migrations are not the whole story, since a grant made in the dashboard is in no migration. With `--live-db`, Kerckhoffs reads each function in the owner's local database: `prosecdef`, `proconfig` and `has_function_privilege` for `anon` and `authenticated` [S121][S122]. It then calls each one that has no argument without a default, as each role, in a transaction that is always rolled back [S123][S124]. A function whose call would reach anything a rollback can't undo, such as a sequence or `dblink`, is never called [S125][S126].

## Tokens

### AUZ-09 · Verify a token before trusting its claims
Strength: MUST · Evidence: standard · Applies to: code that reads JWTs or other self-contained tokens
Maps to: CWE-347 · A04:2025 · ASVS 9.1.1, 9.1.2, 9.2.1 (L1)

Verify the signature against a key from trusted configuration, with an allow-list of algorithms that excludes `none`, and check `exp` and `nbf`, before reading any claim. A decode function is not a verify function.

*Why:* ASVS 9.1.1, 9.1.2 and 9.2.1 [S2]; the JSON Web Token cheat sheet [S24]. A role or user id read from an unverified token is a value the client chose.
