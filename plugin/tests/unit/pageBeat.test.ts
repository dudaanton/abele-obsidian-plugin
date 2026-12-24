import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installPageBeat } from '../e2e/helpers/pageBeat'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

// The page gets the function as text: prove the text works on its own.
const install = new Function(`return (${installPageBeat.toString()})`)() as typeof installPageBeat

/** The main thread held: the clock moves on and no timer fires. */
const hold = (ms: number) => vi.setSystemTime(Date.now() + ms)

it('says nothing was held while the page keeps beating, however long the call took', () => {
  const beat = install(globalThis)
  const asked = Date.now()
  vi.advanceTimersByTime(5000)
  expect(beat.longest(asked)).toBeLessThanOrEqual(50)
  beat.stop()
})

it('reports a page held during the call, before and after its timer has caught up', () => {
  const beat = install(globalThis)
  vi.advanceTimersByTime(200)
  const asked = Date.now()
  hold(1500)
  expect(beat.longest(asked)).toBeGreaterThanOrEqual(1500)
  vi.advanceTimersByTime(200)
  expect(beat.longest(asked)).toBeGreaterThanOrEqual(1500)
  beat.stop()
})

it('counts only the part of a hold that falls inside the call', () => {
  const beat = install(globalThis)
  vi.advanceTimersByTime(200)
  hold(1000)
  const asked = Date.now()
  hold(300)
  vi.advanceTimersByTime(100)
  expect(beat.longest(asked)).toBeLessThan(1000)
  expect(beat.longest(asked)).toBeGreaterThanOrEqual(300)
  beat.stop()
  expect(vi.getTimerCount()).toBe(0)
})
