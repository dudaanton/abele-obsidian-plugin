/** Going somewhere in a book while a page is still turning (`vendor/foliate-js/paginator.js`). */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

interface Pages {
  turn(dir: number): Promise<void>
  goTo(target: { index: number }): Promise<void>
}

/** The paginator's own turn and navigation, over a page counter instead of a drawn chapter. */
function pages(onTurned: (engine: Pages) => void = () => {}) {
  const source = readFileSync(
    resolve(__dirname, '../../src/vendor/foliate-js/paginator.js'),
    'utf8'
  )
  const cut = (from: string, to: string) =>
    source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)))
  const body =
    cut('    async goTo(target) {', '    #scrollPrev(') +
    ',' +
    cut('    async #turnPage(', '    prev(distance)').trimEnd()
  const engine = new Function(
    'wait',
    `return ({ ${body.replaceAll('#', '_').replace('async _turnPage', 'async turn').replace('this._turnPage', 'this.turn')} })`
  )((ms: number) => new Promise((done) => setTimeout(done, ms))) as Pages
  const shown: number[] = []
  Object.assign(engine, {
    _locked: false,
    _settling: null,
    _turning: null,
    // The page's place is said while the turn still holds the lock, as the real engine does.
    _scrollNext: async () => {
      onTurned(engine)
      return false
    },
    hasAttribute: () => false,
    _canGoToIndex: () => true,
    _goTo: async ({ index }: { index: number }) => {
      shown.push(index)
    },
  })
  return { engine, shown }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('goes to a chapter picked while a page is turning, once the turn is over', async () => {
  const { engine, shown } = pages()
  void engine.turn(1)
  let arrived = false
  void engine.goTo({ index: 4 }).then(() => (arrived = true))
  await vi.advanceTimersByTimeAsync(50)
  expect(shown).toEqual([])
  expect(arrived).toBe(false)
  await vi.advanceTimersByTimeAsync(100)
  expect(shown).toEqual([4])
  expect(arrived).toBe(true)
})

it('goes where the page turned asks to go as it lands', async () => {
  // What an open book does when the first page turned after a pause finds a newer remote place.
  const { engine, shown } = pages((e) => void e.goTo({ index: 2 }))
  void engine.turn(1)
  await vi.advanceTimersByTimeAsync(200)
  expect(shown).toEqual([2])
})

it('goes at once when no page is turning', async () => {
  const { engine, shown } = pages()
  await engine.goTo({ index: 1 })
  expect(shown).toEqual([1])
})
