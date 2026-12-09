import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/fixtures/harness/calendarTaskSetup.case.ts'],
    environment: 'node',
    runner: './tests/e2e/helpers/failFastRunner.ts',
    maxWorkers: 1,
    fileParallelism: false,
  },
})
