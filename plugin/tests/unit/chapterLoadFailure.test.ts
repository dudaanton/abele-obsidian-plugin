/** A chapter that cannot be loaded leaves the reader where it was, able to go on. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// The paginator's own code: the test environment has neither frames nor layout for all of it.
const source = readFileSync(resolve(__dirname, '../../src/vendor/foliate-js/paginator.js'), 'utf8')
const body = source.slice(
  source.indexOf('    async #display('),
  source.indexOf('    async goTo(target)')
)
const turning = source.slice(
  source.indexOf('    #canGoToIndex('),
  source.indexOf('    async #goTo(')
) + source.slice(source.indexOf('    #adjacentIndex('), source.indexOf('    prev(distance)'))
const engine = (over: Record<string, unknown>) =>
  Object.assign(new Function(`return ({ ${split(body)} })`)(), {
    _index: 0,
    _view: { document: null },
    scrolled: false,
    page: 4,
    pages: 5,
    _scrollToPage: vi.fn(async () => {}),
    scrollToAnchor: vi.fn(async () => {}),
    ...over,
  })
/** Class methods as the methods of an object, their private names as plain ones. */
function split(text: string): string {
  return text.replaceAll('#', '_').replace(/^ {4}\}$/gm, '    },')
}

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => vi.restoreAllMocks())

const sections = [
  {},
  {
    load: async () => {
      throw new Error('not readable')
    },
  },
]

it('stays at its chapter, back on the last page of text the turn began from', async () => {
  const paginator = engine({ sections })
  await paginator._goTo({ index: 1, anchor: () => 0 })
  expect(paginator._index).toBe(0)
  expect(paginator._scrollToPage).toHaveBeenCalledWith(3, 'anchor')
})

it('says so when there is no chapter to stay at', async () => {
  const paginator = engine({ sections, _index: -1, _view: undefined })
  await expect(paginator._goTo({ index: 1 })).rejects.toThrow('not readable')
})

/** Three chapters that open and what is between them, the paginator's own page turn over them. */
const book = (index: number, ...unreadable: number[]) => {
  const load = (i: number) => async () => {
    if (unreadable.includes(i)) throw new Error('not readable')
    return `blob:${i}`
  }
  const shown: { index: number; at: number }[] = []
  const paginator = engine({
    ...new Function('wait', `return ({ ${split(turning)} })`)(async () => {}),
    sections: Array.from({ length: 5 }, (_, i) => ({ load: load(i) })),
    _index: index,
    _scrollNext: async () => true,
    _scrollPrev: async () => true,
    hasAttribute: () => false,
    _display: async (page: { index: number; anchor: () => number }) =>
      void shown.push({ index: page.index, at: page.anchor() }),
  })
  return { paginator, shown }
}

it('turns to the next chapter that opens, past those that do not', async () => {
  const { paginator, shown } = book(0, 1, 2)
  await paginator._turnPage(1)
  expect(shown).toEqual([{ index: 3, at: 0 }])
})

it('turns back past them too, to the end of the chapter before', async () => {
  const { paginator, shown } = book(3, 1, 2)
  await paginator._turnPage(-1)
  expect(shown).toEqual([{ index: 0, at: 1 }])
})

it('stays at its chapter when none after it opens', async () => {
  const { paginator, shown } = book(3, 4)
  await paginator._turnPage(1)
  expect(shown).toEqual([])
  expect(paginator._scrollToPage).toHaveBeenCalledWith(3, 'anchor')
})

it('goes nowhere else when a chapter asked for by name does not open', async () => {
  const { paginator, shown } = book(0, 2)
  await paginator._goTo({ index: 2, anchor: () => 0 })
  expect(shown).toEqual([])
})
