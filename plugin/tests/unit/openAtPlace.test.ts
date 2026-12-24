/** A book opened where it was left, when the place kept is no longer in it as it was. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { KeptPlace, openAtPlace } from '@/reader/openAtPlace'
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

it('opens as far in as it was left when the words of the place have moved', async () => {
  const view = reader({
    init: vi.fn(async () => {
      throw new DOMException('past the end', 'IndexSizeError')
    }),
  })
  expect(await openAtPlace(view, { cfi: '4', fraction: 0.42 }, () => true)).toBe('near')
  expect(view.goToFraction).toHaveBeenCalledWith(0.42)
  expect(view.init).toHaveBeenCalledOnce()
})

it('opens at the start when it cannot be opened as far in either', async () => {
  const view = reader({
    goToFraction: vi.fn(async () => {
      throw new Error('not readable')
    }),
  })
  expect(await openAtPlace(view, { cfi: '14', fraction: 0.42 }, () => true)).toBe('start')
  expect(view.init).toHaveBeenCalledWith({ lastLocation: null, showTextStart: true })
})

it('does not take a place with no measure of how far in it is for the start', async () => {
  const view = reader()
  const place = { cfi: '14', fraction: undefined as unknown as number }
  expect(await openAtPlace(view, place, () => true)).toBe('start')
  expect(view.goToFraction).not.toHaveBeenCalled()
})

it('goes nowhere else once the tab shows another book', async () => {
  const view = reader({
    init: vi.fn(async () => {
      throw new Error('closed')
    }),
  })
  await expect(openAtPlace(view, { cfi: '4', fraction: 0.42 }, () => false)).rejects.toThrow()
  expect(view.goToFraction).not.toHaveBeenCalled()
  expect(view.init).toHaveBeenCalledOnce()
})

it('keeps the place through the pages turned before it, after an opening at the start', () => {
  const kept = new KeptPlace()
  expect(kept.holds(0.1)).toBe(false)
  kept.keep({ cfi: '4', fraction: 0.42 })
  expect(kept.holds(0.1)).toBe(true)
  expect(kept.holds(0.41)).toBe(true)
  // Read up to it: from here on the book is read as ever, back pages too.
  expect(kept.holds(0.42)).toBe(false)
  expect(kept.holds(0.3)).toBe(false)
})

it('lets the place go once the person goes somewhere in the book themselves', () => {
  const kept = new KeptPlace()
  kept.keep({ cfi: '4', fraction: 0.42 })
  kept.letGo()
  expect(kept.holds(0.1)).toBe(false)
})
