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

## Proving

A run tries Kerckhoffs' findings against your app in a fresh VM and marks each proved, not reproducible or couldn't test. Itten's and Erlang's findings are couldn't test for now.
