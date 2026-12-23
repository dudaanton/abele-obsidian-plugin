import { expect, it, vi } from 'vitest'
import { tapNativeMenuItem } from '../e2e/helpers/nativeMenu'

const windowFrame = 'Window (Main), {{0, 0}, {393, 852}}'
const visibleMenu = [
  windowFrame,
  "Button, {{90, 600}, {250, 50}}, label: 'Open sample'",
  "Button, {{90, 650}, {250, 50}}, label: 'Duplicate sample'",
  "Button, {{90, 900}, {250, 50}}, label: 'Remove sample'",
].join('\n')
const labels = ['Open sample', 'Duplicate sample', 'Remove sample']
const pause = async () => {}

it.each([true, false])(
  'reports visible labels when a swipe closes the menu: %s',
  async (closes) => {
    let swipes = 0
    const driver = vi.fn(async ([command]: string[]) => {
      if (command === 'source') return closes && swipes ? windowFrame : visibleMenu
      if (command === 'swipe') {
        swipes++
        return 'ok'
      }
      throw new Error('Unexpected native input: ' + command)
    })
    await expect(tapNativeMenuItem(driver, 'Remove sample', labels, pause)).rejects.toThrow(
      `Native menu item "Remove sample" was not reachable after ${closes ? 1 : 5} swipes. Visible labels: Open sample, Duplicate sample`
    )
    expect(swipes).toBe(closes ? 1 : 5)
  }
)

it('reports a failed native tap without attempting another gesture', async () => {
  const driver = vi.fn(async ([command]: string[]) => {
    if (command === 'source') return visibleMenu
    if (command === 'exists') return '{"exists":true}'
    throw new Error('element not found')
  })
  await expect(tapNativeMenuItem(driver, 'Duplicate sample', labels, pause)).rejects.toThrow(
    /Native menu tap failed for "Duplicate sample". Visible labels: Open sample, Duplicate sample/
  )
  expect(driver.mock.calls.map(([[command]]) => command)).toEqual(['source', 'exists', 'tap'])
})
