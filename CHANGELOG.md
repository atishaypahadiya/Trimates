# Changelog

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
