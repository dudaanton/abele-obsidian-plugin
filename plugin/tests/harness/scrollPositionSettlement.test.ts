import { expect, it } from 'vitest'
import { settleScrollPosition } from '../e2e/helpers/scrollCompletion'

it.each([
  [90, 'distance', 374],
  [Infinity, 'quiet', 249],
  [300, 'quiet', 249],
])('settles a three-step gesture with its last step at %s ms', async (arrival, reason, moved) => {
  let now = 0
  const result = await settleScrollPosition(
    0,
    { top: 3224.5, moved: 249 },
    () => ({ top: now >= arrival ? 3099.5 : 3224.5, moved: now >= arrival ? 374 : 249 }),
    (sample) => sample.moved >= 373.8,
    () => now,
    async (ms) => {
      now += ms
    }
  )
  expect(result.reason).toBe(reason)
  expect(result.sample.moved).toBe(moved)
  if (reason === 'quiet') expect(result.elapsedMs).toBe(250)
  else expect(result.elapsedMs).toBeGreaterThanOrEqual(90)
})
