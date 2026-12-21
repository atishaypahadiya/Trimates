# How Kerckhoffs compares

Two tools a person in this position may already use are [Semgrep Community Edition](https://github.com/semgrep/semgrep) and Supabase's database linter, [Splinter](https://github.com/supabase/splinter). This comparison is from their READMEs as of 26 November 2026 and from this repository's survey of prior art, [research/prior-art.md](../../research/prior-art.md).

| | Kerckhoffs 0.5.0 | Semgrep Community Edition | Splinter |
|---|---|---|---|
| What it reads | JavaScript and TypeScript source, built bundles and source maps, Supabase migrations, Firebase rules, `.env` files and lockfiles. | Source code in more than 30 languages. | A running Postgres database, through SQL views over its catalog. |
| Your own rules | No. The checks are fixed. | Yes. Rules are written to look like the code they match, and a registry holds more than 2,000 community rules. | New lints are added to the project as SQL views. |
| Whether a policy matches your intent | Yes, when a brief says who may reach each table or path. | The survey found no rule for row-level security policies or Firebase rules. | No. It finds a table with row-level security off or a policy that admits everyone, without knowing who should reach it. |
| What the deployed database really holds | No. It reads the migrations in your repository, so a change made in the Supabase dashboard is unseen. | No. | Yes. It reads the live catalog, dashboard changes included. |
| Built output | Read, so a secret inlined into a client bundle is found. | Skipped by default, with `build/`, `dist/` and minified files. | Not applicable. |
| Where it runs | The command line, with an exit code for continuous integration. | The command line, editors, pre-commit hooks and pull-request scans that report only new findings. | SQL you run against the database, and the Supabase dashboard. |
| Scope of analysis | Mostly one file at a time. A few checks join what several files declare, such as a public key in a bundle and a table that key can reach. | Within one function or file, as its README states for the Community Edition. | The whole database. |

Semgrep and Splinter do things Kerckhoffs does not: other languages, rules you write yourself, an exclusion list keyed by finding (Splinter's `cache_key`), performance lints (Splinter), editor and pull-request integration (Semgrep), and the deployed database's real state (Splinter). Kerckhoffs's own ground is the combination they each leave out: policies and rules judged against a stated intent, built bundles, and the Supabase and Firebase configuration read together with the app's routes.
