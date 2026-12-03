import { describe, expect, it, vi } from 'vitest'
import { Overlayer } from '@/vendor/foliate-js/overlayer.js'

describe('Overlayer', () => {
  it('redraws and removes marks backed by an empty document range', () => {
    const overlayer = new Overlayer() as unknown as {
      element: SVGElement
      add: (key: string, range: Range, draw: () => SVGElement) => void
      redraw: () => void
      remove: (key: string) => void
    }
    const range = document.createRange()
    const draw = vi.fn(() => document.createElementNS('http://www.w3.org/2000/svg', 'g'))

    overlayer.add('vocabulary', range, draw)
    expect(overlayer.element.children).toHaveLength(1)

    overlayer.redraw()
    expect(draw).toHaveBeenCalledTimes(2)
    expect(overlayer.element.children).toHaveLength(1)

    overlayer.remove('vocabulary')
    expect(overlayer.element.children).toHaveLength(0)
  })
})
