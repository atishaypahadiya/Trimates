# Trusting the client

Every value in a request was chosen by whoever sent it. These rules cover values the server accepts as true when it should check or derive them: prices, quantities, roles, owners and states.

### INP-01 · Validate every input on the server against what is allowed
Strength: MUST · Evidence: standard · Applies to: every handler, server action, RPC function and database write
Maps to: CWE-20, CWE-1284 · A05:2025 · ASVS 2.2.1, 2.2.2 (L1)

Validate type, range and format on the server against an allow-list or schema, whether or not the client validates too. Quantities and amounts have a lower and an upper bound; a negative quantity or price is rejected.

*Why:* ASVS requires positive validation of business input at a trusted service layer, and says client-side validation "must not be relied upon as a security control" [S2]. The Input Validation cheat sheet prefers allow-lists to deny-lists [S20]. In one study, four of five coding agents accepted negative order quantities and three accepted negative prices [E5].

### INP-02 · Bind only the fields an action allows
Strength: MUST · Evidence: standard · Applies to: create and update handlers, ORM calls, direct database inserts from the client
Maps to: CWE-915 · A08:2025 · ASVS 15.3.3 (L2)

Never spread a request body into a create or update (`{ ...req.body }`, `Model.create(req.body)`, a client-side `insert` of a whole form). List the fields the action may set, and set the rest on the server.

*Why:* ASVS 15.3.3 [S2]. The Mass Assignment cheat sheet calls for explicit allow-lists of bindable fields and says a block-list alone is not enough [S19]. A Level 2 requirement held at MUST here: an unauthenticated insert that set `"payment_status": "paid"` bypassed payment in a disclosed case [E8].

### INP-03 · Derive prices, roles, owners and states on the server
Strength: MUST · Evidence: standard · Applies to: payments, scores, balances, roles, ownership and workflow states
Maps to: CWE-602, CWE-639 · A06:2025, A01:2025 · ASVS 2.2.2, 8.3.1 (L1)

The server looks up the price from the product, the owner from the session, the role from its own records, and the payment state from the payment provider. A value the client sends for any of these is ignored or rejected. Where the client writes to the database directly, as through Supabase's Data API, the columns that grant power (a role, a plan, credits) are left out of what the API roles may write: grant `update` and `insert` by column, or pin the column in the policy's `with check`.

*Why:* ASVS 2.2.2 and 8.3.1 [S2]. In one study, scores, balances and unlock states were accepted from the client without server-side checks in agent-built apps [E6]; in a disclosed case, a client-set payment state bypassed payment [E8]. An owner policy decides which rows a user may change, not which columns: by default "the `authenticated` role can update all the columns in the table" [S118], a column privilege is apart from the table's [S114], and a before trigger can reset a value but is code to check [S115].

*Live database:* with `--live-db`, Kerckhoffs reads `has_column_privilege` and `pg_policies` for each protected column in the owner's local database [S121][S122], then updates and inserts it as a fresh signed-in user, in a transaction that is always rolled back [S123][S124]. A write that would draw a sequence or reach anything else a rollback can't undo is never run [S125][S126].

### INP-04 · Enforce the order of a multi-step flow
Strength: MUST · Evidence: standard · Applies to: checkout, sign-up, verification and approval flows
Maps to: CWE-841 · A06:2025 · ASVS 2.3.1 (L1)

A step that depends on an earlier one checks, on the server, that the earlier step completed for this user. Marking an order paid requires a confirmed payment, not a request to the "success" endpoint.

*Why:* ASVS 2.3.1 requires business flows to be processed in the expected order without skipping steps [S2].
