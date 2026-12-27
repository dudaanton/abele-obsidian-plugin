import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('uses a long job for issued-share deletion while preserving reload observation', () => {
  const script = readFileSync('tests/e2e/syncServerDelete.e2e.test.ts', 'utf8')
  expect(script).toMatch(/if \(retainIssuer\) \{\s*await a\.longObserved\(/)
  expect(script).toContain('confirmed server deletion after page reload')
})
