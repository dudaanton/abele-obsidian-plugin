import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('long presses a stable hit target and looks for the result across phone surfaces', () => {
  const script = readFileSync('tests/e2e/githubBlame.e2e.test.ts', 'utf8')
  expect(script).toContain('button.ownerDocument.elementFromPoint(x, y)')
  expect(script).toContain('const pages = window.__e2eHost?.surfaces ?? document')
})
