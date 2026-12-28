import { expect, it } from 'vitest'
import { encodeSmaller } from '@/media/shrinkEncoding'
import { normalizedExif } from '@/media/shrinkExif'

function png(depth: number, exif = false) {
  const bytes = new Uint8Array(exif ? 48 : 33)
  bytes.set([
    137,
    80,
    78,
    71,
    13,
    10,
    26,
    10,
    0,
    0,
    0,
    13,
    73,
    72,
    68,
    82,
    0,
    0,
    0,
    100,
    0,
    0,
    0,
    80,
    depth,
    2,
  ])
  if (exif) bytes.set([0, 0, 0, 3, 101, 88, 73, 102, 1, 2, 3], 33)
  return bytes.buffer
}

it.each([
  [png(16), 'highPrecision'],
  [png(8, true), 'captureMetadata'],
  [Uint8Array.from([255, 216, 255, 192, 0, 8, 8, 0, 80, 0, 100, 4, 255, 217]).buffer, 'cmyk'],
  [
    Uint8Array.from([
      82, 73, 70, 70, 30, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 88, 10, 0, 0, 0, 8, 0, 0, 0, 99, 0,
      0, 79, 0, 0, 69, 88, 73, 70, 0, 0, 0, 0,
    ]).buffer,
    'captureMetadata',
  ],
])('skips precision or metadata the canvas cannot retain', async (source, reason) => {
  expect(await encodeSmaller(source, 60, false)).toEqual({ reason })
})

it('preserves the date when a separate GPS directory is truncated', () => {
  const exif = new Uint8Array(80)
  exif.set([69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8])
  const tiff = new DataView(exif.buffer, 6)
  tiff.setUint16(8, 2)
  tiff.setUint16(10, 0x0132)
  tiff.setUint16(12, 2)
  tiff.setUint32(14, 20)
  tiff.setUint32(18, 38)
  tiff.setUint16(22, 0x8825)
  tiff.setUint16(24, 4)
  tiff.setUint32(26, 1)
  tiff.setUint32(30, 70)
  tiff.setUint16(70, 50)
  exif.set(new TextEncoder().encode('2030:01:02 03:04:05'), 44)
  expect(new TextDecoder().decode(normalizedExif(exif, 60, 48))).toContain('2030:01:02 03:04:05')
})

it.each(['exif:DateTimeOriginal', 'exif:GPSLatitude'])(
  'skips capture data held only in XMP (%s)',
  async (field) => {
    const xmp = new TextEncoder().encode(
      'http://ns.adobe.com/xap/1.0/\0<rdf:Description ' + field + '="sample"/>'
    )
    const length = xmp.length + 2
    const jpeg = Uint8Array.from([
      255,
      216,
      255,
      225,
      length >> 8,
      length & 255,
      ...xmp,
      255,
      192,
      0,
      8,
      8,
      0,
      80,
      0,
      100,
      3,
      255,
      217,
    ])
    expect(await encodeSmaller(jpeg.buffer, 60, false)).toEqual({ reason: 'xmpCaptureMetadata' })
  }
)

it('can rebuild the date without an oversized GPS field', () => {
  const exif = new Uint8Array(65_520)
  exif.set([69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8])
  const tiff = new DataView(exif.buffer, 6)
  tiff.setUint16(8, 2)
  tiff.setUint16(10, 0x0132)
  tiff.setUint16(12, 2)
  tiff.setUint32(14, 20)
  tiff.setUint32(18, 60)
  tiff.setUint16(22, 0x8825)
  tiff.setUint16(24, 4)
  tiff.setUint32(26, 1)
  tiff.setUint32(30, 38)
  tiff.setUint16(38, 1)
  tiff.setUint16(40, 27)
  tiff.setUint16(42, 7)
  tiff.setUint32(44, 65_450)
  tiff.setUint32(48, 0)
  exif.set(new TextEncoder().encode('2030:01:02 03:04:05'), 66)
  expect(new TextDecoder().decode(normalizedExif(exif, 60, 48))).toContain('2030:01:02 03:04:05')
})
