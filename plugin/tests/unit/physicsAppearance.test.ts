import { expect, it } from 'vitest'
import { traceField } from '@/scene3d/fields'
import { buildScene } from '@/scene3d/geometry'

it('traces right up to a frame crossed partway through an integration step', () => {
  const path = traceField(
    () => [1, 0, 0],
    [0, 0, 0],
    0.3,
    10,
    ([x]) => x <= 1
  )
  expect(path.at(-1)?.[0]).toBeCloseTo(1, 8)
})

it('keeps object ranges and caps the number of surface grid lines', () => {
  const scene = buildScene({
    objects: [
      { type: 'surface', z: '0', samples: [71, 71] },
      {
        type: 'wire',
        points: [
          [0, 0, 0],
          [1, 0, 0],
        ],
        color: '#334455',
      },
    ],
  })
  expect(scene.objects).toHaveLength(2)
  expect(scene.objects[0].lineEnd).toBeLessThanOrEqual(21 * 70 * 2 * 6)
  expect(scene.objects[1].color).toBe('#334455')
})

it('adds rounded endpoints without turning fitted bounds into labels', async () => {
  const { roundSceneTicks } = await import('@/scene3d/appearance')
  expect(roundSceneTicks(-3, 3)).toEqual([-3, -2, 0, 2, 3])
  expect(roundSceneTicks(-1.76, 1.229)).not.toContain(1.229)
  expect(roundSceneTicks(-1.76, 1.229)).not.toContain(-1.76)
})

it('does not present a step-budget truncation as a field-line endpoint', () => {
  expect(
    traceField(
      () => [1, 0, 0],
      [0, 0, 0],
      0.1,
      3,
      ([x]) => x <= 1
    )
  ).toEqual([])
})
