import { canvasToBlob, loadImage } from './imageImport'
import { Platform } from 'obsidian'
import { yieldSyncTask } from '@/sync/syncTaskBudget'
import { exifOrientation, rebuildCaptureExif } from './shrinkExif'
import {
  markWebp,
  pictureChunks,
  PNG_EXIF,
  prefixedExif,
  replacePngExif,
  WEBP_EXIF,
} from './shrinkContainerExif'
import type { PictureKind, PictureReason } from './shrinkBatch'

const MARKER = 0x41425331 // ABS1
const EXIF = 0x45786966
const PNG = 0x89504e47
const RIFF = 0x52494646
const WEBP = 0x57454250

interface Header {
  width: number
  height: number
  animated?: boolean
  restricted?: PictureReason
  marked?: boolean
  xmpDate?: boolean
  xmpGps?: boolean
  compressedXmp?: Uint8Array<ArrayBuffer>[]
  exif?: Uint8Array<ArrayBuffer>
}

function readXmp(header: Header, packet: string) {
  header.xmpDate ||= /:(?:DateTimeOriginal|DateTimeDigitized|DateCreated|CreateDate)[\s=>]/.test(
    packet
  )
  header.xmpGps ||= /:GPS(?:Latitude|Longitude|Altitude)[\s=>]/.test(packet)
}

function readPngText(header: Header, payload: Uint8Array<ArrayBuffer>) {
  const keyword = payload.indexOf(0)
  if (new TextDecoder().decode(payload.subarray(0, keyword)) !== 'XML:com.adobe.xmp') return
  const languageEnd = payload.indexOf(0, keyword + 3)
  const translatedEnd = languageEnd < 0 ? -1 : payload.indexOf(0, languageEnd + 1)
  if (translatedEnd < 0) return
  const packet = payload.subarray(translatedEnd + 1)
  if (payload[keyword + 1] === 1) (header.compressedXmp ??= []).push(packet)
  else readXmp(header, new TextDecoder().decode(packet))
}

async function readCompressedXmp(header: Header) {
  for (const packet of header.compressedXmp ?? []) {
    try {
      const reader = new Blob([packet])
        .stream()
        .pipeThrough(new DecompressionStream('deflate'))
        .getReader()
      const decoder = new TextDecoder()
      let data = ''
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          data += decoder.decode(value, { stream: true })
          if (data.length > 1024 * 1024) return false
        }
        readXmp(header, data + decoder.decode())
      } finally {
        await reader.cancel()
      }
    } catch {
      return false
    }
  }
  return true
}

function jpegHeader(view: DataView): Header | undefined {
  if (view.getUint16(0) !== 0xffd8) return
  const header: Header = { width: 0, height: 0 }
  for (let offset = 2; offset + 4 <= view.byteLength; ) {
    if (view.getUint8(offset++) !== 0xff) return
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset++
    const code = view.getUint8(offset++)
    if (code === 0xda || code === 0xd9) break
    const length = view.getUint16(offset)
    if (length < 2 || offset + length > view.byteLength) return
    const data = offset + 2
    if (code === 0xfe && length === 6 && view.getUint32(data) === MARKER) header.marked = true
    if (
      code === 0xe1 &&
      length >= 8 &&
      view.getUint32(data) === EXIF &&
      view.getUint16(data + 4) === 0
    ) {
      header.exif ??= new Uint8Array(view.buffer.slice(data, offset + length) as ArrayBuffer)
    }
    if (code === 0xe1 && length >= 32 && view.getUint32(data) === 0x68747470) {
      const packet = new TextDecoder().decode(
        new Uint8Array(view.buffer, view.byteOffset + data, length - 2)
      )
      if (
        packet.startsWith('http://ns.adobe.com/xap/1.0/\0') ||
        packet.startsWith('http://ns.adobe.com/xmp/extension/\0')
      ) {
        readXmp(header, packet)
      }
    }
    if (code >= 0xc0 && code <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(code) && length >= 8) {
      header.height = view.getUint16(data + 1)
      header.width = view.getUint16(data + 3)
      if (view.getUint8(data + 5) === 4) header.restricted = 'cmyk'
    }
    offset += length
  }
  if (header.width && header.height) return header
}

function pngHeader(view: DataView): Header | undefined {
  if (
    view.getUint32(0) !== PNG ||
    view.getUint32(4) !== 0x0d0a1a0a ||
    view.getUint32(8) !== 13 ||
    view.getUint32(12) !== 0x49484452
  )
    return
  const header: Header = { width: view.getUint32(16), height: view.getUint32(20) }
  if (view.byteLength > 24 && view.getUint8(24) === 16) header.restricted = 'highPrecision'
  for (const { kind, data, length } of pictureChunks(view, true)) {
    if (kind === PNG_EXIF || kind === 0x69545874) {
      const payload = new Uint8Array(view.buffer as ArrayBuffer, data, length)
      if (kind === PNG_EXIF) header.exif ??= prefixedExif(payload)
      else readPngText(header, payload)
    }
    if (kind === 0x6163544c || kind === 0x6663544c || kind === 0x66644154) header.animated = true
    if (kind === 0x49454e44) break
  }
  return header
}

function webpHeader(view: DataView): Header | undefined {
  if (view.getUint32(0) !== RIFF || view.getUint32(8) !== WEBP) return
  const header: Header = { width: 0, height: 0 }
  let expectsExif = false
  const uint24 = (offset: number) =>
    view.getUint16(offset, true) + view.getUint8(offset + 2) * 65536
  for (const { kind, data, length } of pictureChunks(view, false)) {
    if (kind === WEBP_EXIF)
      header.exif ??= prefixedExif(new Uint8Array(view.buffer as ArrayBuffer, data, length))
    if (kind === 0x584d5020)
      readXmp(header, new TextDecoder().decode(new Uint8Array(view.buffer, data, length)))
    if (kind === 0x414e494d || kind === 0x414e4d46) header.animated = true
    if (kind === MARKER && length === 0) header.marked = true
    if (kind === 0x56503858 && length >= 10) {
      const flags = view.getUint8(data)
      header.animated ||= !!(flags & 2)
      expectsExif = !!(flags & 8)
      header.width = uint24(data + 4) + 1
      header.height = uint24(data + 7) + 1
    }
    if (!header.width && kind === 0x5650384c && length >= 5 && view.getUint8(data) === 0x2f) {
      const packed = view.getUint32(data + 1, true)
      header.width = (packed & 0x3fff) + 1
      header.height = ((packed >>> 14) & 0x3fff) + 1
    }
    if (!header.width && kind === 0x56503820 && length >= 10 && uint24(data + 3) === 0x2a019d) {
      header.width = view.getUint16(data + 6, true) & 0x3fff
      header.height = view.getUint16(data + 8, true) & 0x3fff
    }
  }
  if (expectsExif) header.exif ??= prefixedExif(new Uint8Array())
  return header
}

export function pictureHeader(bytes: ArrayBuffer, kind: PictureKind): Header | undefined {
  try {
    const view = new DataView(bytes)
    const header =
      kind === 'jpeg' ? jpegHeader(view) : kind === 'png' ? pngHeader(view) : webpHeader(view)
    if (header?.width && header.height) return header
  } catch {
    // Invalid or truncated header.
  }
}

export function worthwhile(before: number, after: number): boolean {
  return after > 0 && before - after >= 32 * 1024 && after <= before * 0.9
}

export function markPicture(
  bytes: ArrayBuffer,
  kind: PictureKind,
  exif?: Uint8Array<ArrayBuffer>
): ArrayBuffer {
  if (kind === 'png') return replacePngExif(bytes, exif)
  if (kind === 'webp') {
    return markWebp(bytes, MARKER, exif ? pictureHeader(bytes, kind) : undefined, exif)
  }
  const exifLength = exif ? exif.length + 4 : 0
  const prefix = 10 + exifLength
  const output = new Uint8Array(bytes.byteLength - 2 + prefix)
  const view = new DataView(output.buffer)
  view.setUint16(0, 0xffd8)
  view.setUint16(2, 0xfffe)
  view.setUint16(4, 6)
  view.setUint32(6, MARKER)
  if (exif) {
    view.setUint16(10, 0xffe1)
    view.setUint16(12, exif.length + 2)
    output.set(exif, 14)
  }
  output.set(new Uint8Array(bytes, 2), prefix)
  return output.buffer
}

function canOrient(header: Header, kind: PictureKind): boolean {
  if (!header.exif) return true
  const orientation = exifOrientation(header.exif)
  return orientation !== undefined && (kind === 'jpeg' || orientation === 1)
}

async function withImage<T>(blob: Blob, use: (image: HTMLImageElement) => T): Promise<Awaited<T>> {
  const url = URL.createObjectURL(blob)
  let image: HTMLImageElement | undefined
  try {
    image = await loadImage(url)
    return await use(image)
  } finally {
    image?.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

function targetSize(width: number, height: number, largest: number, mobile: boolean) {
  const pixelRatio = mobile ? Math.sqrt(16_000_000 / (width * height)) : 1
  const ratio = Math.min(1, pixelRatio, largest / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  }
}

async function decodeBitmap(blob: Blob, size?: { width: number; height: number }) {
  // WebKit's bitmap resize can introduce alpha. Keep the existing canvas path on iOS.
  if (Platform.isIosApp || typeof createImageBitmap !== 'function') return
  try {
    return await createImageBitmap(blob, {
      imageOrientation: 'from-image',
      ...(size
        ? { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' }
        : {}),
    })
  } catch {
    return undefined
  }
}

export function detectPicture(bytes: ArrayBuffer) {
  const magic = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength))
  const kind: PictureKind | undefined =
    magic[0] === 255 && magic[1] === 216
      ? 'jpeg'
      : magic[0] === 137
        ? 'png'
        : magic[0] === 82
          ? 'webp'
          : undefined
  const header = kind && pictureHeader(bytes, kind)
  if (kind && header) return { kind, header }
}

export function exceedsDecodeBudget(header: Header, mobile: boolean): boolean {
  return (
    Math.max(header.width, header.height) > 16384 ||
    header.width * header.height > (mobile ? 25_000_000 : 50_000_000)
  )
}

export async function encodeSmaller(
  source: ArrayBuffer,
  largest: number,
  mobile: boolean
): Promise<{ bytes: ArrayBuffer } | { reason: PictureReason }> {
  const detected = detectPicture(source)
  if (!detected) return { reason: 'unsupported' }
  const { header, kind } = detected
  if (!canOrient(header, kind)) return { reason: 'orientation' }
  if (header.animated) return { reason: 'animated' }
  if (header.restricted) return { reason: header.restricted }
  const side = Math.max(header.width, header.height)
  if (header.marked && side <= largest) return { reason: 'small' }
  if (exceedsDecodeBudget(header, mobile)) return { reason: 'tooLarge' }
  if (header.compressedXmp && !(await readCompressedXmp(header)))
    return { reason: 'xmpCaptureMetadata' }
  if (!header.exif && (header.xmpDate || header.xmpGps)) return { reason: 'xmpCaptureMetadata' }
  const mime = 'image/' + kind
  try {
    const orientation = header.exif ? (exifOrientation(header.exif) ?? 1) : 1
    const rotated = orientation >= 5
    const size = targetSize(
      rotated ? header.height : header.width,
      rotated ? header.width : header.height,
      largest,
      mobile
    )
    const draw = async (image: CanvasImageSource, width: number, height: number) => {
      const canvas = createEl('canvas')
      canvas.width = width
      canvas.height = height
      try {
        await yieldSyncTask()
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Canvas unavailable')
        context.imageSmoothingQuality = 'high'
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        await yieldSyncTask()
        const blob = await canvasToBlob(canvas, mime, kind === 'png' ? undefined : 0.85)
        if (blob.type !== mime) return null
        const bytes = await blob.arrayBuffer()
        const actual = pictureHeader(bytes, kind)
        if (actual?.width !== canvas.width || actual.height !== canvas.height || actual.animated)
          return null
        let exif: Uint8Array<ArrayBuffer> | undefined
        if (header.exif) {
          try {
            const rebuilt = rebuildCaptureExif(header.exif, canvas.width, canvas.height)
            if ((header.xmpDate && !rebuilt.date) || (header.xmpGps && !rebuilt.gps))
              return { reason: 'xmpCaptureMetadata' } as const
            if (kind === 'jpeg' || rebuilt.date || rebuilt.gps) exif = rebuilt.bytes
          } catch (error) {
            console.debug('[abele] Could not retain damaged capture metadata', error)
            return { reason: 'captureMetadata' } as const
          }
        }
        return {
          bytes: markPicture(bytes, kind, exif),
          width: canvas.width,
          height: canvas.height,
        }
      } finally {
        canvas.width = canvas.height = 0
      }
    }
    const input = new Blob([source], { type: mime })
    const bitmap = await decodeBitmap(input, size)
    let encoded
    if (bitmap && bitmap.width === size.width && bitmap.height === size.height) {
      try {
        encoded = await draw(bitmap, size.width, size.height)
      } finally {
        bitmap.close()
      }
    } else {
      bitmap?.close()
      encoded = await withImage(input, (image) => {
        const target = targetSize(image.naturalWidth, image.naturalHeight, largest, mobile)
        return draw(image, target.width, target.height)
      })
    }
    if (!encoded) return { reason: 'unsupported' }
    if ('reason' in encoded) return { reason: encoded.reason }
    if (!worthwhile(source.byteLength, encoded.bytes.byteLength)) return { reason: 'small' }
    await yieldSyncTask()
    const output = new Blob([encoded.bytes], { type: mime })
    const verified = await decodeBitmap(output)
    if (verified) {
      try {
        return verified.width === encoded.width && verified.height === encoded.height
          ? { bytes: encoded.bytes }
          : { reason: 'unsupported' }
      } finally {
        verified.close()
      }
    }
    const valid = await withImage(output, async (image) => {
      if (typeof image.decode === 'function') await image.decode()
      return image.naturalWidth === encoded.width && image.naturalHeight === encoded.height
    })
    return valid ? { bytes: encoded.bytes } : { reason: 'unsupported' }
  } catch (error) {
    console.debug('[abele] Could not encode picture', error)
    return { reason: 'unsupported' }
  }
}

export async function picturePreview(source: ArrayBuffer, mobile: boolean) {
  const detected = detectPicture(source)
  if (!detected) return
  const { kind, header } = detected
  const dimensions = `${header.width} × ${header.height}`
  if (
    header.animated ||
    header.restricted ||
    !canOrient(header, kind) ||
    exceedsDecodeBudget(header, mobile)
  )
    return { dimensions }
  return withImage(new Blob([source], { type: 'image/' + kind }), async (image) => {
    const canvas = createEl('canvas')
    const ratio = Math.min(1, 96 / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio))
    try {
      const context = canvas.getContext('2d')
      if (!context) return { dimensions }
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await canvasToBlob(canvas, 'image/png')
      return {
        dimensions: `${image.naturalWidth} × ${image.naturalHeight}`,
        url: URL.createObjectURL(blob),
      }
    } finally {
      canvas.width = canvas.height = 0
    }
  })
}
