import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Snapshots compare plain text, whatever the terminal running the tests supports.
    env: { FORCE_COLOR: '0' },
  },
});
