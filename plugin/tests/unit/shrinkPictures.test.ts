import { expect, it, vi } from 'vitest'
import { normalizedExif } from '@/media/shrinkExif'
import { shrinkBatch, type PictureSnapshot } from '@/media/shrinkBatch'
import { encodeSmaller, markPicture, pictureHeader, worthwhile } from '@/media/shrinkEncoding'
import * as imageImport from '@/media/imageImport'

const first = { path: 'Images/one.jpg', size: 400_000, mtime: 1, kind: 'jpeg' } as const
const second = { ...first, path: 'Images/two.jpg' }
const setup = () => ({
  current: vi.fn(async (_item: PictureSnapshot) => true),
  read: vi.fn(async () => new ArrayBuffer(first.size)),
  encode: vi.fn(async () => ({ bytes: new ArrayBuffer(300_000) })),
  backup: vi.fn(async () => {}),
  readBack: vi.fn(async () => new ArrayBuffer(300_000)),
  discard: vi.fn(async () => {}),
  keep: true,
  replace: vi.fn(async () => true),
  stopped: vi.fn(() => false),
  report: vi.fn(),
})

it('requires both the relative and the absolute saving', () => {
  expect(worthwhile(1_000_000, 950_000)).toBe(false)
  expect(worthwhile(40_000, 30_000)).toBe(false)
  expect(worthwhile(400_000, 360_000)).toBe(true)
})

function png(width: number, height: number, size = 33) {
  const bytes = new Uint8Array(size)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

function animatedPng() {
  const bytes = png(3000, 2000, 53)
  bytes.set([0, 0, 0, 8, 97, 99, 84, 76], 33)
  return bytes.buffer
}

it('reads PNG dimensions and detects animation without decoding', () => {
  expect(pictureHeader(animatedPng(), 'png')).toMatchObject({
    width: 3000,
    height: 2000,
    animated: true,
  })
})

it('redraws a PNG on a transparent canvas and requests lossless PNG bytes', async () => {
  const original = png(1000, 800, 100_000).buffer
  const output = png(500, 400).buffer
  const drawImage = vi.fn()
  const getContext = vi.fn(() => ({ drawImage }))
  const canvas = { width: 0, height: 0, getContext }
  const decodeOutput = vi.fn(async () => {})
  const image = { naturalWidth: 1000, naturalHeight: 800, removeAttribute: vi.fn() }
  const decode = vi
    .spyOn(imageImport, 'loadImage')
    .mockResolvedValueOnce(image as unknown as HTMLImageElement)
    .mockResolvedValueOnce({
      ...image,
      naturalWidth: 500,
      naturalHeight: 400,
      decode: decodeOutput,
    } as unknown as HTMLImageElement)
  const encode = vi
    .spyOn(imageImport, 'canvasToBlob')
    .mockResolvedValue({ type: 'image/png', arrayBuffer: async () => output } as Blob)
  vi.stubGlobal('createEl', () => canvas)
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:sample', revokeObjectURL: vi.fn() })
  try {
    expect(await encodeSmaller(original, 500, true)).toEqual({ bytes: output })
    expect(getContext).toHaveBeenCalledWith('2d')
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 500, 400)
    expect(encode).toHaveBeenCalledWith(canvas, 'image/png', undefined)
    expect(decode).toHaveBeenCalledTimes(2)
    expect(decodeOutput).toHaveBeenCalledOnce()
    expect(canvas.width).toBe(0)
  } finally {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})

it('decodes an oriented JPEG bitmap at the target size before drawing', async () => {
  const image = jpeg(1000, 800)
  const source = new Uint8Array(100_000)
  source.set([
    255, 216, 255, 225, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0,
    3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0,
  ])
  source.set(new Uint8Array(image, 2), 38)
  const output = jpeg(400, 500)
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }) }
  const drawImage = vi.fn()
  const bitmap = { width: 400, height: 500, close: vi.fn() }
  const decode = vi.fn().mockResolvedValue(bitmap)
  vi.stubGlobal('createImageBitmap', decode)
  vi.stubGlobal('createEl', () => canvas)
  vi.spyOn(imageImport, 'canvasToBlob').mockResolvedValue({
    type: 'image/jpeg',
    arrayBuffer: async () => output,
  } as Blob)
  try {
    expect(await encodeSmaller(source.buffer, 500, false)).toHaveProperty('bytes')
    expect(decode).toHaveBeenNthCalledWith(1, expect.any(Blob), {
      imageOrientation: 'from-image',
      resizeWidth: 400,
      resizeHeight: 500,
      resizeQuality: 'high',
    })
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 400, 500)
    expect(bitmap.close).toHaveBeenCalledTimes(2)
  } finally {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})

it('backs up the original before replacing it and stops after the current file', async () => {
  const port = setup()
  port.replace.mockImplementationOnce(async () => {
    port.stopped.mockReturnValue(true)
    return true
  })
  expect(await shrinkBatch([first, second], port)).toBe('stopped')
  expect(port.backup).toHaveBeenCalledOnce()
  expect(port.backup.mock.invocationCallOrder[0]).toBeLessThan(
    port.replace.mock.invocationCallOrder[0]
  )
  expect(port.report).toHaveBeenCalledWith(first, { saved: 100_000 })
  expect(port.read).toHaveBeenCalledOnce()
})

it('skips a file changed while it was being encoded', async () => {
  const port = setup()
  port.current.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  await shrinkBatch([first], port)
  expect(port.backup).not.toHaveBeenCalled()
  expect(port.replace).not.toHaveBeenCalled()
  expect(port.report).toHaveBeenCalledWith(first, { reason: 'changed' })
})

it('continues past a picture removed between the stat and the read', async () => {
  const port = setup()
  port.current.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  port.read.mockRejectedValueOnce(Object.assign(new Error('File disappeared'), { code: 'ENOENT' }))
  expect(await shrinkBatch([first, second], port)).toBe('complete')
  expect(port.report).toHaveBeenNthCalledWith(1, first, { reason: 'changed' })
  expect(port.report).toHaveBeenNthCalledWith(2, second, { saved: 100_000 })
})

it.each(['backup', 'read'] as const)(
  'stops without replacing anything if %s fails',
  async (step) => {
    const port = setup()
    port[step].mockRejectedValue(new Error('volume unavailable'))
    expect(await shrinkBatch([first, second], port)).toBe('storage')
    expect(port.replace).not.toHaveBeenCalled()
    expect(port.read).toHaveBeenCalledOnce()
  }
)

it('closes a mismatched bitmap before reusing its Blob in the image fallback', async () => {
  const source = png(1000, 800, 100_000).buffer
  const output = png(500, 400).buffer
  const mismatch = { width: 800, height: 1000, close: vi.fn() }
  const decode = vi
    .fn<(blob: Blob) => Promise<ImageBitmap>>()
    .mockResolvedValueOnce(mismatch as ImageBitmap)
    .mockResolvedValueOnce({
      width: 500,
      height: 400,
      close: vi.fn(),
    } as ImageBitmap)
  const createObjectURL = vi.fn((_blob: Blob) => 'blob:sample')
  vi.stubGlobal('createImageBitmap', decode)
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: vi.fn() })
  vi.stubGlobal('createEl', () => ({ getContext: () => ({ drawImage: vi.fn() }) }))
  vi.spyOn(imageImport, 'canvasToBlob').mockResolvedValue({
    type: 'image/png',
    arrayBuffer: async () => output,
  } as Blob)
  const load = vi.spyOn(imageImport, 'loadImage').mockResolvedValue({
    naturalWidth: 1000,
    naturalHeight: 800,
    removeAttribute: vi.fn(),
  } as unknown as HTMLImageElement)
  try {
    expect(await encodeSmaller(source, 500, false)).toEqual({ bytes: output })
    expect(mismatch.close.mock.invocationCallOrder[0]).toBeLessThan(
      load.mock.invocationCallOrder[0]
    )
    expect(createObjectURL.mock.calls[0][0]).toBe(decode.mock.calls[0][0])
  } finally {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})

function jpeg(width: number, height: number) {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, 0, 0, 0, 0, 0, 0xff, 0xd9])
  const view = new DataView(bytes.buffer)
  view.setUint16(7, height)
  view.setUint16(9, width)
  return bytes.buffer
}

it('skips a picture when its capture metadata cannot be rebuilt even without GPS', async () => {
  const exif = new Uint8Array(65_520)
  exif.set([69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8])
  const tiff = new DataView(exif.buffer, 6)
  tiff.setUint16(8, 1)
  tiff.setUint16(10, 0x0132)
  tiff.setUint16(12, 2)
  tiff.setUint32(14, 65_450)
  const marked = new Uint8Array(markPicture(jpeg(100, 80), 'jpeg', exif))
  const source = new Uint8Array(marked.length - 8)
  source.set(marked.subarray(0, 2))
  source.set(marked.subarray(10), 2)
  vi.spyOn(imageImport, 'loadImage').mockResolvedValue({
    naturalWidth: 100,
    naturalHeight: 80,
    removeAttribute: vi.fn(),
  } as unknown as HTMLImageElement)
  vi.spyOn(imageImport, 'canvasToBlob').mockResolvedValue({
    type: 'image/jpeg',
    arrayBuffer: async () => jpeg(50, 40),
  } as Blob)
  vi.stubGlobal('createEl', () => ({ getContext: () => ({ drawImage: vi.fn() }) }))
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:sample', revokeObjectURL: vi.fn() })
  try {
    expect(await encodeSmaller(source.buffer, 50, false)).toEqual({ reason: 'captureMetadata' })
  } finally {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})

it('skips marked JPEGs at the same size before trying to decode them', async () => {
  const bytes = markPicture(jpeg(2400, 1600), 'jpeg')
  expect(pictureHeader(bytes, 'jpeg')).toEqual({ width: 2400, height: 1600, marked: true })
  expect(await encodeSmaller(bytes, 2560, false)).toEqual({ reason: 'small' })
})

it('rejects pictures beyond the phone decode budget and never opens an animated image', async () => {
  expect(await encodeSmaller(jpeg(6000, 5000), 2000, true)).toEqual({ reason: 'tooLarge' })
  expect(await encodeSmaller(animatedPng(), 2000, true)).toEqual({ reason: 'animated' })
})

it.each([true, false])(
  'normalizes EXIF orientation and dimensions, keeps capture date and GPS, and unlinks the old preview (little-endian: %s)',
  (little) => {
    const exif = new Uint8Array(166)
    exif.set([69, 120, 105, 102, 0, 0])
    const view = new DataView(exif.buffer, 6)
    const set16 = (offset: number, value: number) => view.setUint16(offset, value, little)
    const set32 = (offset: number, value: number) => view.setUint32(offset, value, little)
    function entry(offset: number, tag: number, type: number, count: number, value: number) {
      set16(offset, tag)
      set16(offset + 2, type)
      set32(offset + 4, count)
      if (type === 3) set16(offset + 8, value)
      else set32(offset + 8, value)
    }
    set16(0, little ? 0x4949 : 0x4d4d)
    set16(2, 42)
    set32(4, 8)
    set16(8, 3)
    entry(10, 0x0112, 3, 1, 6)
    entry(22, 0x8769, 4, 1, 52)
    entry(34, 0x8825, 4, 1, 94)
    set32(46, 112)
    set16(52, 3)
    entry(54, 0x9003, 2, 20, 130)
    entry(66, 0xa002, 4, 1, 3000)
    entry(78, 0xa003, 4, 1, 2000)
    set16(94, 1)
    entry(96, 1, 2, 2, little ? 78 : 78 << 24)
    exif.set(new TextEncoder().encode('2020:01:02 03:04:05'), 136)
    const clean = normalizedExif(exif, 1200, 1800)
    const result = new DataView(clean.buffer, 6)
    const field = (ifd: number, tag: number) => {
      for (let i = 0; i < result.getUint16(ifd, little); i++) {
        const pos = ifd + 2 + i * 12
        if (result.getUint16(pos, little) === tag) return pos + 8
      }
      throw new Error('Missing capture field')
    }
    const primary = result.getUint32(4, little)
    const capture = result.getUint32(field(primary, 0x8769), little)
    const gps = result.getUint32(field(primary, 0x8825), little)
    const dateOffset = result.getUint32(field(capture, 0x9003), little)
    const nextPrimary = primary + 2 + result.getUint16(primary, little) * 12
    expect(result.getUint16(field(primary, 0x0112), little)).toBe(1)
    expect(result.getUint32(field(capture, 0xa002), little)).toBe(1200)
    expect(result.getUint32(field(capture, 0xa003), little)).toBe(1800)
    expect(result.getUint8(field(gps, 1))).toBe(78)
    expect(result.getUint32(nextPrimary, little)).toBe(0)
    expect(clean.slice(6 + dateOffset, 26 + dateOffset)).toEqual(exif.slice(136, 156))
    expect(pictureHeader(markPicture(jpeg(1200, 1800), 'jpeg', clean), 'jpeg')?.exif).toEqual(clean)
  }
)
