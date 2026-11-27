import { expect, it } from 'vitest'
import { topTouchTravel } from '../e2e/helpers/topTouchTravel'

it('ends a long touch near the virtual page edge before the next page loads', () => {
  expect(topTouchTravel(1309.5, 3372)).toBeCloseTo(1059.5)
  expect(topTouchTravel(20839.5, 3372)).toBe(3372)
  expect(topTouchTravel(180, 3372)).toBe(80)
})
