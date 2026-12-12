import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('keeps queued reload setup outside the status rendering deadline', () => {
  const source = readFileSync('tests/e2e/vueBlocks.e2e.test.ts', 'utf8')
  const status = source.slice(source.indexOf("describe('the sync item"))
  expect(status.slice(0, status.indexOf("  it('draws"))).toContain('beforeAll(')
  expect(status.slice(status.indexOf("  it('draws"))).not.toContain('reloadApp(')
})

it('opens the relation fixture through the empty-workspace-safe tab helper', () => {
  const source = readFileSync('tests/e2e/relationUpdates.e2e.test.ts', 'utf8')
  expect(source).toContain('(${createFixtureTab.toString()})(app.workspace)')
  expect(source).not.toContain("app.workspace.getLeaf('tab')")
})
