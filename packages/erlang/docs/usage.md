# Usage

Erlang checks the services coding agents write.

You give it the directory of a Node.js web service, and it gives back a report of the load and resilience defects it can read in the source, each with the rule it breaks and a suggested fix.

## Run it

The static checks need Node.js <!--n:node-->22<!--/n--> or later and one `npm install --omit=dev`, which fetches TypeScript <!--n:typescript-->6.0.3<!--/n-->. The trace harness also needs Docker. The load harness needs Docker and k6, which you install yourself; CI uses k6 <!--n:k6-->v2.3.0<!--/n-->.

```text
npm install --omit=dev
node bin/erlang.js <dir> [--out <file>]
npm install && npm test
npm run trace
npm run load -- <form>
```

- `node bin/erlang.js <dir>` checks a project. This is the only command that is for code other than Erlang's own.
- `npm test` runs every test of Erlang itself.
- `npm run trace` runs the trace harness on the fixtures.
- `npm run load -- <form>` runs the load harness on one fixture form.

After cloning, run `scripts/setup.sh` once to enable the commit hooks.

## Exit codes and output format

| Code | Meaning |
| --- | --- |
| 0 | The run is complete and has no failing findings. |
| 1 | There are failing findings. |
| 2 | The run was refused: the directory or its config cannot be read. |
| 3 | The run is partial and has no failing findings. |
| 64 | The command was given wrongly: a flag, or a file it names, such as an `--out` path that can't be written. Nothing is written. |
| 70 | Erlang failed outside its checks, and stderr says what failed. |
| 75 | Harnesses only: Itten's timing lock stayed active, so nothing was judged. `erlang <dir>` never returns it. |

Errors and warnings fail a run. Info never does.

- **Standard output** has one line per finding, with its severity, check, file and line, and message, a line for what was not judged where there is any, and a last line with the status, the counts and the report's path. It is for people.
- **The report** is the interface. It is one JSON file in report/1, written to `<file>` when `--out` is given and otherwise to `dist/reports/<dir name>/report.json` inside the Erlang directory. A refused or partial report is still written.
- **Each finding** is finding/1, with its check, severity, fingerprint, message, rules and locations, and a suggested fix in `erlang.fix`.
- **The schemas** are in `core/schema/` for report/1 and finding/1, and in `schema/` for the config and Erlang's own finding fields.

## Who it's for

**Someone who maintains a Node.js service** written with Express, Fastify, Hono, `node:http` or Next.js, on PostgreSQL through `pg`, Prisma, supabase-js or Drizzle, or on Cloudflare D1 or SQLite.

- Today: `erlang <dir>` reads the source and reports what its static checks find, with a suggested fix for every finding and an exit code a pipeline can act on. It runs nothing and sends no request. The verdicts on your code are static only, and their accuracy outside Erlang's own fixtures has not been measured.

**Someone who wires a checker into a pipeline or another tool.**

- Today: the report is report/1 with finding/1 findings, the formats Itten and Kerckhoffs also write, with fingerprints that hold from one run to the next and the same exit codes as those two. What a caller can rely on is written down in [CONTRACT.md](CONTRACT.md).
- Next: the shared JSON Schema validator will support `const` and `if`/`then`, in the shared core first and then in the pinned copy here. This is not built.

**Someone who works on Erlang, or who wants to see what its claims rest on.**

- Today: the fixtures plant every defect in one twin and fix it in the other, and two harnesses confirm the static checks on those twins, one by counting what each request does and one under load. A release gate decides whether a commit can be tagged.
- Next: a script that derives the coverage table in [numbers](numbers.md) from fingerprints and fails on a planted defect that a mode neither finds nor explains; and a correction to one fixture note. Neither is built.

## In CI

Add Erlang to a workflow as one step after checkout. The step exits with Erlang's exit code, so failing findings fail the job, and it uploads the report as an artifact.

```yaml
steps:
  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
  - uses: atishaypahadiya/Erlang@02857af4c5e90742da4fb6b6e44d4a0fbc788762 # v0.4.0
    with:
      path: ./my-service
```

`path` is the service directory. `node-version` sets the Node.js version, 22 by default, and `name` names the artifact.
