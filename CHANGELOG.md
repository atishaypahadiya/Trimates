# Changelog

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
