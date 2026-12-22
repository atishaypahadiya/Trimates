# trimates

Three verifiers for your web app, in one terminal app: Itten for design, Kerckhoffs for security and Erlang for load.

## Install

```
npm install -g trimates
```

Or with Homebrew:

```
brew tap atishaypahadiya/trimates https://github.com/atishaypahadiya/Trimates
brew trust --formula atishaypahadiya/trimates/trimates
brew install trimates
```

It runs on macOS with Apple Silicon and Node 22 or later. Proving findings on a running copy of your app also needs Lima (`brew install lima`) and 15 GiB of free disk space.

## Runs

Ask Trimates to check your app and it asks one question first, covering everything the run will do, including the Chromium download the first time Itten needs it. Read-only mode refuses a run, and gives the command to install Chromium yourself when Itten would need it.

## Proving

A run tries Kerckhoffs' findings against your app in a fresh VM and marks each proved, not reproducible or couldn't test. Itten's and Erlang's findings are couldn't test for now.

## Start command

Trimates starts your app with the command under `## Start command` in your project's `TRIMATES.md`. When it works one out or you give it one, it saves it there and changes nothing else in the file.

## Fixes

Ask in words, such as "fix them", and the agent you chose with `/agent` fixes what the VM proved, in the run's own checkout and never in your folder. A fix holds only when a fresh VM no longer finds it and the routes Trimates can check still answer as they did before, and the ones that hold go on a branch, `trimates/kerckhoffs/<id>`.

## Merging

Only when you ask, Trimates opens a pull request for that branch with `gh` under your own login, or merges it into a folder with no uncommitted changes.
