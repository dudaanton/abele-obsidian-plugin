/** Small, shared previews for local photos. The viewer keeps using the original vault URL. */
type PhotoFile = { path: string; stat: { mtime: number; size: number } }
type Resize = (bytes: ArrayBuffer) => Promise<string | null>

type Entry = { preview: Promise<string | null>; refs: number; cancel?: () => void }
const cache = new Map<string, Entry>()
const MAX_ENTRIES = 96
const MIN_BYTES = 512_000
const jobs: Array<() => void> = []
let active = 0
let generation = 0
const HEADER_SCAN_LIMIT = 64 * 1024
const failedPreviews = new Set<string>()
// A newly created vault file can reuse the same path and stat as a deleted one.
const fileIds = new WeakMap<PhotoFile, number>()
let nextFileId = 0

function logPreviewFailure(version: string, path: string, error: unknown): void {
  if (failedPreviews.has(version)) return
  failedPreviews.add(version)
  if (failedPreviews.size > MAX_ENTRIES) {
    const oldest = failedPreviews.values().next().value
    if (oldest !== undefined) failedPreviews.delete(oldest)
  }
  console.debug('Gallery preview unavailable; using original image', path, error)
}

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

function schedule(work: () => Promise<string | null>, signal: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    const start = () => {
      signal.removeEventListener('abort', cancel)
      active++
      void work()
        .then(resolve, () => resolve(null))
        .finally(() => {
          active--
          jobs.shift()?.()
        })
    }
    const cancel = () => {
      const index = jobs.indexOf(start)
      if (index >= 0) jobs.splice(index, 1)
      resolve(null)
    }
    if (active < 2) start()
    else {
      jobs.push(start)
      signal.addEventListener('abort', cancel, { once: true })
    }
  })
}

export function needsGalleryThumbnail(file: PhotoFile): boolean {
  return file.stat.size >= MIN_BYTES && /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.path)
}

function previewVersion(file: PhotoFile): string {
  let id = fileIds.get(file)
  if (id === undefined) {
    id = ++nextFileId
    fileIds.set(file, id)
  }
  return `${id}\0${file.path}\0${file.stat.mtime}\0${file.stat.size}`
}

export function galleryThumbnailKey(file: PhotoFile, edge = 768): string {
  return `${previewVersion(file)}\0${edge}`
}

export function clearGalleryThumbnails(): void {
  generation++
  for (const entry of cache.values()) {
    entry.cancel?.()
    void entry.preview.then((url): void => {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
    })
  }
  cache.clear()
  failedPreviews.clear()
}

function prune(): void {
  for (const [key, entry] of cache) {
    if (cache.size <= MAX_ENTRIES) break
    if (entry.refs > 0) continue
    cache.delete(key)
    entry.cancel?.()
    void entry.preview.then((url): void => {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
    })
  }
}

export function releaseGalleryThumbnail(key: string): void {
  const entry = cache.get(key)
  if (!entry) return
  entry.refs = Math.max(0, entry.refs - 1)
  if (!entry.refs && entry.cancel) {
    cache.delete(key)
    entry.cancel()
  }
  prune()
}

export const PICKER_THUMBNAIL_EDGE = 256

export function galleryThumbnail(
  file: PhotoFile,
  read: () => Promise<ArrayBuffer>,
  resize?: Resize,
  retain = false,
  edge = 768
): Promise<string | null> {
  const path = file.path
  const version = previewVersion(file)
  const key = galleryThumbnailKey(file, edge)
  const hit = cache.get(key)
  if (hit !== undefined) {
    if (retain) hit.refs++
    return hit.preview
  }
  const started = generation
  const controller = new AbortController()
  const cancelled = () => controller.signal.aborted || started !== generation
  const pending = schedule(async () => {
    if (cancelled()) return null
    try {
      const bytes = await read()
      if (cancelled() || isAnimatedGalleryImage(bytes, path)) return null
      const url = await (resize ? resize(bytes) : resizeGalleryPhoto(bytes, path, edge))
      if (!cancelled()) return url
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
      return null
    } catch (error) {
      if (!cancelled()) logPreviewFailure(version, path, error)
      return null
    }
  }, controller.signal)
  const entry: Entry = { preview: pending, refs: retain ? 1 : 0 }
  if (edge === PICKER_THUMBNAIL_EDGE) entry.cancel = () => controller.abort()
  void pending.then(() => {
    delete entry.cancel
  })
  cache.set(key, entry)
  prune()
  return pending
}

async function resizeGalleryPhoto(
  bytes: ArrayBuffer,
  path: string,
  edge: number
): Promise<string | null> {
  if (typeof createImageBitmap !== 'function') throw new Error('Image bitmap decoding unavailable')
  let bitmap: ImageBitmap | null = null
  let canvas: HTMLCanvasElement | undefined
  try {
    const type = /\.png$/i.test(path)
      ? 'image/png'
      : /\.webp$/i.test(path)
        ? 'image/webp'
        : /\.avif$/i.test(path)
          ? 'image/avif'
          : /\.heif$/i.test(path)
            ? 'image/heif'
            : /\.heic$/i.test(path)
              ? 'image/heic'
              : 'image/jpeg'
    const source = new Blob([bytes], { type })
    try {
      bitmap = await createImageBitmap(source, { resizeWidth: edge, resizeQuality: 'high' })
    } catch {
      bitmap = await createImageBitmap(source)
    }
    canvas = createEl('canvas')
    const output = canvas
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas context unavailable')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const format = /\.png$/i.test(path)
      ? 'image/png'
      : /\.(webp|avif)$/i.test(path)
        ? 'image/webp'
        : 'image/jpeg'
    const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, format, 0.82))
    if (!blob) throw new Error('Preview encoding unavailable')
    return URL.createObjectURL(blob)
  } finally {
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
    bitmap?.close()
  }
}
