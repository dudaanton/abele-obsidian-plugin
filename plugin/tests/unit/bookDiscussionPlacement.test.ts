import { describe, expect, it, vi } from 'vitest'
import { discussionMark, drawBoxes } from '@/reader/marks'

describe('book discussion glyph clearance', () => {
  it('places the bubble after the final glyph even when a selection includes trailing spaces', () => {
    const p = document.createElement('p')
    p.textContent = 'Early birds   cross'
    document.body.append(p)
    const range = document.createRange()
    range.setStart(p.firstChild!, 6)
    range.setEnd(p.firstChild!, 14)
    const spy = vi
      .spyOn(Object.getPrototypeOf(range), 'getClientRects')
      .mockImplementation(function (this: Range) {
        return this.toString() === 'birds' ? [new DOMRect(80, 40, 40, 24)] : []
      })
    try {
      const mark = discussionMark(true, undefined, range)([new DOMRect(80, 40, 100, 24)])
      expect(mark.querySelector('path')?.getAttribute('transform')).toBe(
        'translate(122 40) scale(1.4)'
      )
    } finally {
      spy.mockRestore()
      p.remove()
    }
  })

  it('places the SVG bubble immediately after its anchor', () => {
    const p = document.createElement('p')
    p.textContent = 'Sample words'
    document.body.append(p)
    const rect = new DOMRect(20, 40, 100, 24)
    p.getClientRects = () => [new DOMRect(20, 20, 280, 100)] as unknown as DOMRectList
    const range = document.createRange()
    range.selectNodeContents(p)
    const mark = discussionMark(true, undefined, range)([rect])
    expect(mark.querySelector('path')?.getAttribute('transform')).toBe(
      'translate(122 40) scale(1.4)'
    )
    p.remove()
  })

  it('uses the same clearance for fixed pages', () => {
    const p = document.createElement('p')
    p.textContent = 'Sample words'
    document.body.append(p)
    p.getClientRects = () => [new DOMRect(20, 20, 280, 100)] as unknown as DOMRectList
    const range = document.createRange()
    range.selectNodeContents(p)
    range.getClientRects = () => [new DOMRect(20, 40, 100, 24)] as unknown as DOMRectList
    drawBoxes(document, 'sample-marks', [{ range, color: 'purple', discussion: 'under' }])
    expect(document.querySelector<SVGElement>('.sample-marks__bubble')?.style.left).toBe('302px')
    document.querySelector('.sample-marks')?.remove()
    p.remove()
  })

  it('keeps a flowing marker at its anchor even inside a wide text layer', () => {
    const layer = document.createElement('div')
    layer.textContent = 'Sample words'
    document.body.append(layer)
    layer.getClientRects = () => [new DOMRect(0, 0, 600, 800)] as unknown as DOMRectList
    const range = document.createRange()
    range.selectNodeContents(layer)
    const line = document.createRange()
    line.getClientRects = () => [new DOMRect(20, 40, 280, 24)] as unknown as DOMRectList
    range.cloneRange = () => line
    const mark = discussionMark(true, undefined, range)([new DOMRect(20, 40, 100, 24)])
    expect(mark.querySelector('path')?.getAttribute('transform')).toBe(
      'translate(122 40) scale(1.4)'
    )
    layer.remove()
  })
})
