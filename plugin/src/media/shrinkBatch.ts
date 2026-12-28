export type PictureKind = 'jpeg' | 'png' | 'webp'
export type PictureReason = 'changed' | 'animated' | 'tooLarge' | 'small' | 'unsupported'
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
  backup?(item: PictureSnapshot, source: ArrayBuffer): Promise<void>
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
  const source = await port.read(item).catch(async (error: unknown) => {
    if (await port.current(item)) throw error
    return null
  })
  if (!source || source.byteLength !== item.size) return { reason: 'changed' }
  const result = await port.encode(item, source)
  if ('reason' in result) return result
  if (!(await port.current(item))) return { reason: 'changed' }
  await port.backup?.(item, source)
  if (!(await port.replace(item, source, result.bytes))) return { reason: 'changed' }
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
