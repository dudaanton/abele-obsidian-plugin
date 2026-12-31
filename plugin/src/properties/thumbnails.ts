/**
 * The small picture on a file card: the image itself, a book's cover, a PDF's first page, a
 * note's own `cover`. Anything else has none, and the card shows only its icon.
 *
 * A book or a PDF is read whole to find its picture, so each is found once per version of the
 * file while cached. Failures are cached as no picture.
 */
import { loadPdfJs, TFile, type App } from 'obsidian'
import { EPUB } from '@/vendor/foliate-js/epub.js'
import { isZip, openZip } from '@/reader/zipLoader'
import { coverLink, resourceUrl } from '@/helpers/resourceUrl'
import { fileKind } from './values'
import { vaultUrl } from '@/helpers/vaultUrl'

/** Past this a file is not opened for its picture: a card is not worth reading 200 MB. */
const MAX_BYTES = 150 * 1024 * 1024
/** Wide enough for a card's thumbnail on a sharp screen, small enough to keep many of. */
const PAGE_WIDTH = 160

const MAX_ENTRIES = 96
interface Entry {
  path: string
  pending: Promise<string | null>
  users: number
  superseded: boolean
  objectUrl?: string
}
const found = new Map<string, Entry>()

function drop(key: string, entry: Entry): void {
  found.delete(key)
  if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl)
}

function prune(): void {
  for (const [key, entry] of found) {
    if (!entry.users && (entry.superseded || found.size > MAX_ENTRIES)) drop(key, entry)
  }
}

/** A URL for the file's picture, or null when it has none. */
export function thumbnailOf(
  app: App,
  file: TFile,
  registerRelease?: (release: () => void) => void
): Promise<string | null> {
  const kind = fileKind(file.extension)
  if (kind === 'image') return Promise.resolve(vaultUrl(app, file))
  if (kind === 'note') {
    const cover = coverLink(app.metadataCache.getFileCache(file)?.frontmatter?.cover)
    return Promise.resolve(cover ? (resourceUrl(cover, file.path) ?? null) : null)
  }
  if (kind !== 'epub' && kind !== 'pdf') return Promise.resolve(null)
  if (file.stat.size > MAX_BYTES) return Promise.resolve(null)

  const key = `${file.path}|${file.stat.mtime}|${file.stat.size}`
  let entry = found.get(key)
  if (!entry) {
    for (const old of found.values()) {
      if (old.path === file.path) old.superseded = true
    }
    const created: Entry = {
      path: file.path,
      users: 0,
      superseded: false,
      pending: (kind === 'epub' ? epubCover(app, file) : pdfFirstPage(app, file))
        .then((picture) => {
          if (found.get(key) !== created) return null
          if (picture === null) return null
          if (typeof picture === 'string') return picture
          created.objectUrl = URL.createObjectURL(picture)
          return created.objectUrl
        })
        .catch((err: unknown): null => {
          console.debug('[Abele] no picture for', file.path, err)
          return null
        }),
    }
    found.set(key, created)
    entry = created
  }
  if (registerRelease) {
    const held = entry
    held.users++
    registerRelease(() => {
      held.users--
      prune()
    })
  }
  prune()
  return entry.pending
}

async function epubCover(app: App, file: TFile): Promise<Blob | null> {
  const data = new Uint8Array(await app.vault.readBinary(file))
  if (!isZip(data)) return null
  const zip = openZip(data)
  const book = await new EPUB({
    loadText: zip.loadText,
    loadBlob: zip.loadBlob,
    getSize: zip.getSize,
  }).init()
  const getCover = (book as unknown as { getCover?: () => Promise<Blob | null> }).getCover
  const blob = await getCover?.call(book)
  // Only a picture: a cover declared as anything else is not put in an <img>.
  if (!blob || !/^image\//.test(blob.type)) return null
  return blob
}

interface PdfPage {
  getViewport(o: { scale: number }): { width: number; height: number }
  render(o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): {
    promise: Promise<void>
  }
}

async function pdfFirstPage(app: App, file: TFile): Promise<string | null> {
  const lib = (await loadPdfJs()) as {
    getDocument?: (o: Record<string, unknown>) => {
      promise: Promise<{ getPage(n: number): Promise<PdfPage>; destroy(): Promise<void> }>
    }
  }
  if (!lib?.getDocument) return null
  const data = new Uint8Array(await app.vault.readBinary(file))
  const pdf = await lib.getDocument({
    data,
    isEvalSupported: false,
    enableXfa: false,
    enableScripting: false,
    disableAutoFetch: true,
  }).promise
  try {
    const page = await pdf.getPage(1)
    const unit = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: PAGE_WIDTH / unit.width })
    const canvas = activeWindow.createEl('canvas')
    try {
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const context = canvas.getContext('2d')
      if (!context) return null
      await page.render({ canvasContext: context, viewport }).promise
      return canvas.toDataURL('image/jpeg', 0.8)
    } finally {
      canvas.width = 0
      canvas.height = 0
    }
  } finally {
    void pdf.destroy()
  }
}

/** Lets go of every picture made from a book, when the plugin unloads. */
export function forgetThumbnails(): void {
  for (const [key, entry] of found) drop(key, entry)
}
