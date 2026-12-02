import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // The origin's tests use vi, it and describe as globals; they are ported as they were.
    globals: true,
    include: ['test/**/*.test.ts'],
  },
})
