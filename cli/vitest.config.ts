import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Snapshots compare plain text, whatever the terminal running the tests supports.
    env: { FORCE_COLOR: '0' },
    // A check on the screen waits for what it expects, since a busy runner can draw it later than a quick one.
    expect: { poll: { timeout: 3000, interval: 20 } },
  },
});
