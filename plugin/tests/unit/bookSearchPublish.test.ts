/** A book's search as its results come in (`src/reader/BookReading.ts`): steady work per page. */
import { afterEach, expect, it, vi } from 'vitest'
import { reactive, watch } from 'vue'
import { BookReading } from '@/reader/BookReading'
import { emptyBookModel, type SearchGroup } from '@/reader/model'

vi.mock('@/reader/marks', () => ({ BookMarks: class {} }))
vi.mock('@/reader/readAloud', () => ({ ReadAloud: class {} }))
afterEach(() => vi.useRealTimers())

const PAGES = 500

function start(pause: (page: number) => Promise<void> = async () => {}) {
  const pdf = {
    pageEvents: new EventTarget(),
    async *searchPages(_query: string, cancelled: () => boolean) {
      for (let index = 0; index < PAGES; index++) {
        if (cancelled()) return
        await pause(index)
        const excerpt = { pre: '', match: 'word', post: '' }
        yield { index, items: [0, 1].map((occurrence) => ({ occurrence, excerpt })) }
        yield { progress: (index + 1) / PAGES }
      }
    },
  }
  const model = reactive(emptyBookModel())
  const engine = {
    getCFI: (index: number) => `page-${index}`,
    renderer: { getContents: () => [] as unknown[], addEventListener: vi.fn() },
  }
  const reading = new BookReading(
    {} as never,
    { path: 'sample.pdf' } as never,
    engine as never,
    model,
    document.body,
    pdf as never,
    () => ({ key: 'sample', title: 'Sample', author: '' })
  )
  return { reading, model }
}

it('adds what each page has to the results, the earlier ones left as they were', async () => {
  vi.useFakeTimers()
  const { reading, model } = start(async (page) => {
    if (page % 50 === 0) await vi.advanceTimersByTimeAsync(100)
  })
  const seen: SearchGroup[][] = []
  const stop = watch(
    () => model.search.groups.length,
    () => seen.push([...model.search.groups]),
    { flush: 'sync' }
  )
  await reading.search('word')
  stop()
  expect(model.search.groups).toHaveLength(PAGES)
  expect(model.search.count).toBe(PAGES * 2)
  expect(model.search.running).toBe(false)
  // Shown as they come, but not once a page.
  const published = seen.filter((g, i) => g.length && g.length !== seen[i - 1]?.length)
  expect(published.length).toBeGreaterThan(5)
  expect(published.length).toBeLessThan(20)
  expect(published.every((g) => g.every((group, i) => group === model.search.groups[i]))).toBe(true)
})

it('leaves nothing of a search stopped halfway to turn up in the next', async () => {
  vi.useFakeTimers()
  const { reading, model } = start(async (page) => {
    if (page === 10) reading.stopSearch()
  })
  await reading.search('word')
  await vi.advanceTimersByTimeAsync(1000)
  expect(model.search.groups).toEqual([])
  expect(model.search.count).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})
