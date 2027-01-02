# Decisions

These are the owner's decisions behind parts of Kerckhoffs that a check alone could not settle. Each one names what it decided and when. Code comments and fixtures/CATALOGUE.md cite them as D1 to D8.

## D1. Live mode

Decided on 19 November 2026, and revised the same day. Kerckhoffs may send requests to the owner's app with `--live <url>`. The target must be `http://` or `https://` on `127.0.0.1`, `::1` or `localhost`, is checked again before every request, and any other host is refused with exit 2 before a request is sent. No redirect is followed off loopback. Requests are non-destructive: reads, and writes only to records the probe itself created. Since 2 January 2027 that holds for a throwaway copy alone (`--in-copy`). At any other address Kerckhoffs only looks: a route that ignores the id it is given can change what somebody uses, and wrong sign-ins can lock an account. The brief's optional `live` section names environment variables that hold the two test accounts' credentials, never the credentials themselves. Live findings carry `detection: ["live"]` and the exact request as evidence. The rules are in [Live mode in the contract](CONTRACT.md#live-mode).

## D2. Advisory data for known vulnerabilities

Decided on 19 November 2026, and revised the same day. `known-vuln-dependency` reads advisories that the owner's own tooling has already fetched: the JSON of `npm audit --json` or `osv-scanner --format json`, named under `advisories` in `kerckhoffs.config.json`. Kerckhoffs fetches no advisory database itself. Without an advisory file, an info finding says dependencies were not checked against advisories.

## D3. Whether a package exists

Decided on 19 November 2026, and revised the same day. A scan makes no registry lookup. `missing-package` uses the offline sign alone: a dependency in `package.json` with no entry in the committed lockfile was never resolved, which is a warning.

## D4. OAuth sign-in without `state`

Decided on 19 November 2026. Left as a proposal and not built. The proposed check would find a social sign-in whose authorize URL carries no per-request `state`, or whose callback does not compare it, and account linking that matches by email alone.

## D5. WebSocket upgrades without authentication

Decided on 19 November 2026. Left as a proposal and not built. The proposed check would find a WebSocket server whose upgrade path never reads the session, in an app whose HTTP routes do authenticate.

## D6. Internal tools deployed without authentication

Decided on 19 November 2026. Left as a proposal and not built. The proposed check would find an admin panel, database browser or queue dashboard mounted with no authentication in front of it.

## D7. The live-shaped key for `live-key-in-tests`

Decided on 19 November 2026, and revised the same day. The planted row for `live-key-in-tests` is a narrow exception to the rule that fixtures use documented test formats only. The tracked fixture holds a placeholder, and the test writes the live prefix with the fixture marker only into its copy under `dist/`, which it removes afterwards. No tracked file, commit message or committed report sample holds a live-shaped key. The exception is recorded under Secrets in fixtures/CATALOGUE.md.

## D8. Live database mode

Decided on 16 December 2026, for 0.7.0. With `--live-db`, Kerckhoffs connects straight to the owner's local Postgres, at the URL in `KERCKHOFFS_LIVE_DATABASE_URL`, rather than through the Data API: the catalogue and the attempts need SQL, and a URL in a variable keeps the password off the command line. The host must be loopback, as for `--live`, and anything else is refused with exit 2 before a socket is opened. D1 holds: nothing leaves a change in the database. Outside a transaction, the catalogue is only read; every call and write runs in a transaction that always ends in `ROLLBACK`, and anything a rollback can't undo, such as drawing from a sequence or `dblink`, is never run, only listed as skipped. A contradicted static finding keeps its severity, since the hosted database can differ from the local one. The rules are in [Live database mode in the contract](CONTRACT.md#live-database-mode).
