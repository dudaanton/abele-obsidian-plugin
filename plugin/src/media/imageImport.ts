export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), type, quality)
  })
}

export function isHeicImport(name: string, mime = ''): boolean {
  return /\.(heic|heif)$/i.test(name) || /^image\/(heic|heif)(-sequence)?(?:;|$)/i.test(mime)
}

async function nativePng(blob: Blob): Promise<Blob> {
  const url = URL.createObjectURL(blob)
  try {
    const image = await loadImage(url).catch((cause) => {
      throw new Error('Native HEIC decoding unavailable', { cause })
    })
    const canvas = createEl('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')
    if (!context || !canvas.width || !canvas.height) throw new Error('Image has no pixels')
    context.drawImage(image, 0, 0)
    return await canvasToBlob(canvas, 'image/png').catch((cause) => {
      throw new Error('PNG encoding failed', { cause })
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Normalize an incoming image before choosing its vault filename. */
async function normalizeHeic(
  name: string,
  blob: Blob
): Promise<{ name: string; blob: Blob; unconvertedHeic?: Error }> {
  if (!isHeicImport(name, blob.type)) return { name, blob }
  // iOS WebKit can decode HEIC without shipping a decoder into the page.
  try {
    const png = await nativePng(blob)
    return { name: name.replace(/\.(heic|heif)$/i, '') + '.png', blob: png }
  } catch (error) {
    // A failed conversion keeps the original as a file, never mislabeled PNG.
    // Persist MIME-only type information in the vault filename: a renamed .jpg would otherwise
    // be treated as model pixels, and an extensionless file as text when a chat is reopened.
    const ext = /^image\/heif(?:-|;|$)/i.test(blob.type) ? '.heif' : '.heic'
    const storedName = isHeicImport(name) ? name : name + ext
    return {
      name: storedName,
      blob,
      unconvertedHeic:
        error instanceof Error ? error : new Error('Native HEIC decoding unavailable'),
    }
  }
}

export function imageImportSize(value: unknown): number {
  return value === 0 || value === 1280 || value === 3000 ? value : 2000
}

export function canCompressImport(name: string, mime: string): boolean {
  if (isHeicImport(name, mime)) return true
  return (
    !/\.(gif|svg|apng)$/i.test(name) &&
    (/^image\/(png|jpeg|webp)$/.test(mime) || (!mime && /\.(png|jpe?g|webp)$/i.test(name)))
  )
}

async function stillImageKind(blob: Blob): Promise<'jpeg' | 'png' | 'webp' | undefined> {
  const bytes = new DataView(await blob.arrayBuffer())
  if (bytes.byteLength < 12) return undefined
  if (bytes.getUint16(0) === 0xffd8) return 'jpeg'
  const png = bytes.getUint32(0) === 0x89504e47 && bytes.getUint32(4) === 0x0d0a1a0a
  const webp = bytes.getUint32(0) === 0x52494646 && bytes.getUint32(8) === 0x57454250
  if (!png && !webp) return undefined
  for (let offset = png ? 8 : 12; offset + 8 <= bytes.byteLength; ) {
    const kind = bytes.getUint32(offset + (png ? 4 : 0))
    if (kind === 0x6163544c || kind === 0x414e494d || kind === 0x414e4d46) return undefined
    const length = bytes.getUint32(offset + (png ? 0 : 4), webp)
    offset += png ? 12 + length : 8 + length + (length % 2)
  }
  return png ? 'png' : 'webp'
}

const MIN_OPAQUE_ALPHA = 250

function canvasLowestAlpha(
  context: CanvasRenderingContext2D,
  width: number,
  height: number
): number {
  const pixels = context.getImageData(0, 0, width, height).data
  let lowest = 255
  for (let index = 3; index < pixels.length; index += 4) {
    if (pixels[index] < lowest) lowest = pixels[index]
  }
  return lowest
}

/** Test the decoded source at 1:1, without a second full-size canvas or readback. */
function sourceLowestAlpha(image: HTMLImageElement): number | undefined {
  const tileWidth = Math.min(1024, image.naturalWidth)
  const stripHeight = Math.min(32, image.naturalHeight)
  try {
    const strip = createEl('canvas')
    strip.width = tileWidth
    strip.height = stripHeight
    const context = strip.getContext('2d', { willReadFrequently: true })
    if (!context) return
    let lowest = 255
    for (let y = 0; y < image.naturalHeight; y += stripHeight) {
      const height = Math.min(stripHeight, image.naturalHeight - y)
      for (let x = 0; x < image.naturalWidth; x += tileWidth) {
        const width = Math.min(tileWidth, image.naturalWidth - x)
        context.clearRect(0, 0, width, height)
        context.drawImage(image, x, y, width, height, 0, 0, width, height)
        lowest = Math.min(lowest, canvasLowestAlpha(context, width, height))
        if (lowest < MIN_OPAQUE_ALPHA) return lowest
      }
    }
    return lowest
  } catch {
    return undefined
  }
}

interface AlphaReadback {
  resizedLowestAlpha?: number
  sourceLowestAlpha?: number
}

async function compressPicture(
  blob: Blob,
  largestSide: number,
  alpha: AlphaReadback
): Promise<Blob | null> {
  const kind = await stillImageKind(blob)
  if (!kind) return null
  const url = URL.createObjectURL(blob)
  let bitmap: ImageBitmap | undefined
  try {
    const image = await loadImage(url)
    const ratio = largestSide
      ? Math.min(1, largestSide / Math.max(image.naturalWidth, image.naturalHeight))
      : 1
    const width = Math.max(1, Math.round(image.naturalWidth * ratio))
    const height = Math.max(1, Math.round(image.naturalHeight * ratio))
    // Stay within the canvas area available on mobile engines.
    if (
      !image.naturalWidth ||
      !image.naturalHeight ||
      width * height > 16_777_216 ||
      Math.max(width, height) > 16384
    )
      return null
    if (ratio < 1 && typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(blob, {
        imageOrientation: 'from-image',
        resizeWidth: width,
        resizeHeight: height,
        resizeQuality: 'high',
      }).catch((): undefined => undefined)
    }
    const canvas = createEl('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(bitmap ?? image, 0, 0, width, height)
    bitmap?.close()
    bitmap = undefined
    const webp = await canvasToBlob(canvas, 'image/webp', 0.85)
    if (webp.type === 'image/webp') return webp
    if (kind !== 'jpeg') alpha.resizedLowestAlpha = canvasLowestAlpha(context, width, height)
    if (alpha.resizedLowestAlpha !== undefined && alpha.resizedLowestAlpha < 255) {
      const sourceAlpha = sourceLowestAlpha(image)
      alpha.sourceLowestAlpha = sourceAlpha
      const opaque = sourceAlpha !== undefined && sourceAlpha >= MIN_OPAQUE_ALPHA
      console.debug('[Abele image import] Checked picture alpha for JPEG fallback', {
        ...alpha,
        opaque,
      })
      if (!opaque) return webp.type === 'image/png' ? webp : canvasToBlob(canvas, 'image/png')
      // Fill both resampling gaps and near-opaque edges using the source colours.
      const operation = context.globalCompositeOperation
      try {
        context.globalCompositeOperation = 'destination-over'
        context.drawImage(image, 0, 0, width, height)
      } finally {
        context.globalCompositeOperation = operation
      }
    }
    return canvasToBlob(canvas, 'image/jpeg', 0.85)
  } finally {
    bitmap?.close()
    URL.revokeObjectURL(url)
  }
}

const extensions: Record<string, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
}
let pendingImport: Promise<unknown> = Promise.resolve()

/** Serialize decoding and encoding across the external attachment entry points. */
export async function normalizeImageImport(name: string, blob: Blob, largestSide?: number) {
  if (largestSide === undefined || !canCompressImport(name, blob.type))
    return normalizeHeic(name, blob)
  if (/^image\/(heif|heic)-sequence/i.test(blob.type)) return { name, blob }
  const task = pendingImport.then(async (): Promise<Awaited<ReturnType<typeof normalizeHeic>>> => {
    if (isHeicImport(name, blob.type)) {
      const prefix = await blob
        .slice(0, 256)
        .arrayBuffer()
        .catch((): null => null)
      const header = prefix && new DataView(prefix)
      if (header && header.byteLength >= 16 && header.getUint32(4) === 0x66747970) {
        const end = Math.min(header.getUint32(0), header.byteLength)
        for (let offset = 8; offset + 4 <= end; offset += offset === 8 ? 8 : 4) {
          // HEIF image sequence brands in the major or compatible brand list.
          const brand = header.getUint32(offset)
          if (brand === 0x6d736631 || brand === 0x68657663 || brand === 0x68657678)
            return { name, blob }
        }
      }
    }
    const incoming = await normalizeHeic(name, blob)
    if (incoming.unconvertedHeic) return incoming
    const converted = incoming.blob !== blob
    const alpha: AlphaReadback = {}
    try {
      const encoded = await compressPicture(incoming.blob, largestSide, alpha)
      const extension = encoded && extensions[encoded.type]
      if (
        encoded &&
        extension &&
        encoded.size > 0 &&
        (converted || encoded.size <= blob.size * 0.9)
      ) {
        return { name: name.replace(/\.[^./]+$/, '') + '.' + extension, blob: encoded }
      }
      console.debug('[Abele image import] Kept original bytes', {
        reason:
          encoded && extension && encoded.size > 0 ? 'insufficient savings' : 'no usable encoding',
        originalBytes: incoming.blob.size,
        encodedBytes: encoded?.size,
        encodedType: encoded?.type,
        ...alpha,
      })
    } catch {
      console.debug('[Abele image import] Kept original bytes', {
        reason: 'image processing failed',
        originalBytes: incoming.blob.size,
        ...alpha,
      })
    }
    return incoming
  })
  pendingImport = task.then((): undefined => undefined)
  return task
}
