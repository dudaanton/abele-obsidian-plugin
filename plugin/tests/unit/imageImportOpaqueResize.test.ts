import { expect, it, vi } from 'vitest'
import { normalizeImageImport } from '@/media/imageImport'

it.each([
  'opaque',
  'opaque output',
  'near-opaque edges',
  'translucent edges',
  'transparent',
  'unreadable',
  'jpeg',
] as const)('uses a bounded source scan for %s pictures', async (kind) => {
  const keepPng = kind === 'transparent' || kind === 'translucent edges' || kind === 'unreadable'
  vi.stubGlobal('createEl', (tag: string) => document.createElement(tag))
  const bitmap = { close: vi.fn() }
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 2048
      naturalHeight = 64
      onload?: () => void
      set src(_value: string) {
        this.onload?.()
      }
    }
  )
  let lastImage: unknown
  let sourceY: unknown
  let pixel = [0, 0]
  const outputRead = vi.fn(() => ({
    data: new Uint8ClampedArray([
      0,
      0,
      0,
      kind === 'opaque output' ? 255 : kind.endsWith('edges') ? 254 : 0,
    ]),
  }))
  const output = {
    getImageData: outputRead,
    globalCompositeOperation: 'source-over',
    clearRect() {
      pixel = [0, 0]
    },
    drawImage(source: unknown) {
      if (source === bitmap) pixel = [240, kind === 'jpeg' || kind === 'opaque output' ? 240 : 0]
      else if (this.globalCompositeOperation === 'destination-over')
        pixel = pixel.map((colour) => colour || 180)
      else pixel = [180, 180]
    },
  }
  const readbacks: number[][] = []
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement
  ) {
    return (this.width === 24
      ? output
      : {
          clearRect: vi.fn(),
          drawImage: (image: unknown, ...coords: unknown[]) => {
            lastImage = image
            sourceY = coords.length === 8 ? coords[1] : undefined
          },
          getImageData: (_x: number, _y: number, width: number, height: number) => {
            if (lastImage !== bitmap) readbacks.push([width, height])
            if (lastImage !== bitmap && kind === 'unreadable') throw Error('Readback unavailable')
            let alpha = 255
            if (lastImage === bitmap) alpha = 120
            else if (sourceY === 32) {
              if (kind === 'transparent') alpha = 0
              if (kind === 'near-opaque edges') alpha = 254
              if (kind === 'translucent edges') alpha = 200
            }
            return { data: new Uint8ClampedArray([0, 0, 0, alpha]) }
          },
        }) as unknown as CanvasRenderingContext2D
  })
  const png = new Blob(['sample PNG'], { type: 'image/png' })
  const jpeg = new Blob(['sample JPEG'], { type: 'image/jpeg' })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, mime) =>
    done(mime === 'image/jpeg' ? jpeg : png)
  )
  const signature = kind === 'jpeg' ? [255, 216] : [137, 80, 78, 71, 13, 10, 26, 10]
  const source = new Blob([new Uint8Array(signature), 'x'.repeat(100)], {
    type: kind === 'jpeg' ? 'image/jpeg' : 'image/png',
  })
  try {
    expect(await normalizeImageImport('sample.png', source, 24)).toEqual({
      name: keepPng ? 'sample.png' : 'sample.jpg',
      blob: keepPng ? png : jpeg,
    })
    if (!keepPng)
      expect(pixel).toEqual(
        kind === 'opaque' || kind === 'near-opaque edges' ? [240, 180] : [240, 240]
      )
    expect(output.globalCompositeOperation).toBe('source-over')
    expect(readbacks).toHaveLength(
      {
        opaque: 4,
        'opaque output': 0,
        'near-opaque edges': 4,
        'translucent edges': 3,
        transparent: 3,
        unreadable: 1,
        jpeg: 0,
      }[kind]
    )
    expect(outputRead).toHaveBeenCalledTimes(kind === 'jpeg' ? 0 : 1)
    expect(readbacks.every(([width, height]) => width <= 1024 && height <= 32)).toBe(true)
    expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalledTimes(
      kind === 'jpeg' || kind === 'opaque output' ? 1 : 2
    )
    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledTimes(keepPng ? 1 : 2)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
