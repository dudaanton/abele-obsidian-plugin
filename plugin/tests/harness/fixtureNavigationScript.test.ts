// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { settleFixtureNavigation } from '../e2e/helpers/fixtureNavigation'

it('observes clicked navigation from the live workspace without a page module loader', async () => {
  const source = readFileSync('tests/e2e/syncExternalFiles.e2e.test.ts', 'utf8')
  const template = source.match(/`await \(\$\{settleFixtureNavigation.toString\(\)\}[\s\S]*?`/)?.[0]
  expect(template).toBeTruthy()
  const script = new Function('settleFixtureNavigation', 'embed', 'card', `return ${template}`)(
    settleFixtureNavigation,
    '.sample-embed',
    '.sample-card'
  )
  const prototype = { setViewState: vi.fn(async () => {}) }
  const leaf = Object.create(prototype) as typeof prototype
  const clickSelector = vi.fn(() => {
    void leaf.setViewState()
  })
  await new Function(
    'app',
    'clickSelector',
    'poll',
    'document',
    `return (async () => { ${script} })()`
  )(
    { workspace: { activeLeaf: leaf } },
    clickSelector,
    async (ready: () => unknown) => expect(ready()).toBeTruthy(),
    { querySelector: () => ({}) }
  )
  expect(clickSelector).toHaveBeenCalledOnce()
  expect(prototype.setViewState).toHaveBeenCalledOnce()
  expect(Object.hasOwn(leaf, 'setViewState')).toBe(false)
})
