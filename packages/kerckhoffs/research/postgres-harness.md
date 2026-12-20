# The Postgres harness image

Kerckhoffs checks its row-level security fixtures against Postgres itself (`scripts/pg-check.sh`, `.github/workflows/kerckhoffs-postgres.yml`). This file records the exact image, so another specialist (Erlang) can run the identical one.

## The image

| | |
|---|---|
| Reference to pull | `postgres:17.11@sha256:ff87138949ad9a46f32ff23bd6852b52ce024a13dffe9b4087be98292cdd3b4f` |
| What the digest names | the multi-architecture index of Docker's official `postgres:17.11` image |
| linux/amd64 manifest | `sha256:996e9dc583ba9f0265a2c75547a9c95fb22c251e394749cab205a0a00e1856a1` |
| linux/arm64/v8 manifest | `sha256:f998bd5067cabb2b023800c6fbf04f24bd22fbb7f8430cfd8c8503a6c3834777` |
| Postgres | 17.11 (Debian package `17.11-1.pgdg13+2`) |
| Base | Debian GNU/Linux 13 (trixie) |
| Built | 5 November 2026 (amd64 07:30 UTC, arm64 07:33 UTC) |
| Pinned on | 18 November 2026 |

Pin the index digest, not the tag, and not a platform manifest: the tag moves when the image is rebuilt, and the index resolves to the right platform on an Apple Silicon laptop and on an x86 CI runner alike, with both platform images fixed by it. To check a pull: `docker buildx imagetools inspect postgres:17.11@sha256:ff87…` shows the two platform digests above.

Why this one: the newest `postgres:17` build was under a week old when pinned; 17.11 had been public for 13 days. Move it deliberately: change `IMAGE` in `scripts/pg-check.sh` and this file in one commit, and run the harness before and after.

## How Kerckhoffs runs it

- `docker run -d --rm --network none -e POSTGRES_HOST_AUTH_METHOD=trust <image>`: no network at all and no published port, which is stricter than binding to `127.0.0.1`. The check reaches it only through `docker exec … psql`, so trust authentication reaches nobody else. The container is removed on exit.
- Ready means the log has said `PostgreSQL init process complete` (the image starts a temporary server first, then restarts) and `pg_isready` and `select 1` succeed.
- Roles are made once per server; each project gets a template database (a stub of Supabase's roles, grants and `auth` schema, then its migrations), and each probe a copy of it, dropped afterwards. The stub is in `scripts/pg-probe.js`: `anon`, `authenticated`, `service_role` (bypasses row-level security); every table, sequence and function in `public` granted to all three by default privileges; `auth.users` granted to no client role, as Supabase's own init scripts leave it (they grant only usage on the `auth` schema); `auth.uid()`, `auth.role()`, `auth.jwt()` and `auth.email()` reading `request.jwt.claims`.
