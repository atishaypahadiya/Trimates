# Trimates
Three verifiers for your web app. [atishaypahadiya.github.io/Trimates](https://atishaypahadiya.github.io/Trimates/)
- [Itten](packages/itten) verifies the design.
- [Kerckhoffs](packages/kerckhoffs) verifies the security.
- [Erlang](packages/erlang) verifies the load.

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

It runs on macOS with Apple Silicon and Node 22 or later, and brings all three verifiers with it.
