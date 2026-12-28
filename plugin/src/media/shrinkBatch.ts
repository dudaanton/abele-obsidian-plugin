import { comparePictureBytes } from './comparePictureBytes'
import { yieldSyncTask } from '@/sync/syncTaskBudget'

export type PictureKind = 'jpeg' | 'png' | 'webp'
export type PictureReason =
  | 'changed'
  | 'separately'
  | 'animated'
  | 'tooLarge'
  | 'small'
  | 'unsupported'
  | 'orientation'
  | 'captureMetadata'
  | 'xmpCaptureMetadata'
  | 'highPrecision'
  | 'cmyk'
export type PictureResult = { reason: PictureReason } | { saved: number }

export interface PictureSnapshot {
  path: string
  kind: PictureKind
  size: number
  mtime: number
}

interface BatchPort {
  current(item: PictureSnapshot): Promise<boolean>
  read(item: PictureSnapshot): Promise<ArrayBuffer>
  encode(
    item: PictureSnapshot,
    source: ArrayBuffer
  ): Promise<{ bytes: ArrayBuffer } | { reason: PictureReason }>
  backup(item: PictureSnapshot, source: ArrayBuffer, replacement: ArrayBuffer): Promise<void>
  readBack(item: PictureSnapshot): Promise<ArrayBuffer>
  discard(item: PictureSnapshot): Promise<void>
  keep: boolean
  prepare?(item: PictureSnapshot, source: ArrayBuffer): Promise<boolean>
  onStorageError?(error: unknown): void
  maxBytes?: number
  cancelled?(): boolean
  confirm?(item: PictureSnapshot): Promise<void>
  replace(item: PictureSnapshot, source: ArrayBuffer, bytes: ArrayBuffer): Promise<boolean>
  stopped(): boolean
  report(item: PictureSnapshot, result: PictureResult): void
}

export function pictureKind(extension: string): PictureKind | undefined {
  switch (extension.toLowerCase()) {
    case 'jpg':
    case 'jpeg':
      return 'jpeg'
    case 'png':
      return 'png'
    case 'webp':
      return 'webp'
  }
}

export const PICTURE_PREVIEW_BYTE_LIMIT = 30_000_000

export const pictureByteLimit = (mobile: boolean) => (mobile ? 60_000_000 : 250_000_000)

async function shrinkOne(item: PictureSnapshot, port: BatchPort): Promise<PictureResult> {
  if (port.maxBytes !== undefined && item.size > port.maxBytes) return { reason: 'tooLarge' }
  if (!(await port.current(item)) || port.cancelled?.()) return { reason: 'changed' }
  const source = await port
    .read(item)
    .catch(async (error: unknown): Promise<ArrayBuffer | null> => {
      if ((error as { code?: string })?.code !== 'ENOENT' || (await port.current(item))) throw error
      return null
    })
  if (!source || source.byteLength !== item.size) return { reason: 'changed' }
  if (port.cancelled?.()) return { reason: 'changed' }
  await yieldSyncTask()
  if (port.cancelled?.()) return { reason: 'changed' }
  const result = await port.encode(item, source)
  if ('reason' in result) return result
  if (port.cancelled?.() || !(await port.current(item))) return { reason: 'changed' }
  if (port.cancelled?.()) return { reason: 'changed' }
  if (port.prepare && !(await port.prepare(item, source))) return { reason: 'changed' }
  const bytes = result.bytes
  const published = await publishShrunkPicture(
    {
      backup: () => port.backup(item, source, bytes),
      replace: () =>
        port.cancelled?.() ? Promise.resolve(false) : port.replace(item, source, bytes),
      confirm: () => port.confirm?.(item),
      readBack: () => port.readBack(item),
      discard: () => port.discard(item),
    },
    bytes,
    port.keep
  )
  if (!published) return { reason: 'changed' }
  return { saved: source.byteLength - result.bytes.byteLength }
}

export async function shrinkBatch(
  items: readonly PictureSnapshot[],
  port: BatchPort
): Promise<'complete' | 'stopped' | 'storage'> {
  const paths = new Map<string, string>()
  for (const item of items) {
    await yieldSyncTask()
    if (port.stopped() || port.cancelled?.()) return 'stopped'
    const normalized = item.path.normalize('NFC')
    const previous = paths.get(normalized)
    if (previous !== undefined && previous !== item.path) {
      port.report(item, { reason: 'separately' })
      continue
    }
    paths.set(normalized, item.path)
    try {
      port.report(item, await shrinkOne(item, port))
    } catch (error) {
      console.debug('[abele] Picture storage operation failed', error)
      port.onStorageError?.(error)
      return 'storage'
    }
  }
  return port.cancelled?.() ? 'stopped' : 'complete'
}

export class PictureWriteNotStarted extends Error {}

interface PublicationPort {
  backup(): Promise<void>
  replace(): Promise<boolean>
  readBack(): Promise<ArrayBuffer>
  confirm?(): Promise<void> | undefined
  discard(): Promise<void>
}

export async function publishShrunkPicture(
  port: PublicationPort,
  bytes: ArrayBuffer,
  keep: boolean
) {
  await port.backup()
  const replaced = await port.replace().catch(async (error: unknown) => {
    if (error instanceof PictureWriteNotStarted) await port.discard()
    throw error
  })
  if (!replaced) {
    await port.discard()
    return false
  }
  if (!(await comparePictureBytes(await port.readBack(), bytes)))
    throw new Error('Written picture differs from replacement')
  await port.confirm?.()
  if (!keep) await port.discard()
  return true
}
