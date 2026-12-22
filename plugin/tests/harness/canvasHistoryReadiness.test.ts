import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

it('waits for the leaf to finish recording history before going back from Edit', async () => {
  const source = readFileSync('tests/e2e/canvasOpening.e2e.test.ts', 'utf8')
  const start = source.indexOf("      let phase = 'edit'")
  const end = source.indexOf('      await leaf.history.back()', start)
  expect(start).toBeGreaterThan(0)
  expect(end).toBeGreaterThan(start)

  const leaf = {
    working: false,
    view: {
      getViewType: () => 'abele-canvas-image',
      containerEl: {
        querySelector: () => ({
          closest: () => ({
            click() {
              leaf.working = true
              leaf.view.getViewType = () => 'abele-canvas'
            },
          }),
        }),
      },
    },
    history: { back: vi.fn(() => expect(leaf.working).toBe(false)) },
  }
  const wait = async () => {
    leaf.working = false
  }
  await new Function(
    'leaf',
    'wait',
    `return (async () => { ${source.slice(start, end)} await leaf.history.back() })()`
  )(leaf, wait)
  expect(leaf.history.back).toHaveBeenCalledTimes(1)
})
