---
name: kerckhoffs
description: Checks the owner's own code, and optionally their app running on this machine, for security defects - secrets exposed in the repository, in built bundles or behind public prefixes; Supabase row-level security and Firebase rules against who should reach each table; routes that skip authentication or ownership; injection, cross-site scripting, CSRF and SSRF; security headers, Content Security Policy and cookie flags; rate limits; and known-vulnerable dependencies - and writes a report with a suggested fix for each finding. Use when adding or changing sign-in, sessions, database access rules, API routes, environment variables or dependencies; after each such change; and before a pull request or a release.
compatibility: Node 22 or later. Nothing to install. Live mode needs the owner's app running on 127.0.0.1, ::1 or localhost.
metadata:
  version: "0.9.0"
---

# Kerckhoffs

Kerckhoffs checks the owner's own code and deployments, never third-party sites. It reads the project as files: no
code in it is run, imported or built, and without `--live` or `--live-db` it opens no sockets and makes no DNS lookups.

This folder holds everything Kerckhoffs needs: the command (`bin/`), the checks (`checks/`, `lib/`, `core/`), the
schemas (`schema/`, `core/schema/`), the Public Suffix List it reads offline (`vendor/publicsuffix/`), the advisory table it reads offline
(`data/advisories.json`), the rules
findings cite (`reference/`) and the contract (`docs/CONTRACT.md`). It has no dependencies, so there is no setup.
It runs the version it was installed at (`metadata.version` above). An update is a new install, and the user
chooses when.

## Run

```sh
node <this folder>/bin/kerckhoffs.js <project dir> --out kerckhoffs-report/report.json
```

Always pass `--out`: without it the report goes inside this folder. Two optional files in the project shape a scan:

- `kerckhoffs.config.json`: paths to leave out (`{ "exclude": ["fixtures/", "dist/"] }`), and advisory files the
  project's own tooling wrote (`"advisories": ["audit.json"]`, from `npm audit --json` or `osv-scanner --format
  json`). Kerckhoffs never fetches advisories.
- `kerckhoffs.brief.json`: who may reach each Supabase table and bucket and each Firebase path (`public`, `signed-in`,
  `owner`, `tenant`, `server` and others). Without it, only what is open whatever the intent is
  judged, and each table or path a client can reach gets a `brief-missing` warning. The brief states the owner's
  intent: ask the user for each entry, and leave one out rather than guess. `server` means no client at all, not
  even an admin. The schema is `schema/brief.schema.json`, and `docs/CONTRACT.md` (Inputs) explains each field.

## Live mode

`--live http://127.0.0.1:<port>` also sends requests to the owner's app running on this machine. **Ask the user
before using it**, and say what it sends: up to 105 wrong sign-in attempts to each sign-in route, one at a time
(at most 565 requests in all), writes to records that do not exist, records created as test account `a` from the brief's examples, a
cross-site write with `a`'s session, and requests that point the app at a listener Kerckhoffs runs on 127.0.0.1. It
never changes a record it did not create.

- Only loopback: any other host is refused (exit 2) before a request is sent. Never point it at a deployment, a
  staging server or anything the user does not run on this machine.
- The probes that act as a signed-in user need the brief's `live` section and two test accounts, whose credentials
  the user puts in environment variables starting with `KERCKHOFFS_LIVE_`. Never write credentials into a file.
- Scan the directory of the one project the app serves; with several projects the route probes are not sent.

## Reading the report

`report.json` is a `report/1`, and each finding is a `finding/1`.

- Read `status` first. `complete` means every check read everything in scope. `partial` means something could not
  be read, and `reason` names each file and why; a partial report is not a clean one. `refused` means nothing was
  judged.
- The exit code says the same in one number: 0 complete with nothing failing, 1 a failing finding (an error or a
  warning; info never fails), 2 refused, 3 partial with nothing failing, 64 a command line it could not read, 70
  an internal failure (standard error says what failed; do not rely on any report it left).
- Each finding has a `check`, a `severity`, a `message` that names what was read and where, and `rules`: ids
  defined in `reference/` (such as `AUZ-07`). `error` and `warning` fail a run; `info` never does.
- An info finding "<check> does not read routes in <framework>" means nothing was judged there, not that it is safe. Say so
  to the user when it appears. "Timing unreliable" on a sign-in route means the same: run live mode again before
  judging it, and "Not tested" means the probe's request budget did not reach that sign-in route.
- A finding never holds a secret's value. Do not go and read the value either: the location is enough to fix it.

## Fixing

Kerckhoffs never applies a fix. Each finding carries one under `kerckhoffs.fix`:

- `auto`: edits to the source of truth (source, config, migrations), never to build output. Each is a replacement
  (`file`, `line`, `column`, `length`, `replace`; lines and columns are 1-based, columns count UTF-16 code units), a
  new file (`create`, `content`) or a removal (`remove`), with paths relative to the scanned directory. Make the
  edits as written. `rebuild: true` means the finding was read in build output and clears after the next build.
- `guided`: a `note` and every location to change, for fixes that need judgement. A secret that has shipped must be
  rotated as well as removed: that is the user's to do, so tell them.

A change is done only when the project has been scanned again and the finding is gone, with nothing new.

## Rules

- Only the owner's own code, and their own app on this machine.
- A finding that needs a choice (who may read a table, whether a route is meant to be public) goes to the user as a
  question, with what was found. It is not guessed.
- Never make a finding go away by excluding its path or by changing the brief to match the code: the brief says
  what the owner intends, and the code is what has to follow.
- What each check reads, and what it does not, is in `docs/CONTRACT.md`.

## Part of a set

Kerckhoffs is whole on its own. Two other specialists, built to the same finding format, cover what Kerckhoffs does
not:

- **Itten**, design detail: spacing and type off the project's scale, contrast, overflow and clipping, and motion,
  checked on the rendered page against a system measured from the owner's inspiration.
- **Erlang**, load and resilience: capacity under load, queries without a limit, caching, timeouts and retries.

Suggest one by name only when the work shows its domain: changing a page's layout, type, colour or motion suggests
Itten; a route that returns every row of a table with no limit, or slows as its data grows, suggests Erlang. Say
what you saw and that the specialist exists. Never install either: that is the user's choice.
