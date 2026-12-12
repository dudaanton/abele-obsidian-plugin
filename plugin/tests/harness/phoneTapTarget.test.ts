import { expect, it } from 'vitest'
import { phoneTapTarget } from '../e2e/helpers/phoneTapTarget'

it('remeasures through keyboard reflow and waits for an uncovered live control', async () => {
  const el = document.createElement('input')
  document.body.append(el)
  let ticks = 0
  el.scrollIntoView = () => {}
  el.getBoundingClientRect = () =>
    ({
      left: 10,
      top: ticks < 4 ? 700 : 100,
      width: 20,
      height: 20,
      bottom: ticks < 4 ? 720 : 120,
    }) as DOMRect
  const original = document.elementFromPoint
  document.elementFromPoint = () => (ticks < 7 ? document.body : el)
  try {
    const result = await phoneTapTarget(
      () => el,
      async () => {
        ticks++
      }
    )
    expect(result).toEqual({ x: 20, y: 110 })
    expect(ticks).toBeGreaterThanOrEqual(13)
  } finally {
    document.elementFromPoint = original
    el.remove()
  }
})
