import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./', import.meta.url)),
    },
  },
  test: {
    setupFiles: ['./test/no-network.setup.ts'],
    exclude: ['node_modules/**', 'Lekta/**', '.codex-pr-build/**', '.worktrees/**', '.check-logs/**', '.next/**', 'dist/**'],
    // 16 GB laptop: cap local workers; CI runners use the default.
    maxWorkers: process.env.CI ? undefined : 2,
  },
})
