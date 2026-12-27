import { expect, it, vi } from 'vitest'
import { normalizeImageImport } from '@/media/imageImport'

it('uses the opaque original decode when the resized bitmap introduces transparent pixels', async () => {
  vi.stubGlobal('createEl', (tag: string) => document.createElement(tag))
  const bitmap = { close: vi.fn() }
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 48
      naturalHeight = 32
      onload?: () => void
      set src(_value: string) {
        this.onload?.()
      }
    }
  )
  let lastImage: unknown
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    clearRect: vi.fn(),
    drawImage: (image: unknown) => {
      lastImage = image
    },
    getImageData: () => ({
      data: new Uint8ClampedArray([0, 0, 0, lastImage === bitmap ? 120 : 255]),
    }),
  } as unknown as CanvasRenderingContext2D)
  const png = new Blob(['sample PNG'], { type: 'image/png' })
  const jpeg = new Blob(['sample JPEG'], { type: 'image/jpeg' })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, mime) =>
    done(mime === 'image/jpeg' ? jpeg : png)
  )
  const source = new Blob([new Uint8Array([255, 216]), 'x'.repeat(100)], { type: 'image/jpeg' })
  try {
    expect(await normalizeImageImport('sample.jpg', source, 24)).toEqual({
      name: 'sample.jpg',
      blob: jpeg,
    })
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
