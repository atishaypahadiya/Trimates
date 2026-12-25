# How Kerckhoffs judges

This page explains the choices behind what Kerckhoffs 0.5.0 does and does not do. The exact rules are in [the contract](../CONTRACT.md) and [the reference](../reference/README.md), and each section below names the file that holds its rule.

## It reads and never runs

Kerckhoffs reads the files in a directory as text. It never executes, imports or builds them, follows no symlink below the directory, and without `--live` or `--live-db` it opens no sockets, makes no DNS lookups and starts no processes ([Network](../CONTRACT.md#network)). Even what Git tracks is read from `.git/index` and the `.gitignore` files as files, without running Git.

The reason is that the directory is code the scan has not yet judged. Running a build or a test to learn more would hand that code the machine, the last thing a security check should do. The cost is that nothing is known at run time: there is no type information, a value is followed only as far as the file's text shows it, and a route registered in a loop or from a table is not seen.

## Silence has to be earned

A report is `complete` only when every check read everything in scope. When something could not be read, such as a migration with a statement the SQL reader cannot follow or an advisory file that is missing, the report is `partial` and its `reason` names each file and why ([Output](../CONTRACT.md#output)). A partial run with no errors or warnings exits 3, not 0, so that a gate in continuous integration does not read an unread file as a clean one.

A Hono or Fastify app can be read to the end and still hold a loop or a value too large to follow. The report is then `complete`, and its last line says how many places were read in part.

The same idea gives the info findings for frameworks and languages whose routes are not read. Each says that nothing was judged there, so that the absence of a finding is never taken as a statement that a route is safe.

## Intent comes from the owner

A row-level security policy or a Firebase rule can only be judged right or wrong against who is meant to reach the data. `request.auth != null` is correct for a collection every signed-in user may read and a breach for per-user data. Kerckhoffs does not guess which: the owner writes it once in `kerckhoffs.brief.json`, and each policy is then compared with that ([Inputs](../CONTRACT.md#inputs), [the configuration reference](../reference/configuration.md)).

Without a brief, only what is open whatever the intent is reported, such as a table with row-level security off, and each table or path a client can reach gets a `brief-missing` warning that asks for it to be declared. A condition the reader cannot evaluate, such as a call to a function it does not know, is reported as info with its reason instead of being guessed at.

## Findings that matter together are reported together

A public key in a client bundle is expected. Row-level security off on one table is a defect. Both together mean anyone can read that table with no credentials at all, and `public-key-open-table` reports that combination once per table as its own finding (`checks/public-key-open-table.js`).

## A report never holds a secret

A finding describes a key by its issuer, kind, prefix and length, never by its value. This is enforced when each finding is built: a finding that holds any value a check read, of eight characters or more, is refused (`core/finding.js`). A report can then be stored, attached to a pull request or shared without becoming a copy of the secrets it found.

## Fingerprints survive edits

Each finding's `fingerprint` is built only from what the code declares, such as file paths, routes, table names and variable names, and never from a line number or a value measured at run time ([Output](../CONTRACT.md#output)). Moving code within a file does not change it, so a list of findings someone has already accepted still matches after an edit. Kerckhoffs 0.5.0 has no built-in baseline file: keeping such a list is up to the tool that reads the reports.

## The same input gives the same report

Files are walked in sorted order and the checks run in a fixed order, so the same files and the same start time give the same report. The start time matters only for Firebase test-mode rules that open until a date, which are judged against it ([Determinism](../CONTRACT.md#determinism)).

## It suggests fixes and never applies them

Every finding except `brief-missing` carries a suggested fix. An `auto` fix is a set of complete edits to the source of truth, never to build output, and `scripts/fix-test.js` applies each one to a fresh copy of the planted fixtures and checks that the finding is gone and nothing new appears. A `guided` fix lists the places a person must change, for fixes that need judgement, such as rotating a key that has shipped ([Suggested fixes](../CONTRACT.md#suggested-fixes)). Kerckhoffs writes only its report and nothing into the scanned directory.

## One format across the set

| Name | Role | State |
|---|---|---|
| Kerckhoffs | Security: checks the owner's own code and deployments, never third-party sites. | 0.5.0 |
| [Itten](https://github.com/atishaypahadiya/Itten) | Design detail: checks the rendered page up close against a system measured from the owner's inspiration. | 0.5.0 |
| [Erlang](https://github.com/atishaypahadiya/Erlang) | Load and resilience: tests the owner's own services, never third-party or production systems without the owner's say-so. | 0.1.0 |

Each one stands alone, and all of them write the same formats: findings in `finding/1` inside reports in `report/1`, as Itten defines them. Kerckhoffs 0.5.0 pins the schemas of Itten 0.3.5. Where two of them conflict, security floors come first, then accessibility floors, then craft.
