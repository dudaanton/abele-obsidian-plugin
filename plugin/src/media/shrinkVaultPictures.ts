import type { App } from 'obsidian'
import { replacePicture } from '@/helpers/reduceImage'
import { MediaSourceReader } from '@/helpers/mediaReferences'
import { boundedNativeRead } from '@/sync/nativeReadDeadline'
import { vaultDisk } from '@/sync/vaultPathLinks'
import { newOriginalsFolder, shrinkOriginals } from './shrinkOriginals'
import { encodeSmaller } from './shrinkEncoding'
import {
  pictureByteLimit,
  shrinkBatch,
  type PictureResult,
  type PictureSnapshot,
} from './shrinkBatch'

export async function shrinkVaultPictures(
  app: App,
  items: readonly PictureSnapshot[],
  options: {
    largest: number
    mobile: boolean
    keep: boolean
    stopped: () => boolean
    cancelled?: () => boolean
  },
  report: (item: PictureSnapshot, result: PictureResult) => void
) {
  const { vault } = app
  const disk = vaultDisk(vault)
  const root = new MediaSourceReader(app, vault.getFiles())
  const backupRoot = newOriginalsFolder()
  const originals = shrinkOriginals(app)
  let recoveryPath: string | undefined

  async function current(item: PictureSnapshot) {
    const file = vault.getFileByPath(item.path)
    const stat = await boundedNativeRead(disk.stat(item.path), 'check picture before replacement')
    if (!stat && file) await root.checkRoot()
    return !!file && stat?.type === 'file' && stat.size === item.size && stat.mtime === item.mtime
  }

  async function readPicture(path: string, operation: string) {
    const stat = await boundedNativeRead(disk.stat(path), operation)
    if (stat?.type !== 'file' || stat.size > pictureByteLimit(options.mobile))
      throw new Error('Picture unavailable or exceeds read limit')
    return boundedNativeRead(disk.readBinary(path), operation)
  }

  let finish = await shrinkBatch(items, {
    maxBytes: pictureByteLimit(options.mobile),
    cancelled: options.cancelled,
    current,
    async read(item) {
      return readPicture(item.path, 'read picture for shrinking')
    },
    encode: (_item, source) => encodeSmaller(source, options.largest, options.mobile),
    keep: options.keep,
    async backup(item, source, bytes) {
      await originals.backup(backupRoot, item.path, source, bytes, () => {
        recoveryPath = backupRoot + '/' + item.path
      })
    },
    readBack: (item) => readPicture(item.path, 'verify written picture'),
    async confirm(item) {
      await originals.flush(item.path)
      await originals.confirm(backupRoot, item.path)
    },
    discard: (item) => originals.discard(backupRoot, item.path),
    async replace(item, source, bytes) {
      if (options.cancelled?.() || !(await current(item))) return false
      const file = vault.getFileByPath(item.path)
      return (
        !!file &&
        (await replacePicture(
          file,
          source,
          bytes,
          async () =>
            !options.cancelled?.() &&
            (await current(item)) &&
            !options.cancelled?.() &&
            file.path === item.path &&
            vault.getFileByPath(item.path) === file
        ))
      )
    },
    stopped: options.stopped,
    report(item, result) {
      recoveryPath = undefined
      report(item, result)
    },
  })
  try {
    await originals.finish()
  } catch (error) {
    // A missing summary is recoverable from the retained records.
    console.debug('[abele] Could not update picture originals summary', error)
    finish = 'storage'
  }
  return { finish, recoveryPath: finish === 'storage' ? recoveryPath : undefined }
}
