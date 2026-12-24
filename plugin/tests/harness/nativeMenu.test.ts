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

it.each([
  { reversed: false, stalled: false, starts: [650] },
  { reversed: true, stalled: false, starts: [550] },
  { reversed: false, stalled: true, starts: [650, 550] },
])(
  'reaches the target with reversed=$reversed and stalled=$stalled',
  async ({ reversed, starts }) => {
    const rows = reversed ? labels.slice(0, 2).reverse() : labels.slice(0, 2)
    let scrolled = false
    const swipeStarts: number[] = []
    const driver = vi.fn(async ([command, , y, , endY]: string[]) => {
      if (command === 'source') {
        const visible = scrolled ? [labels[2], ...rows] : rows
        return [
          windowFrame,
          ...visible.map(
            (label, index) => `Button, {{90, ${525 + index * 100}}, {250, 50}}, label: '${label}'`
          ),
        ].join('\n')
      }
      if (command === 'swipe') {
        swipeStarts.push(Number(y))
        expect(Math.abs(Number(y) - Number(endY))).toBe(100)
        scrolled = swipeStarts.length >= starts.length && starts.at(-1) === Number(y)
        return 'ok'
      }
      if (command === 'exists') return JSON.stringify({ exists: scrolled })
      expect(scrolled).toBe(true)
      return 'ok'
    })
    await tapNativeMenuItem(driver, 'Remove sample', labels, pause)
    expect(swipeStarts).toEqual(starts)
    expect(driver.mock.calls.filter(([[command]]) => command === 'tap')).toHaveLength(1)
  }
)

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
      `Native menu item "Remove sample" was not reachable after ${closes ? 1 : 5} swipes. Visible labels: Open sample, Duplicate sample | after swipe 1 (up): ${closes ? '(none)' : 'Open sample, Duplicate sample | after swipe 2 (down): Open sample, Duplicate sample'}`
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

it('does not swipe when every menu row is already visible', async () => {
  const driver = vi.fn(async ([command]: string[]) => {
    if (command === 'source') return visibleMenu.replace('900', '700')
    if (command === 'exists') return '{"exists":false}'
    throw new Error('Unexpected native input: ' + command)
  })
  await expect(tapNativeMenuItem(driver, 'Duplicate sample', labels, pause)).rejects.toThrow(
    'was not reachable after 0 swipes'
  )
})

it('taps the checked menu row', async () => {
  const driver = vi.fn(async ([command]: string[]) => {
    if (command === 'source')
      return visibleMenu.replace("label: 'Duplicate sample'", "label: 'Duplicate sample', Selected")
    return command === 'exists' ? '{"exists":true}' : '{}'
  })
  await tapNativeMenuItem(driver, 'Duplicate sample', labels, pause)
  expect(driver.mock.calls.map(([[command]]) => command)).toEqual(['source', 'exists', 'tap'])
})
