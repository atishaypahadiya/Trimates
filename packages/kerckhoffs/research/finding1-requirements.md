# What Kerckhoffs needs from finding/1

Read against Itten's draft of finding/1 as it stood on 17 November 2026, uncommitted: `schema/finding.schema.json` (the core), `schema/finding-itten.schema.json` (Itten's extension) and the section "The finding format: finding/1" in `protocol/04-inspect.md`. This note asks for changes to the core only where every specialist gains from them, and keeps everything security-specific in Kerckhoffs's own extension. The draft is not yet committed, so the changes that would otherwise make a finding/2 can still go into finding/1.

## Since then: the contract at 0b8837b

Itten's `release/0.3.5` at `0b8837b` took up items 1 to 5 in its own shape: `rules` (an array of reference IDs), `detection` (an array, with `static`, `config` and `live` among its values, in place of `mode`), `where` as `locations`, `endpoints`, `resources` and `elements` (lists, any of them non-empty, which also covers combination findings), `line` optional with `column` added, and the sentence against secret material. Kerckhoffs writes to that contract (copied to `core/schema/`). One reading to confirm with Itten: `secret-public-prefix` puts the environment variable's name in `location.symbol`, which the schema describes as "the function, method or class"; a variable defined in an env file is the named thing at that place, and a fingerprint of file and name survives edits that move the line. Itten agreed and widened the description to "the function, method, class or variable" in the released contract, tag `v0.3.5`, which `core/schema/` is now copied from.

The rest of this note is the request as it was written against the earlier draft.

## The draft, in brief

Required core fields: `schema`, `specialist`, `check`, `severity` (error, warning, info), `fingerprint`, `message`, `measured`, `floor` (security, accessibility or null) and `where`, which is one of `elements` (a rendered page), `location` (`file`, `line`, both required) or `endpoint` (`method`, `route`). Each specialist keeps its own fields in an object named after itself, which the core does not look inside. Adding an optional field keeps the format at finding/1; renaming or removing one, or adding a required one, makes finding/2.

Most of it fits Kerckhoffs as it is: `specialist` is `kerckhoffs`, `check` is a name from the threat model, `endpoint` covers every local probe, `location` covers most static findings, and `floor: "security"` is already in the enum.

## Asked of the core

### 1. `rule`: optional, a list of rule IDs

```json
"rule": { "type": "array", "items": { "type": "string", "minLength": 1 } }
```

The rules a finding comes from, as IDs from the specialist's own reference: `["AUZ-01"]`, `["HDR-08", "HDR-09"]`. Itten keeps `rule` in its extension today, as a string.

*Why in the core:* the gate, overrides and any report that groups findings work by rule, whatever the specialist. Overrides in Itten already record a rule ID; a shared override or waiver format needs the rule in a place every reader knows. Prefixes do not collide: Itten's are DEC, LAY, TYP, COL, SHP, MOT, INT, FBK, NAV, WRT, ACC and TRU; Kerckhoffs's are SEC, AUZ, INP, INJ, HDR, LIM, ERR and DEP. Standards citations (WCAG criteria, CWE, ASVS) stay in the extensions, because each domain cites different standards.

*Cost:* additive. Itten can fill the core field from its string and keep or drop `itten.rule` in its own time.

### 2. `mode`: optional, how the finding was observed

```json
"mode": { "enum": ["static", "config", "live"] }
```

- `static`: read from code, history or build output.
- `config`: read from configuration.
- `live`: observed in a running deployment of the owner's app on loopback, or in its local database.

*Why in the core:* a reader weighs the two kinds differently. A live finding was reproduced; a static one is an inference from code and may be a false positive. The gate needs to tell them apart, and so does the fixer: a static finding is fixed where it points, while a live finding may be caused somewhere else. Itten has the same split: its inspector is live, a lint would be static.

*Cost:* additive.

### 3. `where.location`: `line` optional, `column` added

```json
"location": { "required": ["file"], "properties": { "file": {}, "line": { "minimum": 1 }, "column": { "minimum": 1 } } }
```

- **`column`.** A minified bundle is one line long. A secret in `build/assets/app-<hash>.js` is at line 1, column 48,213. Without a column the location says nothing. Kerckhoffs also maps the column back through the source map and puts the original file and line in its extension.
- **`line` optional.** Some findings are about a file as a whole: `.env` is committed, the lockfile names a package that does not exist, a configuration file sets no Content-Security-Policy at all. There is no line to point at, and `line: 1` would be a lie that later shows up as a wrong fingerprint.

*Cost:* `column` is additive. Making `line` optional relaxes a requirement. The versioning rule does not list that as breaking, but a reader that assumes `line` is present would break, so it belongs in finding/1 before the draft is committed, or not at all.

### 4. `where.resource`: a named object in a running system

```json
{ "type": "object", "required": ["resource"], "additionalProperties": false,
  "properties": { "resource": { "type": "object", "required": ["kind", "name"], "additionalProperties": false,
    "properties": { "kind": { "type": "string", "pattern": "^[a-z][a-z0-9-]*$" }, "name": { "type": "string", "minLength": 1 } } } } }
```

A fourth branch of `where`: `{ "resource": { "kind": "table", "name": "public.orders" } }`, or kind `policy`, `bucket`, `function`, `role`.

*Why:* a table without row-level security found in the live database is not a place in code (it may have been created by hand, with no migration) and not an HTTP endpoint. It is the class ranked first in the threat model, so it cannot be squeezed into `location`. Erlang is likely to need the same shape for queues, caches and connection pools.

*Cost:* a new branch of `where` is something a finding/1 reader may not know how to show. Adding it before the draft is committed keeps it in finding/1.

### 5. A rule against secret material

One sentence in the core's description: *no field of a finding, its fingerprint included, holds a credential, token or key, or a hash of one.*

*Why:* Kerckhoffs finds secrets, and reports and baselines get committed and shared. A hash is not enough: `dev-secret` hashes to a value anyone can confirm by hashing guesses. Kerckhoffs writes the issuer, key kind, prefix and length, never the value. Any specialist that copies text from a page or a log can carry a secret into a finding without meaning to, so the rule belongs to every specialist.

### Not asked

- **A `url` shape for `where`.** Not needed. Every live probe is against the owner's own app on loopback, so `endpoint` (method and route) says where it is. The host and port change between runs and must stay out of fingerprints, and the base URL of the run belongs once in the report, not in each finding. Routes are written as templates where the app has them (`/api/orders/:id`), because the ids of records the probe creates change each run.
- **More than one `where`.** A combination finding (a publishable key in the bundle, and a table that key can read) spans two places. The core keeps one `where`, the place to fix (the table), and Kerckhoffs lists the others in its extension.
- **A new floor.** `"security"` is enough. Kerckhoffs sets it per check: checks that enforce MUST rules hold the security floor, and checks that enforce only SHOULD or MAY rules (`stack-headers`, `referrer-policy`) are `null`.

### For the gate, not the format

The draft says security floors come first in a conflict. It does not say whether a security-floor finding can be overridden, and by what. Proposed: never by a design override; only by a security waiver that names the rule, gives the reason, and has an expiry date. This is behaviour of the gate, noted here so it is not lost.

### Proposed for Itten 0.5: shared exit codes

Every specialist's command line should end with the same exit code for the same report/1, so a gate or a CI job can read any of them alike. `fail-on` is the lowest severity that fails the run.

| Code | Meaning |
|---|---|
| 0 | `complete`, with no findings at or above `fail-on`. |
| 1 | Findings at or above `fail-on`, whether the status is `complete` or `partial`. |
| 2 | `refused`. |
| 3 | `partial`, with no findings at or above `fail-on`. |
| 64 | Bad usage: the command line could not be understood, so no report was made (`EX_USAGE` in `sysexits.h`). |

A partial run that already has a failing finding exits 1, because the run has already failed and the gaps change nothing. A partial run without one exits 3, never 0: it found nothing only in what it read, so it cannot be taken as clean. Bad usage gets its own code so that it cannot be mistaken for a refusal: a refused run made a report saying why, while bad usage made none. Kerckhoffs uses these codes already. It has no `fail-on` option yet; its fixed level is `warning`, so errors and warnings fail a run and info findings never do.

## Kerckhoffs's extension: `kerckhoffs`

Its own schema, `schema/finding-kerckhoffs.schema.json`, written when the first check is. Planned fields:

| Field | Holds |
|---|---|
| `rule`, `mode` | Only if the core declines items 1 and 2. |
| `strength` | `MUST`, `SHOULD` or `MAY`, from the rule. `severity` can be lowered by a waiver; the strength cannot. |
| `cwe` | `["CWE-639"]`, from CWE 5.0. Never an entry whose mapping use MITRE marks Prohibited (CWE-16, CWE-1035, CWE-937). |
| `asvs` | `["v5.0.0-8.2.2"]`, in the full form ASVS recommends for tools. |
| `top10` | `["A01:2025"]`, the category OWASP maps the CWE to. Empty where none does (CWE-770). |
| `confirmed` | `true` when a live probe reproduced a finding first seen statically; the static finding's fingerprint in `confirms`. |
| `evidence` | What was seen, redacted: a code excerpt; or the probe's request (method, path, the headers that matter) and the response (status, the headers that matter, a short body excerpt); or the configuration value. |
| `original` | For build output: the source file, line and column the source map leads back to. |
| `related` | Further `where` values, for combination findings. |
| `secret` | For secret findings: issuer, key kind, whether it is a test key, prefix and length. Never the value. |
| `source` | When the finding is translated from another tool: the tool, its version and its own rule or advisory ID (`osv-scanner`, `GHSA-35jh-r3h4-6jhm`; `splinter`, `0013_rls_disabled_in_public`). |
| `advisory` | For dependency findings: advisory ID, aliases, the affected version and the first fixed version. |
| `fix` | The suggested fix, of one of two kinds. auto: edits to the source of truth (replace a span at a line and column, create a file such as a new migration, or remove one), never to build output, with `rebuild` when the check reads build output, and a note on what the edits leave to the owner. guided: no edits, every location the person must change (and the symbols whose every reference is listed), and a note. Never a secret's value: a positional edit or location names where, not what. Every check that gives one is tested by applying it to its planted rows ([../fixtures/CATALOGUE.md](../fixtures/CATALOGUE.md), ground rule 7). A candidate for the core in finding/2, since the supervisor loop's fix step reads it whatever the specialist. |

## An example

The planted defect k06 in [../fixtures/CATALOGUE.md](../fixtures/CATALOGUE.md), found by the local replay, with items 1, 2 and 5 accepted:

```json
{
  "schema": "finding/1",
  "specialist": "kerckhoffs",
  "check": "object-ownership",
  "severity": "error",
  "fingerprint": "object-ownership|GET /api/orders/:id",
  "message": "Another signed-in user read an order they do not own: GET /api/orders/:id returned 200 with the owner's order.",
  "measured": [],
  "floor": "security",
  "rule": ["AUZ-01"],
  "mode": "live",
  "where": { "endpoint": { "method": "GET", "route": "/api/orders/:id" } },
  "kerckhoffs": {
    "strength": "MUST",
    "cwe": ["CWE-639"],
    "asvs": ["v5.0.0-8.2.2"],
    "top10": ["A01:2025"],
    "confirmed": true,
    "confirms": "object-ownership|server.js:142",
    "evidence": {
      "request": { "method": "GET", "path": "/api/orders/<id of user A's order>", "as": "user B" },
      "response": { "status": 200, "excerpt": "{\"id\":…,\"owner_id\":\"<user A>\",…}" }
    }
  }
}
```
