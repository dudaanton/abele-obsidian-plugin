/** Small, shared previews for local photos. The viewer keeps using the original vault URL. */
type PhotoFile = { path: string; stat: { mtime: number; size: number } }
type Resize = (bytes: ArrayBuffer) => Promise<string | null>

type Entry = { preview: Promise<string | null>; refs: number }
const cache = new Map<string, Entry>()
const MAX_ENTRIES = 96
const MIN_BYTES = 512_000
const jobs: Array<() => void> = []
let active = 0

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
  const pending = schedule(() => read().then(resize))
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
