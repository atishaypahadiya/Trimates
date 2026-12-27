# Checks

```mermaid
flowchart LR
  project[A Node.js project] --> static[Static checks]
  twins[Erlang's own fixture twins] --> static
  twins --> trace[Trace harness]
  twins --> load[Load harness]
  static --> report[A report of findings with suggested fixes]
  trace --> treports[Trace reports]
  load --> lreports[Load reports]
  treports --> gate[Release gate]
```

Only the static checks run on a project Erlang has never seen. The trace and load harnesses run only on Erlang's own twins, so they support no claim about outside code.

## Static checks

There are <!--n:checks-->19<!--/n--> checks. Each reads source and configuration only, and each finding comes with a suggested fix, either complete edits or the places to change with a note. Erlang never applies a fix.

Each name below links to that check's section of the [generated reference](reference/checks.md), which lists its rule ids, thresholds and recognised forms as the source states them.

- **[`no-timeout`](reference/checks.md#no-timeout)**: outbound calls that nothing bounds in time, through fetch, axios, got, `node:http`, `node:https` and `pg`, and mail through nodemailer or Resend that a request waits for.
- **[`n-plus-one`](reference/checks.md#n-plus-one-and-per-row-writes) and [`per-row-writes`](reference/checks.md#n-plus-one-and-per-row-writes)**: a query or a write sent once per item of a list, in code a request handler reaches, through `pg`, Prisma, supabase-js, Drizzle or D1.
- **[`unbounded-query`](reference/checks.md#unbounded-query)**: a list read with no limit, or with a page size the client chooses and nothing caps, through `pg`, Prisma, supabase-js, Drizzle, D1 or SQLite.
- **[`missing-index`](reference/checks.md#missing-index)**: columns that queries filter, join or sort on, and foreign keys, with no index in the SQL migrations or `schema.prisma`. supabase-js filters are read against the SQL migrations.
- **[`oversized-payload`](reference/checks.md#oversized-payload)**: `SELECT *`, or a supabase-js `select('*')`, in a statement that can return many rows, an app that sends responses uncompressed, and page code that calls its own service once per item.
- **[`retry-policy`](reference/checks.md#retry-policy-and-retry-budget) and [`retry-budget`](reference/checks.md#retry-policy-and-retry-budget)**: retries with no cap, no backoff or no jitter, retries of replies that cannot succeed, retries stacked at several layers, and retries that nothing limits across requests.
- **[`pool-sizing`](reference/checks.md#pool-sizing)**: pools that, across every process the Compose, Kubernetes or PM2 files start, can open more connections than the database accepts, and a pool made per request. Where each concurrent request can run in its own function instance, it reports a pool of more than two connections, a pool that connects straight to the database, and Prisma 6 through Supabase's transaction pooler with no `pgbouncer=true`.
- **[`pool-exhaustion`](reference/checks.md#pool-exhaustion)**: a connection not released on every path, or held while the code waits on another service.
- **[`blocking-work`](reference/checks.md#blocking-work)**: synchronous calls that hold up the request thread, such as `crypto.pbkdf2Sync`, `*Sync` functions of `node:fs` and `node:zlib`, and bcryptjs from the cost the reference lists. It also reports a regular expression whose matching time grows faster than its input, matched against request input.
- **[`memory-growth`](reference/checks.md#memory-growth)**: a module-level collection that requests add to and nothing removes from.
- **[`no-cache`](reference/checks.md#no-cache)**: a read repeated with the same arguments, and, as info, a whole-table aggregate behind a GET with nothing in front of it.
- **[`cold-start`](reference/checks.md#cold-start)**: a value every request depends on, built by the first request that needs it instead of at startup.
- **[`no-load-shedding`](reference/checks.md#no-load-shedding)**: a server with nothing that caps the requests in flight.
- **[`deadline-order`](reference/checks.md#deadline-order)**: a call that is given longer to answer than the request that makes it, alone or over its retries, so the request is cut off first.
- **[`dynamic-page`](reference/checks.md#dynamic-page)**: a Next.js page rendered again for every visitor when nothing on it depends on the visitor.
- **[`client-load`](reference/checks.md#client-load)**: requests the React frontend sends that nobody asked for, from an effect that runs on every render, polling in hidden tabs, refetch defaults on a costly endpoint, or a reconnect with no jitter.
- **[`rls-cost`](reference/checks.md#rls-cost)**: a row-level security policy that calls `auth.uid()` once per row, filters on a column with no index, or runs a subquery once per row.

The rules are in `reference/`, which holds <!--n:rules-->84<!--/n--> rules in <!--n:rule-files-->10<!--/n--> files with their sources. The checks cover the ones their reference sections name.

- **Limits of the stack.** Erlang reads Node.js only. Database access is read through `pg`, Prisma, supabase-js, Drizzle, D1 and SQLite. Row-level policies are read from SQL files. Frontend code is read for React only. Request handlers are found in Express, Fastify, Hono, `node:http`, Next.js, Cloudflare Workers, Bun and Deno code only.
- **Configuration.** An `erlang.config.json` at the root of `<dir>` can exclude paths, name entry points Erlang cannot find, name tables that stay small, give the database's `max_connections`, and name a warm-up route.
