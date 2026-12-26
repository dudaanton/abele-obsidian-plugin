import { AbeleConfig } from '@/services/AbeleConfig'
import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import { logicalPathExists } from '@/sync/external/destination'
import { Notice, TFile, type App } from 'obsidian'
import { isHeicImport, normalizeImageImport } from './imageImport'

/** Obsidian adapter: try native conversion, then store under a collision-free filename. */
export async function createImportedBinary(
  app: App,
  path: string,
  blob: Blob,
  signal?: AbortSignal,
  external = false
): Promise<TFile> {
  signal?.throwIfAborted()
  const incoming = await normalizeImageImport(
    path,
    blob,
    external ? externalImageSize() : undefined
  )
  signal?.throwIfAborted()
  if (incoming.unconvertedHeic) unsupportedHeicNotice(incoming.unconvertedHeic)
  return storeIncoming(app, incoming, signal)
}

export function unsupportedHeicNotice(error: Error): void {
  const reason = errorWords(error)
  new Notice(
    reason === t('screens.said.heic')
      ? `${reason}. ${t('screens.gallery.heicKept')}`
      : t('screens.gallery.heicConversionFailed', { reason })
  )
}

export async function storeIncoming(
  app: App,
  incoming: { name: string; blob: Blob },
  signal?: AbortSignal
): Promise<TFile> {
  const bytes = await incoming.blob.arrayBuffer()
  signal?.throwIfAborted()
  let target = incoming.name
  let counter = 1
  while (logicalPathExists(app, target)) {
    const dot = incoming.name.lastIndexOf('.')
    const base = dot > incoming.name.lastIndexOf('/') ? incoming.name.slice(0, dot) : incoming.name
    const ext = dot > incoming.name.lastIndexOf('/') ? incoming.name.slice(dot) : ''
    target = `${base} ${counter++}${ext}`
  }
  signal?.throwIfAborted()
  return app.vault.createBinary(target, bytes)
}

/** Keep vault originals; use a PNG copy when native conversion works, otherwise reuse the file. */
export async function imageFileForImport(app: App, file: TFile): Promise<TFile> {
  if (!isHeicImport(file.path)) return file
  const incoming = await normalizeImageImport(
    file.path,
    new Blob([await app.vault.readBinary(file)], { type: 'image/heic' })
  )
  if (incoming.unconvertedHeic) {
    unsupportedHeicNotice(incoming.unconvertedHeic)
    return file
  }
  return storeIncoming(app, incoming)
}

export function externalImageSize(): number | undefined {
  const config = AbeleConfig.getInstance()
  return config.compressPastedImages ? config.pastedImageLargestSide : undefined
}

export async function processImportNote(app: App, note: TFile, change: (text: string) => string) {
  if (app.vault.getAbstractFileByPath(note.path) !== note)
    throw new Error('The receiving note is no longer available')
  await app.vault.process(note, change)
}
