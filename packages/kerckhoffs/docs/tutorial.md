# Get a first finding on your own project

This tutorial takes you from a fresh machine to a finding on your own project. You need Node.js 22 or later and Git, and nothing else: Kerckhoffs has no dependencies to install.

Check your Node.js version. It must print v22 or later.

<!-- run: stdout="^v(2[2-9]|[3-9][0-9])\." -->
```bash
node --version
```

Get version 0.7.1 into your home directory. Kerckhoffs lives in the Trimates repository, under `packages/kerckhoffs`.

<!-- run: needs=network -->
```bash
git clone --depth 1 --branch kerckhoffs-v0.7.1 https://github.com/atishaypahadiya/Trimates.git ~/trimates
```

Check that it runs. It prints its version and the commit it was cloned at.

<!-- run: stdout="^kerckhoffs 0\.7\.1 " -->
```bash
node ~/trimates/packages/kerckhoffs/bin/kerckhoffs.js --version
```

Scan your project. Replace `~/code/your-app` with the directory that holds your app's `package.json`. Kerckhoffs only reads it: nothing in it is run, built or changed, and the report is written to the file you name with `--out`.

<!-- run: expect=1 stdout="^complete: [0-9]+ finding" -->
```bash
node ~/trimates/packages/kerckhoffs/bin/kerckhoffs.js ~/code/your-app --out ~/your-app-report.json
```

The command prints one line per finding: its severity, the check that found it, the file and line, and what is wrong with how to fix it. The last line says whether the run was complete and where the report is. The exit code says what to do next:

```mermaid
flowchart LR
  scan["Scan your directory"] --> c0["0: complete, no errors or warnings"]
  scan --> c1["1: errors or warnings, so fix them"]
  scan --> c3["3: partial, so read the reason"]
  scan --> c2["2: refused, nothing was judged"]
```

Each finding in the report carries its suggested fix under `kerckhoffs.fix`. This prints the first finding in full, fix included.

<!-- run: stdout="^complete [0-9]+ finding" -->
```bash
node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(r.status, r.findings.length, "finding(s)"); console.log(JSON.stringify(r.findings[0], null, 2))' ~/your-app-report.json
```

A run with no errors or warnings is not a statement that your app is safe. Read the info findings: they say what was not read, such as a framework whose routes Kerckhoffs does not know. A partial run names every file it could not read, and why, in the report's `reason`. To see what a finding looks like on code that has one, scan the planted app the README shows.

<!-- run: expect=1 -->
```bash
node ~/trimates/packages/kerckhoffs/bin/kerckhoffs.js ~/trimates/packages/kerckhoffs/fixtures/jwt-unverified/vulnerable
```

Without a brief, Kerckhoffs judges only what is open whatever you intended, such as a table with row-level security off. A `kerckhoffs.brief.json` in your project says who may reach each table and path, and then each policy and rule is judged against that. Its keys are in [the configuration reference](reference/configuration.md).
