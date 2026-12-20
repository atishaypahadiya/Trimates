# Itten

Design verification for every page you ship.

Part of [Trimates](https://atishaypahadiya.github.io/Trimates/#itten), three verifiers for your web app.

Itten checks the pages coding agents write. It loads them in real browsers and measures them against your design system: spacing, type, contrast and layout.

<!-- blocks: repeated -->
```sh
node itten/inspector/inspect.js http://127.0.0.1:4173/
```

**Measure.** See every page as your users do. Each one renders in Chromium and WebKit, on both sides of every breakpoint.

**Compare.** Hold every page to your system. Each finding names the rule, the place and the measurement.

**Fix.** Itten writes the mechanical fixes and checks each one again.

## Get started

You need Node 20 or later and git. Run these commands from your project's root, with your built site in `dist/`.

**1. Add Itten** to your project, pinned to the release:

<!-- blocks: network -->
```bash
git submodule add https://github.com/atishaypahadiya/Itten itten
git -C itten checkout v0.7.0
```

**2. Install** its dependencies and both browsers inside `itten/`:

<!-- blocks: network -->
```bash
(cd itten && npm ci && npx playwright install chromium webkit)
```

**3. Serve your build and inspect it.** The server listens on this machine only, and the last line stops it:

```bash
node itten/scripts/serve.js 4173 dist &
SERVER=$!
sleep 1
node itten/inspector/inspect.js http://127.0.0.1:4173/ --fail-on never
kill $SERVER
```

**4. Open `itten-report/report.html`.** Each finding shows a zoomed crop, its rule and the widths it appears at. `--fail-on never` keeps the exit code at 0 while you read; drop it in CI, and an error or a warning exits 1.

The [tutorial](docs/tutorial.md) takes each step slowly and adds the fast tier for use after every change.

![Two findings from an Itten report: white text measured at 1.22:1 against the image behind it, and a web font that failed to load, each with a zoomed crop of the page.](docs/hero.png)

*Two of the <!--n:results.testPrint.hero.findings-->55<!--/n--> findings in one report on Itten's own test print, from the `v0.5.0` tag on <!--n:results.testPrint.hero.date-->2026-12-06<!--/n--> (UTC), macOS <!--n:results.testPrint.hero.macos-->27.3<!--/n-->: <!--n:results.testPrint.hero.error-->12<!--/n--> errors, <!--n:results.testPrint.hero.warning-->40<!--/n--> warnings and <!--n:results.testPrint.hero.info-->3<!--/n--> info in <!--n:results.testPrint.hero.seconds-->150.2<!--/n--> s. The machine was quiet for the run: every virtual machine stopped, the timing lock free and the load average below half the CPU count.*

## Part of a set

Three verifiers for your web app. Itten verifies the design. [Kerckhoffs](https://github.com/atishaypahadiya/Kerckhoffs) verifies the security. [Erlang](https://github.com/atishaypahadiya/Erlang) verifies the load. Run one, or run all three. They share a report format and run as one CI step.

## Documentation

Itten <!--n:version-->0.7.0<!--/n--> is the [latest release](https://github.com/atishaypahadiya/Itten/releases/latest).

- [Tutorial](docs/tutorial.md): from install to your first findings, step by step.
- [ITTEN.md](ITTEN.md): your system file, the GitHub Action and `itten fix`.
- [Who it's for](docs/explanation/who-its-for.md): what Itten does today, and what comes next.
- [How it works](docs/explanation/how-it-works.md): the passes, the browsers, and pages that move.
- [Timing](docs/explanation/timing.md): when a measured time counts.
- [Limits](docs/explanation/limits.md): what a run covers, and the fixes due in the next release.
- [How it compares](docs/explanation/comparison.md): Itten beside two widely used page checkers.
- [Evidence](docs/evidence.md): every measured figure, with its command, date and machine.
- [Reference](docs/reference/README.md): every flag, check, threshold and exit code, generated from the code.
- [Changelog](CHANGELOG.md) and [roadmap](ROADMAP.md): what each version changed, and what comes next.

## Licence

The code is under the MIT licence, copyright 2026 Atishay Pahadiya, in `LICENSE`: `inspector/`, `scripts/`, `schema/`, `fixtures/`, `action.yml`, `.github/` and `package.json`. The documents are under CC BY 4.0, with attribution to Atishay Pahadiya: `ITTEN.md`, this README, and the folders `reference/`, `protocol/`, `library/`, `research/baselines/`, `docs/` and `patterns/`, each with its own `LICENSE`. The fonts in `library/assets/fonts/` keep the SIL Open Font License 1.1, and the icons in `library/assets/icons/lucide/` keep ISC, each in the file beside it. `skills/` is under the `LICENSE` files inside it: MIT in `skills/itten/`, and CC BY 4.0 in `skills/itten/protocol/`. The software is provided as is, on the terms of the MIT licence.
