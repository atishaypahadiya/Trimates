# Hosted platforms

What changes when the database and the functions run on someone else's platform: a hosted PostgreSQL with row-level security in front of every query, and request handlers that run as functions, one instance for each concurrent request. The evidence is the platforms' own documentation, so every rule here is `practice`. The limits these rules protect are the ones CAP-08 and OVL-11 size for a fixed set of processes.

## Row-level security

### HST-01 · A policy calls its functions once per statement, not once per row
Strength: MUST · Evidence: practice · Check: static, trace

A row-level policy that calls a function whose result is the same for every row of a statement, such as `auth.uid()` or `auth.jwt()`, wraps the call in a scalar subquery: `(select auth.uid()) = user_id`. Written bare, the call runs for each row the query reads.

*Why:* PostgreSQL adds a policy's expression to every query on its table. Supabase's guide: "Wrapping the function causes an `initPlan` to be run by the Postgres optimizer", "rather than calling the function on each row." Its sample results give 179 ms for `auth.uid() = user_id` against 9 ms for the wrapped form on a table of 100,000 rows [S43]. The wrapping is right only when "the results of the query or function do not change based on the row data" [S43].

Sources: [S42][S43]

### HST-02 · Index the columns a policy filters on
Strength: SHOULD · Evidence: practice · Check: static, trace

A column that a policy compares, such as `user_id` or `team_id`, has an index, unless it is already a primary key or unique. This is DAT-03 for the one filter that every query on the table carries.

*Why:* "Add an index on every column your policies filter on"; without one, "an unindexed filter column turns a read into a sequential scan" [S42]. The performance guide reports "Improvement seen over 100x on large tables" [S43].

Sources: [S42][S43]

### HST-03 · A policy compares the row with a set computed once
Strength: SHOULD · Evidence: practice · Check: static, trace

A policy that reads another table does it as a set the planner computes once for the statement, `team_id in (select team_id from team_user where user_id = (select auth.uid()))`, not as a subquery that names the row's own columns, which runs again for each row.

*Why:* "Always optimize join queries to compare row columns to fixed join data." The guide's sample results give 9,000 ms for the form that joins on the row's column against 20 ms for the rewritten form [S43].

Sources: [S43]

## Functions and connections

### HST-04 · A function instance connects through a transaction pooler
Strength: MUST · Evidence: practice · Check: static

Code that runs one instance for each concurrent request reaches PostgreSQL through a pooler in transaction mode, not over a direct connection and not through a pooler in session mode. The direct connection is for long-lived servers and for migrations.

*Why:* a direct connection is one of the database's own, and the database accepts a fixed number (OVL-11). Supabase's guide gives the direct connection to "persistent backends, such as virtual machines (VMs) and long-running containers", and the transaction pooler to "serverless and edge functions, which open many short-lived connections" [S44]. On Supabase, port 5432 is the direct connection or the pooler in session mode, and port 6543 is the pooler in transaction mode [S44].

Sources: [S44]

### HST-05 · One or two connections in a function instance
Strength: MUST · Evidence: practice · Check: static

A pool made in a function instance holds one or two connections. An instance serves one request at a time, and the platform multiplies whatever the pool holds by the instances it runs.

*Why:* "In a serverless environment, each function creates its own instance of `PrismaClient`, and each client instance has its own connection pool" [S45]. Supabase's steps for a serverless client say "Set the pool to 1 connection" [S44], and its Prisma guide says "In serverless setups, begin with `connection_limit=1`" [S47]. This is CAP-08 with a number of processes that has no ceiling.

Sources: [S44][S45][S47]

### HST-06 · No prepared statements through a transaction pooler that does not support them
Strength: MUST · Evidence: practice · Check: static

A client that sends prepared statements turns them off when it connects through a pooler in transaction mode that does not support them. For Prisma's own engine that is `pgbouncer=true` in the connection URL.

*Why:* in transaction mode a connection goes back to the pool after each transaction, so a statement prepared on one connection is not there on the next. "Prepared statements aren't supported by the shared pooler, so turn them off" [S44]. For Prisma: "Add `pgbouncer=true` to the connection string. This turns off prepared statements in Prisma" [S47]. PgBouncer from 1.21.0 can track prepared statements itself, and Prisma advises against the flag there [S46], so the rule names the poolers that do not.

Sources: [S44][S46][S47]
