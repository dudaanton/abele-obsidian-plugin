/**
 * The place kept after going somewhere in a book. It starts at what was gone to, not at the top
 * of the page that showed it: laid out narrower or shorter since, the page beginning with those
 * words may end before the chapter gone to.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, expect, it } from 'vitest'
import { rangeFrom } from '@/vendor/foliate-js/progress.js'
import { tagName } from '@/vendor/foliate-js/elements.js'
import { View } from '@/vendor/foliate-js/view.js'
import { fromRange, parse, toRange } from '@/vendor/foliate-js/epubcfi.js'

const at = (id: string) => document.getElementById(id)
/** The words on screen: from the start of the first paragraph into the last one. */
const visible = (from = 'before', to = 'after') => {
  const range = document.createRange()
  range.setStart(at(from), 0)
  range.setEnd(at(to).firstChild, 5)
  return range
}

beforeEach(() => {
  document.body.innerHTML =
    '<p id="earlier">Earlier page.</p><p id="before">Top of the page.</p>' +
    '<h2 id="part">Part two</h2><p id="picture"><img id="img"/></p><a id="mark"></a>' +
    '<p id="after">Words after it.</p><p id="later">Later page.</p>'
})

it('starts at the heading gone to, and is found there again', () => {
  const place = rangeFrom(visible(), at('part'))
  expect(place.startContainer).toBe(at('part'))
  expect(place.endContainer).toBe(at('after').firstChild)
  const again = toRange(document, parse(fromRange(place)))
  expect(again.startContainer).toBe(at('part'))
  expect(again.endOffset).toBe(5)
})

it('starts at the words gone to', () => {
  const words = document.createRange()
  words.setStart(at('part').firstChild, 5)
  words.setEnd(at('part').firstChild, 8)
  const place = rangeFrom(visible(), words)
  expect([place.startContainer, place.startOffset]).toEqual([at('part').firstChild, 5])
})

it('leaves the page as it was said when it was not gone to by its words', () => {
  const page = visible()
  // How far in the chapter, and a picture, whose own box a range from inside it leaves out.
  for (const target of [0, 1, undefined, null, at('img')])
    expect(rangeFrom(page, target)).toBe(page)
})

it('starts at an empty mark while the words after it are on the page', () => {
  expect(rangeFrom(visible(), at('mark')).startContainer).toBe(at('mark'))
  const page = visible()
  page.setEnd(at('after'), 0)
  expect(rangeFrom(page, at('mark'))).toBe(page)
})

it('never reaches past the page on either side', () => {
  const page = visible()
  expect(rangeFrom(page, at('earlier'))).toBe(page)
  expect(rangeFrom(page, at('later'))).toBe(page)
  expect(rangeFrom(page, at('before'))).toBe(page)
  expect(page.startContainer).toBe(at('before'))
})

it('is said by the engine with the page a jump shows, and with no page only laid out anew', async () => {
  // The paginator's own relocation, over the page of this file instead of a drawn chapter.
  const source = readFileSync(
    resolve(__dirname, '../../src/vendor/foliate-js/paginator.js'),
    'utf8'
  )
  const cut = source.slice(
    source.indexOf('    #afterScroll(reason) {'),
    source.indexOf('    async #display(')
  )
  const relocate = new Function(`return ({ ${cut.replaceAll('#', '_')} })`)() as {
    _afterScroll(this: unknown, reason: string): void
  }
  class Renderer extends HTMLElement {
    scrolled = true
    start = 0
    viewSize = 1
    _index = 0
    _anchor: unknown = at('part')
    _getVisibleRange = () => visible()
    open() {}
    destroy() {}
    say(reason: string) {
      relocate._afterScroll.call(this, reason)
    }
  }
  customElements.define('sample-jump-renderer', Renderer)
  tagName('foliate-view')
  const view = new View()
  await view.open({
    sections: [{ id: 0, size: 100, load: () => '' }],
    rendition: { layout: 'pre-paginated' },
    fixedLayoutRenderer: 'sample-jump-renderer',
  })
  const renderer = view.renderer as unknown as Renderer
  renderer.say('navigation')
  const { cfi, placeCFI } = view.lastLocation
  expect(cfi).toBe(view.getCFI(0, visible()))
  expect(placeCFI).toBe(view.getCFI(0, rangeFrom(visible(), at('part'))))
  expect(placeCFI).not.toBe(cfi)
  renderer.say('anchor')
  expect(view.lastLocation.placeCFI).toBeUndefined()
  expect(view.lastLocation.byShare).toBeUndefined()

  // Gone to by how far in the chapter: a new layout keeps to that, on whatever words are there.
  renderer._anchor = 1
  renderer.say('navigation')
  expect(view.lastLocation.byShare).toBeUndefined()
  renderer.say('anchor')
  expect(view.lastLocation.byShare).toBe(true)
  // The start of a chapter is the same words in any layout.
  renderer._anchor = 0
  renderer.say('anchor')
  expect(view.lastLocation.byShare).toBeUndefined()
})
