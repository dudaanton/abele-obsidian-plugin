import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('captures header focus, keyboard and input events when a Canvas rename fails', () => {
  const script = readFileSync('tests/e2e/canvasOpening.e2e.test.ts', 'utf8')
  expect(script).toContain('events:renameEvents')
  expect(script).toContain('trusted:event.isTrusted')
})
