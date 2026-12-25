import { expect, it, vi } from 'vitest'
import { isClippedFoldedExtra } from '../e2e/helpers/foldedExtraVisibility'

it('ignores only whole folded extras on a clipped line', () => {
  const preview = document.body.appendChild(document.createElement('span'))
  preview.className = 'abele-tool-preview'
  preview.style.overflowY = 'clip'
  const extra = preview.appendChild(document.createElement('span'))
  extra.className = 'abele-tool-preview__folder'
  vi.spyOn(preview, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 20))
  const bounds = vi.spyOn(extra, 'getBoundingClientRect')
  bounds.mockReturnValue(new DOMRect(0, 21, 1000, 20))
  try {
    expect(isClippedFoldedExtra(extra)).toBe(true)
    bounds.mockReturnValue(new DOMRect(0, 19, 1000, 20))
    expect(isClippedFoldedExtra(extra)).toBe(false)
    bounds.mockReturnValue(new DOMRect(0, 21, 1000, 20))
    extra.className = 'abele-tool-preview__main'
    expect(isClippedFoldedExtra(extra)).toBe(false)
    extra.className = 'abele-tool-preview__detail'
    preview.style.overflowY = 'visible'
    expect(isClippedFoldedExtra(extra)).toBe(false)
  } finally {
    preview.remove()
  }
})
