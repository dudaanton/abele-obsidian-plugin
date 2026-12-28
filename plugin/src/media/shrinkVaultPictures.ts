import type { App } from 'obsidian'
import { replacePicture } from '@/helpers/reduceImage'
import { MediaSourceReader } from '@/helpers/mediaReferences'
import { equalMediaBytes } from '@/helpers/mediaDeduplication'
import { boundedNativeRead } from '@/sync/nativeReadDeadline'
import { ensureVaultDirectory, vaultDisk } from '@/sync/vaultPathLinks'
import { encodeSmaller } from './shrinkEncoding'
import { shrinkBatch, type PictureResult, type PictureSnapshot } from './shrinkBatch'

export async function shrinkVaultPictures(
  app: App,
  items: readonly PictureSnapshot[],
  options: { largest: number; mobile: boolean; keep: boolean; stopped: () => boolean },
  report: (item: PictureSnapshot, result: PictureResult) => void
) {
  const { vault } = app
  const disk = vaultDisk(vault)
  const root = new MediaSourceReader(app, vault.getFiles())
  const backupRoot = `.trash/shrink-pictures-${new Date().toISOString().replaceAll(':', '-')}-${crypto.randomUUID()}`

  async function current(item: PictureSnapshot) {
    const file = vault.getFileByPath(item.path)
    const stat = await boundedNativeRead(disk.stat(item.path), 'check picture before replacement')
    if (!stat && file) await root.checkRoot()
    return !!file && stat?.type === 'file' && stat.size === item.size && stat.mtime === item.mtime
  }

  return shrinkBatch(items, {
    current,
    async read(item) {
      return boundedNativeRead(disk.readBinary(item.path), 'read picture for shrinking')
    },
    encode: (item, source) => encodeSmaller(source, item.kind, options.largest, options.mobile),
    backup: options.keep
      ? async (item, source) => {
          const target = backupRoot + '/' + item.path
          await ensureVaultDirectory(disk, target.slice(0, target.lastIndexOf('/')))
          await disk.writeBinary(target, source)
          const backup = await boundedNativeRead(disk.readBinary(target), 'verify picture backup')
          if (!equalMediaBytes(backup, source))
            throw new Error('Picture backup differs from source')
        }
      : undefined,
    async replace(item, source, bytes) {
      if (!(await current(item))) return false
      const file = vault.getFileByPath(item.path)
      return (
        !!file &&
        (await replacePicture(
          file,
          source,
          bytes,
          async () =>
            (await current(item)) &&
            file.path === item.path &&
            vault.getFileByPath(item.path) === file
        ))
      )
    },
    stopped: options.stopped,
    report,
  })
}
