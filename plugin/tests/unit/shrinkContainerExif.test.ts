import { crc32, deflateSync } from 'node:zlib'
import { afterEach, expect, it, vi } from 'vitest'
import * as imageImport from '@/media/imageImport'
import { encodeSmaller, pictureHeader, picturePreview } from '@/media/shrinkEncoding'
import { rebuildCaptureExif } from '@/media/shrinkExif'

const text = (value: string) => new TextEncoder().encode(value)
const prefix = text('Exif\0\0')
const date = '2030:01:02 03:04:05'

function tiff(orientation = 1, capture = false) {
  const bytes = new Uint8Array(capture ? 104 : 26)
  const view = new DataView(bytes.buffer)
  const field = (at: number, tag: number, kind: number, count: number, value: number) => {
    view.setUint16(at, tag)
    view.setUint16(at + 2, kind)
    view.setUint32(at + 4, count)
    view.setUint32(at + 8, value)
  }
  bytes.set([77, 77, 0, 42, 0, 0, 0, 8])
  view.setUint16(8, capture ? 3 : 1)
  field(10, 0x0112, 3, 1, orientation << 16)
  if (capture) {
    field(22, 0x0132, 2, 20, 84)
    field(34, 0x8825, 4, 1, 50)
    view.setUint16(50, 2)
    field(52, 2, 3, 1, 12 << 16)
    field(64, 4, 3, 1, 34 << 16)
    bytes.set(text(date + '\0'), 84)
  }
  return bytes
}

function pngChunk(name: string, payload: Uint8Array) {
  const bytes = new Uint8Array(12 + payload.length)
  new DataView(bytes.buffer).setUint32(0, payload.length)
  bytes.set(text(name), 4)
  bytes.set(payload, 8)
  return bytes
}

function webpChunk(name: string, payload: Uint8Array) {
  const bytes = new Uint8Array(8 + payload.length + (payload.length % 2))
  bytes.set(text(name))
  new DataView(bytes.buffer).setUint32(4, payload.length, true)
  bytes.set(payload, 8)
  return bytes
}

type Kind = 'png' | 'webp'
function picture(
  kind: Kind,
  side: number,
  exif?: Uint8Array,
  xmp?: string | Uint8Array,
  padding = 0
) {
  if (kind === 'png') {
    const ihdr = new Uint8Array(13)
    const view = new DataView(ihdr.buffer)
    view.setUint32(0, side)
    view.setUint32(4, side)
    ihdr.set([8, 2], 8)
    return Uint8Array.from([
      137,
      80,
      78,
      71,
      13,
      10,
      26,
      10,
      ...pngChunk('IHDR', ihdr),
      ...(exif ? pngChunk('eXIf', exif) : []),
      ...(xmp
        ? pngChunk(
            'iTXt',
            typeof xmp === 'string' ? text('XML:com.adobe.xmp\0\0\0\0\0' + xmp) : xmp
          )
        : []),
      ...pngChunk('IDAT', new Uint8Array(padding)),
      ...pngChunk('IEND', new Uint8Array()),
    ]).buffer
  }
  const pixels = new Uint8Array(5 + padding)
  pixels[0] = 0x2f
  new DataView(pixels.buffer).setUint32(1, ((side - 1) * 0x4001) | (1 << 28), true)
  const result = Uint8Array.from([
    ...text('RIFF'),
    0,
    0,
    0,
    0,
    ...text('WEBP'),
    ...webpChunk('VP8L', pixels),
    ...(exif ? webpChunk('EXIF', exif) : []),
    ...(xmp ? webpChunk('XMP ', typeof xmp === 'string' ? text(xmp) : xmp) : []),
  ])
  new DataView(result.buffer).setUint32(4, result.length - 8, true)
  return result.buffer
}

function mockCanvas(kind: Kind, output: ArrayBuffer) {
  const image = (side: number) =>
    ({
      naturalWidth: side,
      naturalHeight: side,
      removeAttribute: vi.fn(),
    }) as unknown as HTMLImageElement
  vi.spyOn(imageImport, 'loadImage').mockResolvedValueOnce(image(100)).mockResolvedValue(image(50))
  vi.spyOn(imageImport, 'canvasToBlob').mockResolvedValue({
    type: 'image/' + kind,
    arrayBuffer: async () => output,
  } as Blob)
  vi.stubGlobal('createEl', () => ({ getContext: () => ({ drawImage: vi.fn() }) }))
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:sample', revokeObjectURL: vi.fn() })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(['png', 'webp'] as const)('previews a %s with screenshot metadata', async (kind) => {
  const source = picture(kind, 100, tiff(), '<rdf:Description sample:Tool="example"/>')
  mockCanvas(kind, picture(kind, 50))
  expect(await picturePreview(source, true)).toEqual({
    dimensions: '100 × 100',
    url: 'blob:sample',
  })
})

it('removes the encoder EXIF when neither date nor GPS needs retaining', async () => {
  const source = picture('png', 100, tiff(), '<rdf:Description sample:Tool="example"/>', 40_000)
  const output = picture('png', 50, tiff(6))
  mockCanvas('png', output)
  expect({ restricted: pictureHeader(output, 'png')?.restricted }).toEqual({
    restricted: undefined,
  })
  expect(await encodeSmaller(source, 50, true)).toEqual({ bytes: picture('png', 50) })
})

it.each(['png', 'webp'] as const)('retains rebuilt date and GPS in %s', async (kind) => {
  const raw = tiff(1, true)
  const exif = kind === 'webp' ? Uint8Array.from([...prefix, ...raw]) : raw
  mockCanvas(kind, picture(kind, 50, kind === 'png' ? tiff(6) : undefined))
  const result = await encodeSmaller(picture(kind, 100, exif, undefined, 40_000), 50, true)
  expect(result).toHaveProperty('bytes')
  if (!('bytes' in result)) return
  const retained = pictureHeader(result.bytes, kind)?.exif
  expect(retained).toBeDefined()
  expect(rebuildCaptureExif(retained!, 50, 50)).toMatchObject({ date: true, gps: true })
  expect(new TextDecoder().decode(retained)).toContain(date)
  const bytes = new Uint8Array(result.bytes)
  if (kind === 'png') {
    const view = new DataView(result.bytes)
    const end = 41 + view.getUint32(33)
    expect(view.getUint32(end)).toBe(crc32(bytes.subarray(37, end)))
    expect(new TextDecoder().decode(bytes.subarray(end + 8, end + 12))).toBe('IDAT')
  } else {
    expect(new TextDecoder().decode(bytes.subarray(12, 16))).toBe('VP8X')
    expect(bytes[20]).toBe(0x18)
  }
})

it('recognizes capture data in compressed PNG XMP', async () => {
  const packet = (xml: string) =>
    Uint8Array.from([...text('XML:com.adobe.xmp\0\x01\0\0\0'), ...deflateSync(xml)])
  const capture = picture(
    'png',
    100,
    undefined,
    packet('<rdf:Description exif:GPSLatitude="sample"/>')
  )
  expect(await encodeSmaller(capture, 50, true)).toEqual({ reason: 'xmpCaptureMetadata' })
  const screenshot = picture(
    'png',
    100,
    tiff(),
    packet('<rdf:Description sample:Tool="example"/>'),
    40_000
  )
  const output = picture('png', 50)
  mockCanvas('png', output)
  expect(await encodeSmaller(screenshot, 50, true)).toEqual({ bytes: output })
})

it.each(['png', 'webp'] as const)(
  'skips ambiguous orientation and XMP-only capture data in %s',
  async (kind) => {
    for (const exif of [tiff(6), tiff().slice(0, 5)])
      expect(await encodeSmaller(picture(kind, 100, exif), 50, true)).toEqual({
        reason: 'orientation',
      })
    for (const field of ['DateTimeOriginal', 'GPSLongitude'])
      expect(
        await encodeSmaller(
          picture(kind, 100, undefined, '<rdf:Description exif:' + field + '="sample"/>'),
          50,
          true
        )
      ).toEqual({ reason: 'xmpCaptureMetadata' })
  }
)
