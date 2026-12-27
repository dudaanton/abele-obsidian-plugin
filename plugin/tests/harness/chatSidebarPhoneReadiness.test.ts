import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('waits for the access control to receive the hit after the native menu closes', () => {
  const script = readFileSync('tests/e2e/chatSidebarPhone.e2e.test.ts', 'utf8')
  expect(script).toMatch(/hideMenus\(\)[\s\S]*until\(.access control after menu/)
})
