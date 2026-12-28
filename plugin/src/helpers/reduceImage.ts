import { canvasToBlob, loadImage } from '@/media/imageImport'
import { TFile, type Vault } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import { boundedNativeRead, NativeReadTimeout } from '@/sync/nativeReadDeadline'
import { VIDEO_EXTENSIONS } from '@/media/extensions'
import { equalMediaBytes } from './mediaDeduplication'

const MAX_DIM = 2000

/** What a picture is written back as, or null when a canvas can only spoil it. */
function pictureMime(extension: string): string | null {
  const kind = extension.toLowerCase()
  // Some engines load a video as an image: one frame of it would replace the whole film.
  if (VIDEO_EXTENSIONS.includes(kind)) return null
  switch (kind) {
    case 'png':
      return 'image/png'
    case 'webp':
      return 'image/webp'
    // One frame of an animation, and pixels in place of shapes.
    case 'gif':
    case 'svg':
      return null
    default:
      return 'image/jpeg'
  }
}

/** Whether a picture of this kind can be redrawn over itself at all. */
export function canRewritePicture(file: TFile): boolean {
  return pictureMime(file.extension) !== null
}

/**
 * The canvas in the file's own format, or null when it cannot be had: writing it then would put
 * another format's bytes under the file's name.
 */
export async function encodePicture(
  canvas: HTMLCanvasElement,
  file: TFile,
  quality: number
): Promise<Blob | null> {
  const mime = pictureMime(file.extension)
  if (!mime) return null
  const blob = await canvasToBlob(canvas, mime, mime === 'image/png' ? undefined : quality)
  // An engine without a WebP encoder answers with a PNG instead of failing.
  if (mime === 'image/webp' && blob.type !== mime) return null
  return blob
}

export async function matchesPicture(
  file: TFile,
  from: ArrayBuffer,
  current?: () => Promise<boolean>
): Promise<boolean> {
  const { vault } = GlobalStore.getInstance().app
  if (current && !(await current())) return false
  const actual = await boundedNativeRead(
    vault.readBinary(file),
    'verify picture before replacement'
  ).catch(async (error: unknown): Promise<ArrayBuffer | null> => {
    if (!(error instanceof NativeReadTimeout) && current && !(await current())) return null
    throw error
  })
  if (!actual || !equalMediaBytes(actual, from)) return false
  return !current || (await current())
}

/**
 * Writes a redrawn picture over the one it was made from. False, with nothing written, when the
 * file is another picture by now: drawing takes a while, and a sync may land in it.
 */
export async function replacePicture(
  file: TFile,
  from: ArrayBuffer,
  redrawn: ArrayBuffer,
  current?: () => Promise<boolean>
): Promise<boolean> {
  const { vault } = GlobalStore.getInstance().app
  if (!(await matchesPicture(file, from, current))) return false
  await writePictureBytes(vault, file, redrawn)
  return true
}

export function writePictureBytes(vault: Vault, file: TFile, bytes: ArrayBuffer) {
  return vault.modifyBinary(file, bytes)
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export interface ReduceResult {
  reduced: boolean
  /** The file was left alone because its format could not be kept. */
  formatKept?: boolean
  /** The file was left alone because it became another picture meanwhile. */
  changed?: boolean
  originalSize: number
  newSize: number
}

/** Re-encode image at reduced quality/size. Returns whether it was actually reduced. */
export async function reduceImageFile(file: TFile): Promise<ReduceResult> {
  const leftAlone = {
    reduced: false,
    formatKept: true,
    originalSize: file.stat.size,
    newSize: file.stat.size,
  }
  if (!canRewritePicture(file)) return leftAlone

  const { app } = GlobalStore.getInstance()
  const buffer = await app.vault.readBinary(file)
  const blob = new Blob([buffer])
  const imgUrl = URL.createObjectURL(blob)

  try {
    const img = await loadImage(imgUrl)
    let width = img.naturalWidth
    let height = img.naturalHeight

    if (width > MAX_DIM || height > MAX_DIM) {
      const ratio = Math.min(MAX_DIM / width, MAX_DIM / height)
      width = Math.round(width * ratio)
      height = Math.round(height * ratio)
    }

    const canvas = createEl('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, width, height)

    const reducedBlob = await encodePicture(canvas, file, 0.8)
    if (!reducedBlob) return leftAlone
    const reducedBuffer = await reducedBlob.arrayBuffer()

    if (reducedBuffer.byteLength >= buffer.byteLength) {
      return { reduced: false, originalSize: buffer.byteLength, newSize: buffer.byteLength }
    }

    if (!(await replacePicture(file, buffer, reducedBuffer)))
      return { ...leftAlone, formatKept: false, changed: true }
    return { reduced: true, originalSize: buffer.byteLength, newSize: reducedBuffer.byteLength }
  } finally {
    URL.revokeObjectURL(imgUrl)
  }
}
