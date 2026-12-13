import { base, ignorePatterns, strict } from '@yoshintame/ox-config/oxlint'
import { defineConfig } from 'oxlint'

export default defineConfig({
  extends: [base, strict],
  ignorePatterns,
  options: {
    typeCheck: true,
  },
  overrides: [
    {
      files: ['src/optimizer/pool.ts', 'src/optimizer/worker.ts'],
      rules: { 'unicorn/require-post-message-target-origin': 'off' },
    },
  ],
})
