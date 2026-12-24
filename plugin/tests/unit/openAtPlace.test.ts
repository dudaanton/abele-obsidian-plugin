/** A book opened where it was left, when the place kept is no longer in it as it was. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openAtPlace } from '@/reader/openAtPlace'
import type { View as FoliateView } from '@/vendor/foliate-js/view.js'

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => vi.restoreAllMocks())

const reader = (over: Record<string, unknown> = {}) => {
  const view = {
    isFixedLayout: false,
    book: { sections: Array.from({ length: 10 }, () => ({})) },
    resolveNavigation: (cfi: string) => ({ index: Number(cfi) }),
    init: vi.fn(async (_: { lastLocation?: string | null }) => {}),
    goToFraction: vi.fn(async (_: number) => {}),
    ...over,
  }
  return view as typeof view & FoliateView
}

it('opens at the place itself when the book has it', async () => {
  const view = reader()
  expect(await openAtPlace(view, { cfi: '4', fraction: 0.5 }, () => true)).toBe('place')
  expect(view.init).toHaveBeenCalledWith({ lastLocation: '4', showTextStart: true })
  expect(view.goToFraction).not.toHaveBeenCalled()
})

it('opens a book never read at its start', async () => {
  const view = reader()
  expect(await openAtPlace(view, null, () => true)).toBe('start')
  expect(view.init).toHaveBeenCalledWith({ lastLocation: null, showTextStart: true })
})

it('opens a comic as far in as it was left when it has fewer pages than the place counts', async () => {
  const view = reader({ isFixedLayout: true })
  // Page 5 of 10 was left; how far in it was is counted to the end of the page.
  expect(await openAtPlace(view, { cfi: '14', fraction: 0.501 }, () => true)).toBe('near')
  expect(view.init).not.toHaveBeenCalled()
  const asked = view.goToFraction.mock.calls[0][0]
  expect(Math.floor(asked * 10)).toBe(4)
})

it('takes a place that cannot be read for one the book does not have', async () => {
  const view = reader({ resolveNavigation: () => undefined })
  expect(await openAtPlace(view, { cfi: 'garbled', fraction: 0.3 }, () => true)).toBe('near')
  expect(view.goToFraction).toHaveBeenCalledWith(0.3)
})
