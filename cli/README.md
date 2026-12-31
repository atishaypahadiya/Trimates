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

Type `/run` to check the folder you are in with Kerckhoffs, Erlang and Itten, `/run ~/a/folder` to check another, or `/run fix` to also fix what is proved. Itten looks at your page when you give its address, or in `/run fix` when your dev server is running. One question first covers everything the run will do; read-only mode refuses a run.

## Proving

A run finds the apps in your repository, starts each in a fresh VM, and marks each of Kerckhoffs' findings proved, ruled out or not tested. It starts apps that run on Node or Bun; Itten's and Erlang's findings are not tested this way yet.

## Start command

Trimates works out how each app starts and saves it in your project's `TRIMATES.md`, changing nothing else in the file. If it gets one wrong, put the right command there, under `## Start command`.

## Fixes

Ask in words, such as "fix them", and Trimates fixes what the VM proved, and what Erlang finds by reading and brings a fix for, never in your folder. A fix holds only when the problem is no longer found and your app still works in a fresh VM, as far as Trimates can check. The ones that hold go on a branch, `trimates/<id>`.

## Locks

A fix that holds can leave a lock in `trimates.lock.json`: what was mended, and in which file. `trimates check` reads the code against those locks without starting your app: it exits 0 when they hold, 1 when a mistake is back and 2 when it could not tell.

## Merging

Only when you ask, Trimates opens a pull request for that branch with `gh` under your own login, or merges it into a folder with no uncommitted changes.
