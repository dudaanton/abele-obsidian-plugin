/** Small, shared previews for local photos. The viewer keeps using the original vault URL. */
type PhotoFile = { path: string; stat: { mtime: number; size: number } }
type Resize = (bytes: ArrayBuffer) => Promise<string | null>

type Entry = { preview: Promise<string | null>; refs: number }
const cache = new Map<string, Entry>()
const MAX_ENTRIES = 96
const MIN_BYTES = 512_000
const jobs: Array<() => void> = []
let active = 0
const HEADER_SCAN_LIMIT = 64 * 1024

function matches(bytes: Uint8Array, offset: number, signature: string): boolean {
  if (offset + signature.length > bytes.length) return false
  for (let i = 0; i < signature.length; i++)
    if (bytes[offset + i] !== signature.charCodeAt(i)) return false
  return true
}

/** A true result also covers incomplete headers; keeping the original preserves animation. */
export function isAnimatedGalleryImage(buffer: ArrayBuffer, path: string): boolean {
  const bytes = new Uint8Array(buffer)
  if (matches(bytes, 0, 'GIF87a') || matches(bytes, 0, 'GIF89a')) return true
  if (matches(bytes, 0, '\x89PNG\r\n\x1a\n')) {
    let offset = 8
    const limit = Math.min(bytes.length, HEADER_SCAN_LIMIT)
    while (offset + 12 <= limit) {
      const length =
        (bytes[offset] * 0x1000000 +
          (bytes[offset + 1] << 16) +
          (bytes[offset + 2] << 8) +
          bytes[offset + 3]) >>>
        0
      if (matches(bytes, offset + 4, 'acTL')) return true
      if (matches(bytes, offset + 4, 'IDAT') || matches(bytes, offset + 4, 'IEND')) return false
      offset += length + 12
    }
    return true
  }
  if (matches(bytes, 0, 'RIFF') && matches(bytes, 8, 'WEBP')) {
    let offset = 12
    const limit = Math.min(bytes.length, HEADER_SCAN_LIMIT)
    while (offset + 8 <= limit) {
      const length =
        (bytes[offset + 4] |
          (bytes[offset + 5] << 8) |
          (bytes[offset + 6] << 16) |
          (bytes[offset + 7] << 24)) >>>
        0
      if (matches(bytes, offset, 'ANIM') || matches(bytes, offset, 'ANMF')) return true
      if (matches(bytes, offset, 'VP8X'))
        return offset + 9 > bytes.length || (bytes[offset + 8] & 0x02) !== 0
      if (matches(bytes, offset, 'VP8 ') || matches(bytes, offset, 'VP8L')) return false
      offset += 8 + length + (length & 1)
    }
    return true
  }
  return /\.gif$/i.test(path)
}

function schedule(work: () => Promise<string | null>): Promise<string | null> {
  return new Promise((resolve) => {
    const start = () => {
      active++
      void work()
        .then(resolve, () => resolve(null))
        .finally(() => {
          active--
          jobs.shift()?.()
        })
    }
    if (active < 2) start()
    else jobs.push(start)
  })
}

export function needsGalleryThumbnail(file: PhotoFile): boolean {
  return file.stat.size >= MIN_BYTES && /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.path)
}

export function galleryThumbnailKey(file: PhotoFile): string {
  return `${file.path}\0${file.stat.mtime}\0${file.stat.size}`
}

export function clearGalleryThumbnails(): void {
  for (const entry of cache.values())
    void entry.preview.then((url): void => {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
    })
  cache.clear()
}

function prune(): void {
  for (const [key, entry] of cache) {
    if (cache.size <= MAX_ENTRIES) break
    if (entry.refs > 0) continue
    cache.delete(key)
    void entry.preview.then((url): void => {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
    })
  }
}

export function releaseGalleryThumbnail(key: string): void {
  const entry = cache.get(key)
  if (!entry) return
  entry.refs = Math.max(0, entry.refs - 1)
  prune()
}

export function galleryThumbnail(
  file: PhotoFile,
  read: () => Promise<ArrayBuffer>,
  resize: Resize = (bytes) => resizeGalleryPhoto(bytes, file.path),
  retain = false
): Promise<string | null> {
  const key = galleryThumbnailKey(file)
  const hit = cache.get(key)
  if (hit !== undefined) {
    if (retain) hit.refs++
    return hit.preview
  }
  const pending = schedule(() =>
    read().then((bytes) => (isAnimatedGalleryImage(bytes, file.path) ? null : resize(bytes)))
  )
  cache.set(key, { preview: pending, refs: retain ? 1 : 0 })
  prune()
  return pending
}

async function resizeGalleryPhoto(bytes: ArrayBuffer, path: string): Promise<string | null> {
  if (typeof createImageBitmap !== 'function') return null
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(new Blob([bytes]), { resizeWidth: 768, resizeQuality: 'high' })
    const canvas = createEl('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(bitmap, 0, 0)
    const format = /\.png$/i.test(path)
      ? 'image/png'
      : /\.(webp|avif)$/i.test(path)
        ? 'image/webp'
        : 'image/jpeg'
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format, 0.82))
    return blob ? URL.createObjectURL(blob) : null
  } catch {
    return null
  } finally {
    bitmap?.close()
  }
}
