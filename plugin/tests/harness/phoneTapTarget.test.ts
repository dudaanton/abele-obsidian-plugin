import { expect, it } from 'vitest'
import { phoneTapTarget } from '../e2e/helpers/phoneTapTarget'

it('finds an exposed part of a drawing when a control covers its center', async () => {
  const drawing = document.createElement('div')
  const button = document.createElement('button')
  drawing.append(button)
  document.body.append(drawing)
  drawing.scrollIntoView = () => {}
  drawing.getBoundingClientRect = () => new DOMRect(80, 120, 200, 200)
  const original = document.elementFromPoint
  document.elementFromPoint = (_x, y) => (y >= 200 && y <= 240 ? button : drawing)
  try {
    const point = await phoneTapTarget(
      () => drawing,
      async () => {},
      1000,
      48
    )
    expect(point).toEqual({ x: 180, y: 170 })
  } finally {
    document.elementFromPoint = original
    drawing.remove()
  }
})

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
