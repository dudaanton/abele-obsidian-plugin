const IFD_BYTES = 12
const TYPE_BYTES: Record<number, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 4,
  5: 8,
  7: 1,
  9: 4,
  10: 8,
}
const CAPTURE_TAGS = new Set([
  0x9003,
  0x9004, // DateTimeOriginal, DateTimeDigitized
  0x9010,
  0x9011,
  0x9012, // OffsetTime and its capture/digitized variants
  0x9290,
  0x9291,
  0x9292, // SubSecTime and its capture/digitized variants
])

interface Field {
  tag: number
  type: number
  count: number
  data: Uint8Array
}

/**
 * Rebuild EXIF from the capture timestamps and GPS fields. Their values keep the source
 * byte order. The canvas supplies oriented sRGB pixels, so the new directories describe
 * those dimensions and omit the original thumbnail, MakerNote and profile references.
 */
export function normalizedExif(
  exif: Uint8Array<ArrayBuffer>,
  width: number,
  height: number
): Uint8Array<ArrayBuffer> {
  return rebuildCaptureExif(exif, width, height).bytes
}

export function rebuildCaptureExif(exif: Uint8Array<ArrayBuffer>, width: number, height: number) {
  try {
    return buildExif(exif, width, height, true)
  } catch (error) {
    console.debug('[abele] Retrying picture metadata without GPS', error)
    return buildExif(exif, width, height, false)
  }
}

function buildExif(exif: Uint8Array<ArrayBuffer>, width: number, height: number, keepGps: boolean) {
  const view = new DataView(exif.buffer, exif.byteOffset + 6, exif.byteLength - 6)
  const order = view.getUint16(0)
  if (order !== 0x4949 && order !== 0x4d4d) throw new Error('Invalid TIFF byte order')
  const little = order === 0x4949
  if (view.getUint16(2, little) !== 42) throw new Error('Invalid TIFF header')

  function read(offset: number, keep: (tag: number) => boolean): Map<number, Field> {
    const fields = new Map<number, Field>()
    if (!offset) return fields
    const count = view.getUint16(offset, little)
    if (offset + 2 + count * IFD_BYTES + 4 > view.byteLength)
      throw new Error('Truncated TIFF directory')
    for (let index = 0; index < count; index++) {
      const entry = offset + 2 + index * IFD_BYTES
      const tag = view.getUint16(entry, little)
      if (!keep(tag)) continue
      const type = view.getUint16(entry + 2, little)
      const count = view.getUint32(entry + 4, little)
      const length = TYPE_BYTES[type] * count
      if (!length) continue
      const start = length <= 4 ? entry + 8 : view.getUint32(entry + 8, little)
      if (start + length > view.byteLength) continue
      fields.set(tag, { tag, type, count, data: exif.subarray(6 + start, 6 + start + length) })
    }
    return fields
  }

  function pointer(field: Field | undefined): number {
    if (!field) return 0
    if (field.type !== 4 || field.count !== 1) throw new Error('Invalid TIFF directory pointer')
    return new DataView(field.data.buffer, field.data.byteOffset, 4).getUint32(0, little)
  }

  function optionalDirectory(
    field: Field | undefined,
    keep: (tag: number) => boolean
  ): Iterable<Field> {
    try {
      return read(pointer(field), keep).values()
    } catch (error) {
      console.debug('[abele] Skipped damaged picture metadata directory', error)
      return []
    }
  }

  function numberField(tag: number, value: number, type: 3 | 4 = 4): Field {
    const data = new Uint8Array(TYPE_BYTES[type])
    const view = new DataView(data.buffer)
    if (type === 3) view.setUint16(0, value, little)
    else view.setUint32(0, value, little)
    return { tag, type, count: 1, data }
  }

  const original = read(
    view.getUint32(4, little),
    (tag) => tag === 0x0132 || tag === 0x8769 || tag === 0x8825
  )
  const capture = [
    ...optionalDirectory(original.get(0x8769), (tag) => CAPTURE_TAGS.has(tag)),
    numberField(0xa001, 1, 3),
    numberField(0xa002, width),
    numberField(0xa003, height),
  ]
  const gps = keepGps ? [...optionalDirectory(original.get(0x8825), (tag) => tag <= 0x001f)] : []
  const primary = [
    numberField(0x0100, width),
    numberField(0x0101, height),
    numberField(0x0112, 1, 3),
  ]
  const date = original.get(0x0132)
  if (date) primary.push(date)

  const directorySize = (count: number) => 6 + count * IFD_BYTES
  const captureOffset = 8 + directorySize(primary.length + 1 + Number(gps.length > 0))
  const gpsOffset = captureOffset + directorySize(capture.length)
  primary.push(numberField(0x8769, captureOffset))
  if (gps.length) primary.push(numberField(0x8825, gpsOffset))

  let valuesOffset = gpsOffset + (gps.length ? directorySize(gps.length) : 0)
  const align = (n: number) => n + (n % 2)
  const extra = [...primary, ...capture, ...gps].reduce(
    (size, field) => size + (field.data.length > 4 ? align(field.data.length) : 0),
    0
  )
  const result = new Uint8Array(6 + valuesOffset + extra)
  result.set(exif.subarray(0, 6))
  const out = new DataView(result.buffer, 6)
  out.setUint16(0, order)
  out.setUint16(2, 42, little)
  out.setUint32(4, 8, little)

  function write(offset: number, fields: Field[]) {
    out.setUint16(offset, fields.length, little)
    fields.sort((a, b) => a.tag - b.tag)
    for (const [index, field] of fields.entries()) {
      const entry = offset + 2 + index * IFD_BYTES
      out.setUint16(entry, field.tag, little)
      out.setUint16(entry + 2, field.type, little)
      out.setUint32(entry + 4, field.count, little)
      if (field.data.length <= 4) {
        result.set(field.data, 6 + entry + 8)
      } else {
        out.setUint32(entry + 8, valuesOffset, little)
        result.set(field.data, 6 + valuesOffset)
        valuesOffset += align(field.data.length)
      }
    }
  }

  write(8, primary)
  write(captureOffset, capture)
  if (gps.length) write(gpsOffset, gps)
  if (result.length > 65533) throw new Error('Capture metadata is too large for JPEG')
  return {
    bytes: result,
    date: !!date || capture.some(({ tag }) => tag === 0x9003 || tag === 0x9004),
    gps: gps.some(({ tag }) => tag === 2) && gps.some(({ tag }) => tag === 4),
  }
}

/** Read IFD0 only. Broken GPS and capture directories cannot make orientation ambiguous. */
export function exifOrientation(exif: Uint8Array<ArrayBuffer>): number | undefined {
  try {
    const view = new DataView(exif.buffer, exif.byteOffset + 6, exif.byteLength - 6)
    const order = view.getUint16(0)
    if (order !== 0x4949 && order !== 0x4d4d) return
    const little = order === 0x4949
    if (view.getUint16(2, little) !== 42) return
    const offset = view.getUint32(4, little)
    if (offset < 8) return
    const count = view.getUint16(offset, little)
    for (let index = 0; index < count; index++) {
      const field = offset + 2 + index * IFD_BYTES
      if (view.getUint16(field, little) !== 0x0112) continue
      if (view.getUint16(field + 2, little) !== 3 || view.getUint32(field + 4, little) !== 1) return
      const value = view.getUint16(field + 8, little)
      return value >= 1 && value <= 8 ? value : undefined
    }
    return 1
  } catch {
    return undefined
  }
}
