import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Snapshots compare plain text, whatever the terminal running the tests supports.
    env: { FORCE_COLOR: '0' },
    // Most tests start real programs (git, node, bash, a VM's scripts), and a busy runner takes many times what a quick
    // one does: one limit for all of them, and for what they set up.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // A check on the screen waits for what it expects, since a busy runner can draw it later than a quick one.
    expect: { poll: { timeout: 3000, interval: 20 } },
  },
});
