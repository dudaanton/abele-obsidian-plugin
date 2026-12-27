import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('uses the same phone surfaces for the initial modal inventory and approval lookup', () => {
  const script = readFileSync('tests/e2e/rememberKeyApproval.e2e.test.ts', 'utf8')
  expect(script).toContain(`const existing = new Set(pages.querySelectorAll('.modal.abele-modal'))`)
  expect(script).toContain(`const active = () => [...pages.querySelectorAll('.modal.abele-modal')]`)
})
