# Erlang

Load verification for Node.js services.

Part of [Trimates](https://atishaypahadiya.github.io/Trimates/#erlang), three verifiers for your web app.

Erlang checks the services coding agents write. It reads your service and finds the code that breaks under load: timeouts, queries, limits and pools, checked line by line.

```sh
node bin/erlang.js ./my-service
```

**Read.** Find the weak points early, before any traffic arrives.

**Pinpoint.** Go straight to the line. Each finding names the file, the line and the reason.

**Fix.** Every finding comes with a suggested fix and the reason behind it.

## Get started

You need Node.js <!--n:node-->22<!--/n--> or later.

```sh
git clone https://github.com/atishaypahadiya/Erlang.git
cd Erlang
npm install --omit=dev
node bin/erlang.js fixtures/L07-no-timeout/planted
```

The last command prints your first findings. Then point it at your own service.

## One real result

<!-- run: cwd=. expect=1 stdout="complete: 9 failing \(7 error, 2 warning\), 1 info" -->
```text
$ node bin/erlang.js fixtures/L07-no-timeout/planted
warning no-timeout  src/avatars.js:5  http.request in avatar sets a timeout, but the timeout option only emits a 'timeout' event: nothing destroys the request when it fires, so the request still waits forever.
error   no-timeout  src/db.js:3  The pg Pool pool sets no statement_timeout or query_timeout, so a slow query can run forever, and no connectionTimeoutMillis, so waiting for a free connection can last forever; pg's default for each is no timeout.
error   no-timeout  src/geo.js:5  https.get in lookup has no deadline: no signal, no timeout, and no setTimeout on the request.
error   no-timeout  src/inventory.js:6  stockLevel calls fetchJson with no signal, so the fetch in it (src/http.js:3) has no deadline.
error   no-timeout  src/payments.js:5  fetch in charge has no deadline: no signal is passed, and Node's fetch never times out a whole request by itself. The same is so at 1 more place: src/quotes.js:5.
error   no-timeout  src/rates.js:7  got in rate has no timeout; got sets none by default.
info    no-timeout  src/search.js:6  Whether this fetch call in search has a deadline is unknown: its options or signal come from code Erlang cannot read.
error   no-timeout  src/shipping.js:6  axios.get in track has no timeout; axios's default is 0, which never times out.
warning no-timeout  src/thumbnails.js:6  https.get in thumbnail sets a timeout, but the timeout option only emits a 'timeout' event, and its handler (src/thumbnails.js:7) does not destroy or abort the request, so the request still waits forever.
error   no-timeout  src/clients.ts:3  The axios instance billing has no timeout (axios's default is 0, none), and the call on it sets none: src/invoices.ts:4.
Not judged: 4 places no request was seen to run: a job, a script, or a handler Erlang did not find (name it under handlers in erlang.config.json): src/invoices.ts:9, src/quotes.js:10, src/rates.js:4 and 1 more.
complete: 9 failing (7 error, 2 warning), 1 info. Report: dist/reports/planted/report.json
```

The output of `node bin/erlang.js fixtures/L07-no-timeout/planted`, run from a checkout of this repository on 31 December 2026. The command exited with code 1. The subject is the planted twin of Erlang's own fixture for missing timeouts.

## Part of a set

Three verifiers for your web app. [Itten](https://github.com/atishaypahadiya/Itten) verifies the design. [Kerckhoffs](https://github.com/atishaypahadiya/Kerckhoffs) verifies the security. Erlang verifies the load. Run one, or run all three. They share a report format and run as one CI step.

## Docs

- [Usage](docs/usage.md): commands, exit codes and the report format.
- [Checks](docs/checks.md): what each check reads and the rule behind it.
- [Reference](docs/reference/README.md): commands, thresholds, exit codes and output, generated from the source.
- [How it works](docs/explanation.md): why Erlang is built this way, and [one recorded run](docs/explanation.md#one-run-on-an-outside-project) on an outside project.
- [Harnesses](docs/harnesses.md): the trace and load runs that confirm the checks.
- [Timing rules](docs/timing-rules.md): how timed verdicts stay stable across machines.
- [Release gate](docs/release-gate.md): what a commit passes before a tag.
- [Numbers](docs/numbers.md): fixture counts and coverage, each checked in CI.
- [Known limits](docs/known-limits.md): the scope of each claim.
- [Layout](docs/layout.md): where everything lives in the repository.
- [Contract](docs/CONTRACT.md), [changelog](CHANGELOG.md) and [release v0.4.0](https://github.com/atishaypahadiya/Erlang/releases/tag/v0.4.0).

## Licence

The code is under the MIT License, in [LICENSE](LICENSE). The documents are under CC BY 4.0, in [docs/LICENSE](docs/LICENSE), [reference/LICENSE](reference/LICENSE) and [research/LICENSE](research/LICENSE).
