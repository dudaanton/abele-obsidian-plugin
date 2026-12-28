export const PNG_EXIF = 0x65584966
export const WEBP_EXIF = 0x45584946
const VP8X = 0x56503858
const VP8L = 0x5650384c
const ALPH = 0x414c5048
const IDAT = 0x49444154
const XMP = 0x584d5020

export function* pictureChunks(view: DataView, png: boolean) {
  const end = png ? view.byteLength : view.getUint32(4, true) + 8
  if (end > view.byteLength) throw new Error('Truncated image container')
  for (let start = png ? 8 : 12; start + (png ? 12 : 8) <= end; ) {
    const kind = view.getUint32(start + (png ? 4 : 0))
    const length = view.getUint32(start + (png ? 0 : 4), !png)
    const data = start + 8
    const next = data + length + (png ? 4 : length % 2)
    if (next > end) throw new Error('Truncated image chunk')
    yield { kind, start, data, length, next }
    start = next
  }
}

const exifPrefix = Uint8Array.of(69, 120, 105, 102, 0, 0)

export function prefixedExif(payload: Uint8Array<ArrayBuffer>) {
  if (exifPrefix.every((byte, index) => payload[index] === byte)) return payload
  const exif = new Uint8Array(exifPrefix.length + payload.length)
  exif.set(exifPrefix)
  exif.set(payload, exifPrefix.length)
  return exif
}

function join(parts: Uint8Array[]) {
  const output = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let offset = 0
  for (const part of parts) {
    output.set(part, offset)
    offset += part.length
  }
  return output
}

function pngExifChunk(payload: Uint8Array) {
  const chunk = new Uint8Array(12 + payload.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, payload.length)
  view.setUint32(4, PNG_EXIF)
  chunk.set(payload, 8)
  let crc = -1
  for (const byte of chunk.subarray(4, 8 + payload.length)) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  view.setUint32(8 + payload.length, ~crc)
  return chunk
}

export function replacePngExif(bytes: ArrayBuffer, exif?: Uint8Array) {
  const input = new Uint8Array(bytes)
  const parts: Uint8Array[] = [input.subarray(0, 8)]
  let retained = false
  let replaced = false
  let end = 8
  for (const chunk of pictureChunks(new DataView(bytes), true)) {
    end = chunk.next
    if (chunk.kind === PNG_EXIF) {
      replaced = true
      continue
    }
    if (exif && !retained && chunk.kind === IDAT) {
      parts.push(pngExifChunk(exif.subarray(6)))
      retained = true
    }
    parts.push(input.subarray(chunk.start, end))
  }
  if (exif && !retained) throw new Error('PNG has no image data')
  if (!retained && !replaced) return bytes
  return join([...parts, input.subarray(end)]).buffer
}

export function markWebp(
  bytes: ArrayBuffer,
  marker: number,
  header: { width: number; height: number } | undefined,
  exif?: Uint8Array
) {
  const input = new Uint8Array(bytes)
  const view = new DataView(bytes)
  const parts: Uint8Array[] = [input.subarray(0, 12)]
  let extended: Uint8Array | undefined
  let xmpIndex: number | undefined
  let hasAlpha = false
  for (const chunk of pictureChunks(view, false)) {
    const part = input.subarray(chunk.start, chunk.next)
    if (chunk.kind === VP8X) extended = part.slice()
    else if (chunk.kind !== WEBP_EXIF && chunk.kind !== marker) {
      if (chunk.kind === XMP) xmpIndex ??= parts.length
      parts.push(part)
    }
    hasAlpha ||=
      chunk.kind === ALPH ||
      (chunk.kind === VP8L && chunk.length >= 5 && !!(view.getUint8(chunk.data + 4) & 0x10))
  }
  if (exif && !extended) {
    if (!header) throw new Error('WebP has no dimensions')
    extended = new Uint8Array(18)
    const ext = new DataView(extended.buffer)
    ext.setUint32(0, VP8X)
    ext.setUint32(4, 10, true)
    ext.setUint32(12, header.width - 1, true)
    ext.setUint16(15, (header.height - 1) & 0xffff, true)
    ext.setUint8(17, (header.height - 1) >>> 16)
  }
  if (extended) {
    extended[8] = (extended[8] & ~8) | (exif ? 8 : 0) | (hasAlpha ? 16 : 0)
    parts.splice(1, 0, extended)
  }
  if (exif) {
    const payload = exif.subarray(6)
    const chunk = new Uint8Array(8 + payload.length + (payload.length % 2))
    const metadata = new DataView(chunk.buffer)
    metadata.setUint32(0, WEBP_EXIF)
    metadata.setUint32(4, payload.length, true)
    chunk.set(payload, 8)
    parts.splice(xmpIndex === undefined ? parts.length : xmpIndex + 1, 0, chunk)
  }
  const mark = new Uint8Array(8)
  new DataView(mark.buffer).setUint32(0, marker)
  const output = join([...parts, mark])
  new DataView(output.buffer).setUint32(4, output.length - 8, true)
  return output.buffer
}
