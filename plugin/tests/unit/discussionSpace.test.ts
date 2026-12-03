import { afterEach, describe, expect, it, vi } from 'vitest'
import { DiscussionSpaces, DISCUSSION_SPACE } from '@/reader/discussionSpace'
import { fromRange, parse, toRange } from '@/vendor/foliate-js/epubcfi.js'
import { Overlayer } from '@/vendor/foliate-js/overlayer.js'

const spaces = new DiscussionSpaces()
afterEach(() => {
  spaces.destroy()
  document.body.replaceChildren()
})

function passage() {
  const p = document.createElement('p')
  p.textContent = 'Early birds cross the quiet garden.'
  document.body.append(p)
  const range = document.createRange()
  range.setStart(p.firstChild!, 6)
  range.setEnd(p.firstChild!, 11)
  return { p, range }
}

describe('discussion inline space', () => {
  it('reserves the complete marker width in a nonbreaking group with the anchor word', () => {
    const { p, range } = passage()
    const click = vi.fn()
    spaces.reserve('sample', range, click)
    const word = p.querySelector<HTMLElement>('[data-abele-reader-word]')!
    const space = word.querySelector<HTMLElement>('[data-abele-reader-space]')!
    expect(word.style.whiteSpace).toBe('nowrap')
    expect(word.textContent).toBe('birds')
    expect(space.style.display).toBe('inline-block')
    expect(space.style.width).toBe(`${DISCUSSION_SPACE}px`)
    expect(space.textContent).toBe('')
    expect(p.textContent).toBe('Early birds cross the quiet garden.')
    expect(range.toString()).toBe('birds')
    space.click()
    expect(click).toHaveBeenCalledOnce()
  })

  it('keeps old and new CFIs stable through insertion, repeated rendering and removal', () => {
    const { p, range } = passage()
    const cfi = fromRange(range)
    const after = document.createRange()
    after.setStart(p.firstChild!, 22)
    after.setEnd(p.firstChild!, 27)
    const afterCfi = fromRange(after)
    expect(spaces.reserve('sample', range, () => {})).toBe(true)
    expect(fromRange(range)).toBe(cfi)
    expect(toRange(document, parse(cfi)).toString()).toBe('birds')
    expect(toRange(document, parse(afterCfi)).toString()).toBe('quiet')
    expect(spaces.reserve('sample', range, () => {})).toBe(false)
    expect(p.querySelectorAll('[data-abele-reader-space]')).toHaveLength(1)
    spaces.remove('sample', range)
    expect(p.querySelector('[data-abele-reader-word]')).toBeNull()
    expect(range.toString()).toBe('birds')
    expect(fromRange(range)).toBe(cfi)
    expect(toRange(document, parse(afterCfi)).toString()).toBe('quiet')
  })

  it('preserves existing overlay ranges when another discussion splits their text node', () => {
    const { p, range } = passage()
    const other = document.createRange()
    other.setStart(p.firstChild!, 22)
    other.setEnd(p.firstChild!, 27)
    const overlay = new Overlayer() as unknown as {
      add: (key: string, range: Range, draw: () => SVGElement) => void
      redraw: () => void
    }
    const draw = vi.fn(() => document.createElementNS('http://www.w3.org/2000/svg', 'g'))
    overlay.add('other', other, draw)
    spaces.reserve('sample', range, () => {})
    overlay.redraw()
    expect(other.toString()).toBe('quiet')
    spaces.remove('sample')
    overlay.redraw()
    expect(other.toString()).toBe('quiet')
    expect(draw).toHaveBeenCalledTimes(3)
  })
})
