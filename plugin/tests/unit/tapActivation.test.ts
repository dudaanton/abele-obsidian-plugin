import { expect, it, vi } from 'vitest'
import { tapActivation } from '@/helpers/tapActivation'

const point = { identifier: 0, clientX: 20, clientY: 20 }
function event(type: string, lists: Record<string, unknown> = {}) {
  return Object.assign(new Event(type, { cancelable: true }), lists) as TouchEvent
}

it.each(['touches', 'changedTouches'])('does not own a start missing %s', (missing) => {
  const action = vi.fn()
  const tap = tapActivation<undefined>(action)
  const lists: Record<string, unknown> = { touches: [point], changedTouches: [point] }
  delete lists[missing]
  expect(() => tap.touchstart(event('touchstart', lists))).not.toThrow()
  const end = event('touchend', { touches: [], changedTouches: [point] })
  expect(() => tap.touchend(end, undefined)).not.toThrow()
  expect(end.defaultPrevented).toBe(false)
  expect(action).not.toHaveBeenCalled()
})

it.each(['touchmove', 'touchend'])(
  'forgets an owned tap after %s with missing touch data',
  (type) => {
    for (const lists of [{}, { touches: [] }, { changedTouches: [point] }]) {
      const action = vi.fn()
      const tap = tapActivation<undefined>(action)
      tap.touchstart(event('touchstart', { touches: [point], changedTouches: [point] }))
      const incomplete = event(type, lists)
      expect(() =>
        type === 'touchmove' ? tap.touchmove(incomplete) : tap.touchend(incomplete, undefined)
      ).not.toThrow()
      expect(incomplete.defaultPrevented).toBe(false)
      const end = event('touchend', { touches: [], changedTouches: [point] })
      expect(() => tap.touchend(end, undefined)).not.toThrow()
      expect(end.defaultPrevented).toBe(false)
      expect(action).not.toHaveBeenCalled()
    }
  }
)
