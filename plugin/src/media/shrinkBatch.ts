import { equalMediaBytes } from '@/helpers/mediaDeduplication'

export type PictureKind = 'jpeg' | 'png' | 'webp'
export type PictureReason =
  | 'changed'
  | 'animated'
  | 'tooLarge'
  | 'small'
  | 'unsupported'
  | 'orientation'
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

async function shrinkOne(item: PictureSnapshot, port: BatchPort): Promise<PictureResult> {
  if (!(await port.current(item))) return { reason: 'changed' }
  const source = await port
    .read(item)
    .catch(async (error: unknown): Promise<ArrayBuffer | null> => {
      if (await port.current(item)) throw error
      return null
    })
  if (!source || source.byteLength !== item.size) return { reason: 'changed' }
  const result = await port.encode(item, source)
  if ('reason' in result) return result
  if (!(await port.current(item))) return { reason: 'changed' }
  const bytes = result.bytes
  const published = await publishShrunkPicture(
    {
      backup: () => port.backup(item, source, bytes),
      replace: () => port.replace(item, source, bytes),
      readBack: () => port.readBack(item),
      discard: () => port.discard(item),
    },
    bytes,
    port.keep
  )
  if (!published) return { reason: 'changed' }
  return { saved: source.byteLength - result.bytes.byteLength }
}

export async function shrinkBatch(items: readonly PictureSnapshot[], port: BatchPort) {
  for (const item of items) {
    if (port.stopped()) return 'stopped'
    try {
      port.report(item, await shrinkOne(item, port))
    } catch (error) {
      console.debug('[abele] Picture storage operation failed', error)
      return 'storage'
    }
  }
  return 'complete'
}

interface PublicationPort {
  backup(): Promise<void>
  replace(): Promise<boolean>
  readBack(): Promise<ArrayBuffer>
  discard(): Promise<void>
}

export async function publishShrunkPicture(
  port: PublicationPort,
  bytes: ArrayBuffer,
  keep: boolean
) {
  await port.backup()
  if (!(await port.replace())) return false
  if (!equalMediaBytes(await port.readBack(), bytes))
    throw new Error('Written picture differs from replacement')
  if (!keep) await port.discard()
  return true
}
