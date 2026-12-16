import { expect, it } from 'vitest'
import { canvasCardBodyPoint } from '../e2e/helpers/canvasCardBodyPoint'

it('picks the visible card body when the old corner lies under canvas controls', () => {
  const stage = { left: 0, top: 0, width: 390, height: 600 }
  const node = { x: 20, y: 20, width: 200, height: 140 }
  const camera = { x: 0, y: 0, zoom: 1 }
  expect(canvasCardBodyPoint(stage, camera, node, (_x, y) => y > 60)).toEqual([120, 90])
})

it('never returns a body point outside the stage even when the hit target accepts it', () => {
  expect(
    canvasCardBodyPoint(
      { left: 0, top: 0, width: 390, height: 600 },
      { x: 0, y: 0, zoom: 1 },
      { x: -300, y: -300, width: 200, height: 140 },
      () => true
    )
  ).toBeNull()
})
