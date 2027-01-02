# Changelog

## 0.6.0 (unreleased)

### Fewer wrong problems

Trimates now runs Kerckhoffs 0.9.0, which follows a value or a request through your code before it calls something a problem. What it can't be sure of is listed to check by hand, with the reason.

### Who can call your routes

The report has one note with every route whose code never asks who is calling, so you can say which are meant for everyone.

### The design of the whole app

`/run` now reads up to ten pages of your running app, and tells each fix with its file, line and change. It clicks nothing, signs in nowhere, and leaves out any address that looks like it may change something.

`/run fix` now tries each ready design fix in a VM, and keeps it only if it helps and makes nothing worse on the pages it opens. The same mistake on other pages is mended the same way, and the report says how many of those places it didn't see. A fix that is your choice is never put in.

For a design point without a ready edit, `/run fix` asks your coding agent for one, and keeps it by the same measuring. It may use only the colours and sizes your app uses, and it gets no picture.

Text that is too faint and fields with a hardly visible edge get the next step of your own colour scale that can be seen. That is your choice, so `/run fix` asks you first, and keeps it by the same measuring.

After a run that fixes, the report says how many tokens the fixes used, by the provider's own count.

Three kinds of design fix can now be locked: field text on a phone, labels joined to their fields, and the colour of checkboxes. `trimates check` says when one is back. Everyone who runs it on that file needs this version or newer.

To save those locks, Trimates now reads JavaScript, TypeScript, SQL and Prisma files with "secret" in their name, as it does for load. It passes on only which check, which file and which line. `.env` files, keys and credential files stay closed.

### The VM and your Mac

Even root in the VM can no longer reach a program on your Mac. Every run checks this before your project goes in, and stops if it can't be sure.

The VM's network also reaches only ports 53, 80 and 443 elsewhere. An install that takes packages from another port never worked in the VM, and Trimates now says so.

### A folder read only in part

A fix that Trimates can judge only by reading the code is now kept when something was left unread for another reason, such as old commits missing from a clone. It must be the same before the fix and after it, and no file the fix changes may be in it; the report names what was not read.

### Starting an app

An app that uses MongoDB now gets one in the VM, downloaded from MongoDB's own server and named in the question first.

An app that keeps its files in MinIO or S3 gets a small store of Trimates' own in the VM. What is seen on a route that may use it is listed to check by hand.

## 0.5.0

### Whole repositories

Trimates finds the apps in your repository and how each one installs and starts. One question names them all, then each app is proved in a VM of its own, at most four in a run.

On 20 public projects it had never seen, 16 of them with a server of their own, it started 6 by itself, still 6 with the help of the project's Dockerfile, and 9 when a model also read the project. Each was tried once, on one frozen version.

When an app doesn't start, the report says why in one line, and what you can do when Trimates knows it.

### Starting an app

Your app gets PostgreSQL, MySQL or Redis in the VM when its code needs them, and runs on Node 22, 24 or 26, or on Bun.

If the start command Trimates read doesn't work, it follows the project's Dockerfile, then lets the model you talk to choose from commands already written in the project, at most three times. The question says so first, with the most time it can take. The model never gets a shell, and never sees a file that holds secrets.

Settings the app can't start without get made-up values, never yours.

### Fixes

The model you talk to can write the fixes, so a coding agent is no longer needed. A local model still only talks.

A fix is checked against your project's own tests and CI steps, before and after. One that breaks them is taken out, and one they could not judge is left for you to check.

A fix that adds a Content-Security-Policy is compared with what your app loads, and the report names what it could block.

If your project's checks open a browser, the VM downloads Chromium from Playwright's own sites before the app starts. A dependency kept on GitHub is downloaded before the install. The question names both.

### Runs

`/run` starts a run without asking a model, and `/run fix` also fixes. If the model declines a check you asked for in words, Trimates points you there.

Ask to continue a run that stopped, and it keeps what it had proved. Ask to see a fix, and its diff opens on the screen. A run's report is still there after `trimates --continue`.

### Findings to check by hand

19 of Kerckhoffs' checks were wrong in more than half of the reports that were read against the code of public projects, 589 of 720 in all. What they find is now listed to check by hand, with the reason, and not as a problem. A finding the VM proves is still a problem.

### Hono and Fastify

Trimates now runs Kerckhoffs 0.8.0, which also reads the routes of Hono and Fastify apps. Most of what it finds in them is listed to check by hand, since about 1 in 3 of the problems it reported on projects new to it was wrong.

### What it can't check

Trimates starts apps that run on Node or Bun, and Kerckhoffs reads JavaScript, TypeScript and HTML. In a project written mostly in another language, the question and the report say so, and never that nothing was found.

### What stays on your Mac

Secrets are hidden inside the VM before anything is copied out of it, short passwords and secrets written another way included.

If Trimates can't confirm that the VM is cut off, the app isn't started.

### Coding agents

Claude Code is turned off in this version. A choice you made before is kept.

## 0.4.1

### Fixes

A run judges only the findings of the app it started, so a finding in another app of the same repository is not tested, and the report says which app was started. Which app that is comes from the VM: the process answering on the app's port, its parents, their folders and their arguments. The start command is only a second opinion, and when the two disagree, the run says it can't tell. A problem Kerckhoffs sees both in the code and live is one finding, shown in both places and counted once.

Paths the repository tracks are no longer hidden as if they were secrets.

Trimates now runs Kerckhoffs 0.7.2, which no longer reports a secret in a URL when a form posted as a request body is changed in place first, as Cloudflare Turnstile's example does.

### The report

Trimates draws the report at the end of a run itself, the same whatever model you talk to: what was fixed, what is still open, proved, to review and ruled out, each with a short title and where it is, then what was not checked and why. Ctrl+O opens each finding's full message. The model says at most three sentences under it.

Replies can hold tables, and prose runs to 100 columns.

### The screens

The question before a run is five short lines: the folder, then what it reads, runs, changes and costs. Ctrl+O shows the details. Nothing spins while a question waits.

While a run proves or fixes, it says which step it is on and which fix the agent is trying. A run you stop says where it stopped and whether its VM is gone, as Lima reports it. The footer shows only the model.

### The model you talk to

An @ word that names no file is sent as you typed it.

A small local model that writes a tool call as plain text gets that call run, but only after you say yes.

If a local model has too little memory for Trimates' instructions, Trimates says so and shows the setting that fixes it. A full memory says so in the footer, with `/clear`.

`/model` can switch to another provider, and Esc there keeps the model you have.

### Signing in with ChatGPT

The page your browser lands on says you're signed in only once Trimates has checked the tokens. A reloaded tab shows the same result, and Esc in the terminal stops the sign-in even while it's talking to ChatGPT.

## 0.4.0

### Fixes

Ask in words, such as "fix them", and a run has the agent you chose with `/agent` fix each finding the VM proved. It works only in the run's own checkout, with no shell, web or MCP, so your folder stays as it is; Trimates commits each attempt, and the branch it makes, `trimates/kerckhoffs/<id>`, holds only the fixes that held: an attempt that did not is taken out of its history and kept as a patch.

Each fix is checked again in a fresh VM. It holds only when the finding is gone and the routes Trimates can check still answer as they did before. A finding that can't be fixed or checked stays open, with the reason. If the finished branch was not checked as a whole, the run and the pull request say so.

### Merging

`merge_run` brings a fix branch into your work only when you ask. By default it opens a pull request with `gh` under your own login, with no trailer lines; on request it merges locally into a folder with no uncommitted changes.

### Consent

A run asks one question up front, which also covers its fixes and, when Itten is included and Chromium is missing, the Chromium download: about 590 MB from Playwright's servers (`cdn.playwright.dev`) into `~/Library/Caches/ms-playwright`. Read-only mode still refuses a run, and when Itten would need Chromium the refusal gives the exact command to install it yourself.

## 0.3.1

### Inspectors

Kerckhoffs, Erlang and Itten now come inside the trimates package, so a fresh install runs all three with nothing else to set up. Each one's `--version` names the commit it was bundled from.

Trimates always runs its bundled copies and no longer looks on your PATH. Set `TRIMATES_KERCKHOFFS`, `TRIMATES_ERLANG` or `TRIMATES_ITTEN` to the path of another copy's script to run that instead.

### Itten

The first time Itten opens a page, Trimates asks once before downloading Chromium. If you say no, or use read-only mode, it downloads nothing and gives you the command to install it later.

### Repository

The README and the site link to Itten, Kerckhoffs and Erlang in this repository's `packages/` folder, and the MIT license is at its root.

## 0.3.0

### Runs

Trimates can start a report-only run on your project after one question that says what it will do. It reads your last commit in a temporary checkout, shows each inspector's progress as it goes, and stays in the package it was started in inside a monorepo.

### Proving

Kerckhoffs' findings are tried against your app running in a fresh Lima VM, with nothing of your Mac mounted and everything outbound blocked, and each is marked proved, not reproducible or couldn't test, with the reason. Itten's and Erlang's findings stay couldn't test for now.

### Security

No coding agent or inspector can change your git hooks, the programs your git config names, or a link that leads to them.

## 0.2.2

### Security

A program inside the fence can no longer read your credentials by cloning the folder that holds them. Nor can it reach a protected folder by renaming a folder above it or mounting a disk image over one.

### Git

Git variables inherited from your shell, such as `GIT_CONFIG_PARAMETERS` or `GIT_TRACE`, no longer change the settings Trimates runs git with or make git write a trace file. A git command in a linked worktree whose repository has its own attributes is asked about first, as it is in the repository itself.

## 0.2.1

### Security

Git commands that run without asking no longer run a program set up by a repository nested in your project, such as a filter or a diff program. A command that would is asked about first, with the reason.

### Git

Trimates no longer fetches the missing objects of a partial clone unasked, and says so when git needs one. Git variables inherited from your shell, such as `GIT_DIR`, no longer point Trimates, its agents or its inspectors at another repository.

### Fixes

A long key hint wraps between its phrases, and a command in the transcript keeps every space it has.

## 0.2.0

### Coding agents

`/agent` finds Claude Code, Codex, Grok Build and Antigravity on your PATH and lets you choose one. Trimates can ask it a question about your project, read-only, inside a fence that blocks writes to the project and reads of your credentials.

### Inspectors

Trimates runs Kerckhoffs for security, Itten for design and Erlang for load from the conversation, read-only, and shows what each found by severity. A finding about a secret says where it is and what kind, never the value.

### Fixes

Text typed right after Ctrl+C, or before the input box is ready, is no longer lost, and Ctrl+O opens the tool output the screen offers. A running tool says what it is doing, and the permission box wraps long lines under their own indent.

## 0.1.0

The first release.
