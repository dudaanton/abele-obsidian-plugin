import { describe, expect, it } from 'vitest'
import { discussionMark, drawBoxes } from '@/reader/marks'

describe('book discussion glyph clearance', () => {
  it('places the SVG bubble outside the text column', () => {
    const p = document.createElement('p')
    p.textContent = 'Sample words'
    document.body.append(p)
    const rect = new DOMRect(20, 40, 100, 24)
    p.getClientRects = () => [new DOMRect(20, 20, 280, 100)] as unknown as DOMRectList
    const range = document.createRange()
    range.selectNodeContents(p)
    const mark = discussionMark(true, undefined, range)([rect])
    expect(mark.querySelector('path')?.getAttribute('transform')).toBe(
      'translate(302 40) scale(1.4)'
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

  it('uses text extents when the text layer includes the page margin', () => {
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
      'translate(302 40) scale(1.4)'
    )
    layer.remove()
  })
})
