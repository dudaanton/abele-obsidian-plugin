import { isHttpUrl } from '@/helpers/resourceUrl'
import { t } from '@/i18n'
import { Notice, TFile } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'
import { sayFailure } from '@/helpers/sayFailure'
import { getAttachmentFolder } from '@/ai/tools/imageUtils'

const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'mkv', 'avi', 'ogv']
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif']
const MEDIA_EXTENSIONS = [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS]

/**
 * Find the first image/video embed in a note's content.
 * Returns the resolved TFile or null.
 */
export function findFirstMedia(
  content: string,
  sourcePath: string,
  app = GlobalStore.getInstance().app
): TFile | null {
  // Wikilink embeds: ![[path|alt]]
  const wikiRegex = /!\[\[([^\]|]+)/g
  let match: RegExpExecArray | null
  while ((match = wikiRegex.exec(content)) !== null) {
    const file = app.metadataCache.getFirstLinkpathDest(match[1], sourcePath)
    if (file instanceof TFile && MEDIA_EXTENSIONS.includes(file.extension.toLowerCase())) {
      return file
    }
  }

  // Markdown embeds: ![alt](path)
  const mdRegex = /!\[[^\]]*\]\(([^)]+)\)/g
  while ((match = mdRegex.exec(content)) !== null) {
    const path = match[1]
    if (path.startsWith('http')) continue
    const file = app.metadataCache.getFirstLinkpathDest(path, sourcePath)
    if (file instanceof TFile && MEDIA_EXTENSIONS.includes(file.extension.toLowerCase())) {
      return file
    }
  }

  return null
}

/**
 * Generate a JPEG thumbnail from the first frame of a video.
 */
async function generateVideoThumbnail(videoBuffer: ArrayBuffer): Promise<ArrayBuffer | null> {
  try {
    const blob = new Blob([videoBuffer])
    const videoUrl = URL.createObjectURL(blob)

    const video = createEl('video')
    video.src = videoUrl
    video.crossOrigin = 'anonymous'

    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve
      video.onerror = reject
      video.load()
    })

    video.currentTime = 0.5

    await new Promise((resolve) => {
      video.onseeked = resolve
    })

    const canvas = createEl('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')

    if (!ctx) {
      URL.revokeObjectURL(videoUrl)
      return null
    }

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)

    const thumbBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', 0.8)
    })

    URL.revokeObjectURL(videoUrl)

    if (!thumbBlob) return null
    return await thumbBlob.arrayBuffer()
  } catch (error) {
    console.error('Failed to generate video thumbnail:', error)
    return null
  }
}

/**
 * Set a media file as the cover of a note.
 * For videos, generates a thumbnail first.
 */
export async function setCoverFromMedia(
  mediaFile: TFile | string,
  noteFile: TFile,
  signal?: AbortSignal,
  app = GlobalStore.getInstance().app
): Promise<void> {
  signal?.throwIfAborted()

  let coverPath: string

  if (typeof mediaFile === 'string') {
    if (!isHttpUrl(mediaFile)) throw new Error('Invalid HTTP(S) cover address')
    coverPath = mediaFile
  } else if (VIDEO_EXTENSIONS.includes(mediaFile.extension.toLowerCase())) {
    const videoBuffer = await app.vault.readBinary(mediaFile)
    const thumbBuffer = await generateVideoThumbnail(videoBuffer)
    signal?.throwIfAborted()
    if (!thumbBuffer) {
      new Notice(t('screens.gallery.coverFrameFailed'))
      return
    }

    const folder = await getAttachmentFolder(signal, app)
    const baseName = mediaFile.basename + '-cover'
    const basePath = folder ? `${folder}/${baseName}.jpg` : `${baseName}.jpg`

    let targetPath = basePath
    let counter = 1
    while (app.vault.getAbstractFileByPath(targetPath)) {
      targetPath = folder ? `${folder}/${baseName} ${counter}.jpg` : `${baseName} ${counter}.jpg`
      counter++
    }

    signal?.throwIfAborted()
    await app.vault.createBinary(targetPath, thumbBuffer)
    coverPath = targetPath
  } else {
    coverPath = mediaFile.path
  }

  signal?.throwIfAborted()
  await app.fileManager.processFrontMatter(noteFile, (frontmatter) => {
    signal?.throwIfAborted()
    frontmatter.cover = coverPath
  })

  new Notice(t('screens.gallery.coverSet'))
}

/** A cover chosen by hand: a failure is said on screen. A script is given the error instead. */
export const chooseCover = (mediaFile: TFile | string, noteFile: TFile): Promise<void> =>
  sayFailure('area.coverNotSet', () => setCoverFromMedia(mediaFile, noteFile))

/**
 * Command: set cover from the first image/video in the current note.
 */
export async function setCoverFromFirstMedia(): Promise<void> {
  const { app } = GlobalStore.getInstance()
  const noteFile = app.workspace.getActiveFile()
  if (!noteFile) {
    new Notice(t('screens.gallery.noActiveFile'))
    return
  }

  const content = await sayFailure('area.coverNotSet', () => app.vault.cachedRead(noteFile))
  const mediaFile = findFirstMedia(content, noteFile.path)

  if (!mediaFile) {
    new Notice(t('screens.gallery.noMediaInNote'))
    return
  }

  await chooseCover(mediaFile, noteFile)
}
