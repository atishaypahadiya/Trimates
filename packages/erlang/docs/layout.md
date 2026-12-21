# Layout

```text
bin/          the command
lib/          reading the source, the shared parts of the checks and harnesses
checks/       the static checks
scripts/      the tests, the trace and load harnesses, the release gate, and the docs checks (scripts/docs/)
schema/       schemas for erlang.config.json and Erlang's own finding fields
core/         a pinned copy of the shared finding/1 and report/1 code (core.pin.json)
reference/    the rules Erlang checks against, with their sources
research/     the failure model, prior art, the name, and the harness designs
fixtures/     the planted and clean twins of each defect class (fixtures/CATALOGUE.md)
docs/         the contract and the decisions it cites, the reference generated from the source (docs/reference/), and recorded evidence (docs/evidence/)
```

## Licence and terms

The code in `bin/`, `lib/`, `checks/`, `scripts/`, `schema/`, `core/`, `fixtures/` and `research/probes/` is under the MIT License, in `LICENSE`. The documents are under CC BY 4.0, with attribution to Atishay Pahadiya: `CHANGELOG.md`, `README.md`, and `docs/`, `reference/` and `research/` apart from `research/probes/`, each of those folders with its own `LICENSE`.

Erlang tests the owner's own services only. Its load harness never targets a third-party or production system.
