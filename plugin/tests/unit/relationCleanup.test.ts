import { afterEach, expect, it, vi } from 'vitest'
import { waitForRelationCleanup } from '../e2e/helpers/relationCleanup'

const restored = () => ({
  activeLeaf: 'original',
  expectedActive: 'original',
  panesRestored: true,
  tabsRestored: true,
  drawersRestored: true,
  keyboardRestored: true,
  fixtureRemoved: true,
})
afterEach(() => vi.useRealTimers())

it('waits for delayed drawer restoration and fixture removal without repeating actions', async () => {
  vi.useFakeTimers()
  const state = { ...restored(), drawersRestored: false, fixtureRemoved: false }
  const result = waitForRelationCleanup(() => ({ ...state }))
  let done = false
  void result.then(() => {
    done = true
  })
  await vi.advanceTimersByTimeAsync(100)
  expect(done).toBe(false)
  state.fixtureRemoved = true
  await vi.advanceTimersByTimeAsync(100)
  expect(done).toBe(false)
  state.drawersRestored = true
  await vi.advanceTimersByTimeAsync(100)
  expect(await result).toEqual(restored())
})

it('reports every cleanup flag when restoration never completes', async () => {
  vi.useFakeTimers()
  const state = { ...restored(), keyboardRestored: false }
  const result = expect(waitForRelationCleanup(() => state, 100)).rejects.toThrow(
    JSON.stringify(state)
  )
  await vi.advanceTimersByTimeAsync(100)
  await result
})

it('does not accept a transient restored snapshot or the wrong active leaf', async () => {
  vi.useFakeTimers()
  const state = restored()
  const result = waitForRelationCleanup(() => ({ ...state }))
  let done = false
  void result.then(() => {
    done = true
  })
  state.activeLeaf = 'scratch'
  await vi.advanceTimersByTimeAsync(100)
  expect(done).toBe(false)
  state.activeLeaf = state.expectedActive
  await vi.advanceTimersByTimeAsync(100)
  expect(await result).toEqual(restored())
})
