import { expect, it } from 'vitest'
import { phoneVisibleSwipe } from '../e2e/helpers/phoneVisibleSwipe'

it('keeps both swipe points above the software keyboard', () => {
  const points = phoneVisibleSwipe(926, { offsetTop: 0, height: 510 }, 0)
  expect(points).toEqual({ startY: 255, endY: 80 })
  expect(points.startY).toBeLessThan(510)
})

it('uses the smaller CSS keyboard boundary when viewport geometry has not shrunk', () => {
  expect(phoneVisibleSwipe(926, { offsetTop: 0, height: 926 }, 300)).toEqual({
    startY: 313,
    endY: 80,
  })
})

it('keeps a swipe away from the lower edge even if the keyboard overlays a full-height viewport', () => {
  expect(phoneVisibleSwipe(926, { offsetTop: 0, height: 926 }, 0)).toEqual({
    startY: 463,
    endY: 80,
  })
})
