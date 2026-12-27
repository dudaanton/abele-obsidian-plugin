import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('records the active Canvas acceptance step before waiting for the export menu', () => {
  const script = readFileSync('tests/e2e/canvasAcceptance.e2e.test.ts', 'utf8')
  expect(script).toMatch(/step\(.open export menu.\)\s+const choosePng = await openMenu\(/)
  expect(script).toContain('elapsedMs: performance.now() - stepStarted')
})
