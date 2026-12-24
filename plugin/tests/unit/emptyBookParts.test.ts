/** A part with no page of its own, as a Kindle book may have, where parts are counted and gone to. */
import { afterEach, expect, it, vi } from 'vitest'
import type { App, TFile } from 'obsidian'
import { SectionProgress } from '@/vendor/foliate-js/progress.js'
import { openVaultBook } from '@/reader/vaultBook'
import { forgetBookTexts, loadBookText } from '@/reader/bookText'

vi.mock('@/reader/vaultBook', () => ({ openVaultBook: vi.fn() }))
afterEach(() => forgetBookTexts())

const page = (size: number, linear?: string) => ({ load: () => '', size, linear })
const empty = { linear: 'no' }
const progress = (...sections: object[]) => new SectionProgress(sections, 1500, 1600)

it('goes to the first and the last part that has a page', () => {
  const book = progress(empty, page(100), page(100), empty)
  expect(book.getSection(0)).toEqual([1, 0])
  expect(book.getSection(1)).toEqual([2, 1])
  expect(book.getSection(0.75)[0]).toBe(2)
})

it('goes to the ends of any other book as before, parts out of the reading order too', () => {
  const book = progress(page(10, 'no'), page(100), page(20, 'no'))
  expect(book.getSection(0)).toEqual([0, 0])
  expect(book.getSection(1)).toEqual([2, 1])
})

it('counts no characters in it', async () => {
  vi.mocked(openVaultBook).mockResolvedValue({
    book: { sections: [empty, page(100)] },
    destroy: () => {},
  } as unknown as Awaited<ReturnType<typeof openVaultBook>>)
  const file = { path: 'sample.azw3', basename: 'sample', extension: 'azw3', stat: { mtime: 1 } }
  const loaded = await loadBookText(
    { vault: {} } as unknown as App,
    file as unknown as TFile
  )
  expect(loaded.sections.map((s) => s.size)).toEqual([0, 100])
})
