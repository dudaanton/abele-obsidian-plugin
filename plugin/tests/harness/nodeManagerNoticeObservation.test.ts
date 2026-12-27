import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('reads the approval containing the command it waited for', () => {
  const script = readFileSync('tests/e2e/nodeManagerNotices.e2e.test.ts', 'utf8')
  expect(script).toContain("command?.closest('.abele-tool-approval')")
})
