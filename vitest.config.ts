import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./', import.meta.url)),
    },
  },
  test: {
    setupFiles: ['./test/no-network.setup.ts', './test/editor-teardown.setup.ts'],
    // Zadanih 5 s je premalo za testove koji pokreću podprocese, parsiraju PDF ili voze cijeli tok dok stroj
    // radi i druge stvari (mjereno: do 4,5 s bez opterećenja). Zaglavljen test i dalje pada, samo nakon 15 s.
    testTimeout: 15_000,
    exclude: ['node_modules/**', 'Lekta/**', '.codex-pr-build/**', '.worktrees/**', '.check-logs/**', '.next/**', 'dist/**'],
    // 16 GB laptop: cap local workers; CI runners use the default.
    maxWorkers: process.env.CI ? undefined : 2,
  },
})
