# Who it's for, and its limits

## Today

- You build a small web app on Supabase or Firebase, in JavaScript or TypeScript, with Express, the Next.js App Router, Hono or Fastify, and you want to know before you ship whether a table, a rule, a route or a key is open to anyone.
- You want a gate in continuous integration that fails on a security error or warning, exits 3 when it could not read everything, and never sends your code anywhere: a scan without `--live` or `--live-db` opens no sockets.
- You want to test your own app on your own machine: `--live` sends non-destructive requests to an app on `127.0.0.1`, `::1` or `localhost`, and refuses any other host before a request is sent.

## Next

These are not in version 0.9.0, and nothing here promises when they ship.

- Version 0.9.0 reads a UTF-16 file, such as generated database types, as UTF-16, and other text that is not UTF-8 as UTF-8 with U+FFFD for the bytes that are not. Reading other encodings as themselves is not built.
- Routes in other frameworks, and server code in Python, Go, Ruby and PHP, get an info finding saying they were not read. Reading them is not built.
- `dependency-advisory` reports every advisory a pinned version falls in, whether or not the code uses the vulnerable part. Judging that is not built.

## Known limits

- Routes are read for Express, the Next.js App Router, Hono and Fastify only.
- In an Express or Next.js app, routes registered in a loop, routers mounted from another file, handlers passed through a wrapper and checks done in a helper are not followed.
- A Hono or Fastify app is followed across its files, up to a limit of steps for each route and each project. A route past it, or one that depends on something known only at run time, is reported as not judged, with the reason.
- In a file that is neither UTF-8 nor UTF-16, 0.9.0 reads the ASCII, with its lines and columns right; every other byte becomes U+FFFD, so non-ASCII text in it is not checked. A file is taken as UTF-16 when nine byte pairs in ten fit, so up to a tenth of one can be bytes in another encoding, read as the wrong characters.
- Git history is read up to 20,000 commits, 1 GB of lockfile versions and 256 MB of every other file's, and a file version over 64 MB is not read; past any of these, the run is partial and names what was left out. History is read newest first, so past a budget it is the oldest versions that go unread. A shallow clone's history ends where the clone does, and the last lines of the run say so, with how to fetch the rest; a partial clone's unfetched objects make the run partial, with how to fetch them. `history.since` in the config file starts history where the owner chooses.
- A Dockerfile's build context is the one a compose file names, or else its own directory; a build command that names another context is not read.
- Compose files are read as a subset of YAML. A tag other than Compose's own `!reset` and `!override`, a directive, a complex key or a second document makes that file partial, naming its line.
- Nothing is run and there is no type information, so a value is followed only as far as the file's own text shows it.
- Without a brief, only what is open whatever the intent is judged. A brief that declares the wrong access produces wrong findings.
- Migrations are read by Kerckhoffs's own SQL reader, not by Postgres. A statement it cannot follow makes the run partial instead of being guessed at.
- No advisory database is ever fetched. `dependency-advisory` knows only the critical and high advisories in the table that ships with Kerckhoffs, as of the date it was compiled, and `known-vuln-dependency` only what an `npm audit` or `osv-scanner` file you supply says. Neither judges whether your code reaches the vulnerable part.
- Live mode tests one app on loopback. Its rate-limit measurement is reported as info, not as a failure, when the machine is too busy to time it, as [the live-mode explanation](live-mode.md) describes.
- The only output is the JSON report and the lines on standard output. There is no SARIF or other format, and no built-in baseline of accepted findings.

### Whose row a route changes

`route-callers` says a route holds a row to its caller where it can read how. It can still take one of these for a hold:

- A server action inside a wrapper of the project's own, where the client sends a field called `user` or `userId`.
- `req.userId`, where a middleware mounted in another file copies it from a plain header.
- A user from Supabase's `getSession()`, which believes the cookie, in a query with the service key.
- SQL that joins the caller's own row without linking it to the one asked for.
- In Drizzle, two calls of `.where()` on one query, of which only the last counts.
- Two ids read out of one copy of the request body, of which only one was checked.
- Text read from somebody else's row and written into the caller's.

A column that may be empty and holds something other than a team, such as a branch, is not seen as one that may be missing.
