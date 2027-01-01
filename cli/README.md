# trimates

Trimates checks the design (Itten), security (Kerckhoffs) and load (Erlang) of your web app, from your terminal.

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

Type `/run` to check the folder you are in, or `/run fix` to also fix what it proves; your page's design is checked when your dev server is running. One question first says everything the run will do, and read-only mode refuses a run.

## Proving

Trimates starts each app in your repository that runs on Node or Bun in a fresh VM, and marks each security finding proved, ruled out or not tested. Design and load findings are not tested this way yet, but `/run fix` keeps a design fix only if the pages it opens measure better with it in a VM and nothing there gets worse. Where no edit is ready, your coding agent is asked for one.

## Start command

Trimates works out how each app starts and saves it in your project's `TRIMATES.md`, changing nothing else in the file. If it gets one wrong, put the right command there, under `## Start command`.

## Fixes

Ask in words, such as "fix them", and Trimates fixes what it proved, and the load problems it only found by reading but has edits for, on a branch and never in your folder. It keeps a fix only when it no longer finds the problem and your app still works in a fresh VM, as far as it can check.

## Fixes for load

A fix that should only make your app faster is kept when the app still gives the same answers. Trimates can miss a difference in an answer that your app works out while it starts and stores in its database.

## Locks

A fix that holds can leave a lock in `trimates.lock.json`: what was mended, and in which file. `trimates check` reads the code against those locks without starting your app: it exits 0 when they hold, 1 when a mistake is back and 2 when it could not tell.

Of the design, a lock holds only what the code shows: field text on a phone, labels joined to their fields, and the colour of checkboxes. What needs an open page is not locked.

## Merging

Only when you ask, Trimates opens a pull request for that branch with `gh` under your own login, or merges it into a folder with no uncommitted changes.
