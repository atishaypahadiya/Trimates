# Your first finding

This tutorial takes a built site in a folder of your project to a list of findings, one step at a time. The [README](../README.md#get-started) has the same path in four steps. It needs Node 20 or later and git. The commands run from your project's root, and they assume the build is in `dist/`; put your build folder's name in place of `dist` if it is another.

**1. Add Itten to the project**, pinned to the release:

<!-- blocks: network -->
```bash
git submodule add https://github.com/atishaypahadiya/Itten itten
git -C itten checkout v0.7.0
```

If the project is not a git repository, `git clone --branch v0.7.0 https://github.com/atishaypahadiya/Itten itten` does the same.

**2. Install Playwright and Chromium** into `itten/`. Nothing is installed globally:

<!-- blocks: network -->
```bash
(cd itten && npm ci && npx playwright install chromium)
```

**3. Serve the build** on this machine only. A site that runs its own server can skip this step and use that server's URL below.

```bash
node itten/scripts/serve.js 4173 dist &
SERVER=$!
sleep 1
```

**4. Inspect the page** with the fast tier: three widths in Chromium, layout, line and structure checks only.

```bash
node itten/inspector/inspect.js http://127.0.0.1:4173/ --fast --fail-on never --out itten-report
```

It ends with the counts and the path of `itten-report/report.html`, which shows each finding with its crop. `--fail-on never` keeps the exit code at 0 while you look; without it, an error or a warning exits 1, which is what a CI job wants.

**5. Read the findings:**

```bash
node -e 'for (const f of require("./itten-report/report.json").findings) console.log(f.severity, f.check, f.message)'
```

On TodoMVC's React example, which Itten had never been run on, served from its repository's root, steps 4 and 5 printed this ([evidence](evidence.md#on-a-project-itten-had-never-seen) has the whole run):

```text
error overflow Text spills 34.31 px out of blockquote.quote.
error overflow Text spills 105.41 px out of section.todoapp.
error target-size Target 70.28 × 16 px is below the 24 px minimum, and a is too close for the spacing exception (WCAG 2.5.8, INT-02).
error target-size Target 89.19 × 16 px is below the 24 px minimum, and a is too close for the spacing exception (WCAG 2.5.8, INT-02).
error target-size Target 69.23 × 16 px is below the 24 px minimum, and a is too close for the spacing exception (WCAG 2.5.8, INT-02).
warning spacing-scale 53.6 px is fractional, usually compounded from em or percentage maths; used 2 times as margin-top, margin-bottom.
warning hairline-subpixel 3 hairlines on hr elements off the device-pixel grid at 1×, for example: top border at 171.58 px, 1 px wide; bottom border at 172.58 px, 1 px wide. As rendered: Chromium blurs the line across two pixels (3 of 3 samples).
info target-size 4 targets are smaller than the comfortable 44 px (INT-01).
```

**6. Run the whole inspection.** Quick mode, the default, adds the widths either side of each breakpoint, text at 200%, resizes, contrast in light and dark, fonts and motion. It takes minutes rather than seconds.

```bash
node itten/inspector/inspect.js http://127.0.0.1:4173/ --fail-on never --out itten-report
```

WebKit and Firefox repeat the layout checks when they are installed (`npx playwright install webkit firefox` in `itten/`); the report's `engines.notRun` names any engine that did not run, and why.

**7. Stop the server:**

```bash
kill $SERVER
```

Add `itten-report/` to `.gitignore`. From here, [`ITTEN.md`](../ITTEN.md) covers a system file of your own, the Action and `itten fix`.

**If it stops.** `--help` prints the usage and the flags, and the [reference](reference/inspect.md) describes each. Exit 75 means the page did not answer or answered with a server error; check that the server in step 3 is still running. A `page-load` error names a request that failed. Serve the folder the site expects as its root, or the page measured is its error state.
