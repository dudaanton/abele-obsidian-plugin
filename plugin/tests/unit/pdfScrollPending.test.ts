import { afterEach, expect, it, vi } from 'vitest'
import { definePdfScroll, PDF_SCROLL_TAG, type PdfScroll } from '@/reader/pdfScroll'
import { deferred } from '../helpers/deferred'

afterEach(() => vi.restoreAllMocks())

it('discards a page load that completes after scrolling beyond its retention area', async () => {
  const attach = HTMLElement.prototype.attachShadow
  vi.spyOn(HTMLElement.prototype, 'attachShadow').mockImplementation(function (options) {
    return attach.call(this, { ...options, mode: 'open' })
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(624)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () {
    return parseFloat(this.style.height) || 800
  })
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function () {
    return this.classList.contains('slot')
      ? [...this.parentElement!.children].indexOf(this) * 812
      : 0
  })
  const pending = deferred<{ src: string; onUnload: () => void }>()
  const released = vi.fn()
  definePdfScroll(window)
  const renderer = document.createElement(PDF_SCROLL_TAG) as PdfScroll
  document.body.append(renderer)
  try {
    renderer.open({
      sections: Array.from({ length: 20 }, () => ({ load: () => pending.promise })),
      pageSize: async () => ({ width: 600, height: 800 }),
    })
    await vi.waitFor(() =>
      expect(renderer.shadowRoot!.querySelector('.slot')?.getAttribute('style')).toContain('height')
    )
    await renderer.goTo({ index: 12 })
    pending.resolve({ src: 'about:blank', onUnload: released })
    await vi.waitFor(() => expect(released).toHaveBeenCalled())
    // A late completion must not resurrect frames behind the reading position.
    expect(renderer.shadowRoot!.querySelector('.slot:first-child iframe')).toBeNull()
  } finally {
    renderer.destroy()
    renderer.remove()
  }
})
