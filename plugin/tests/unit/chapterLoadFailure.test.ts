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
