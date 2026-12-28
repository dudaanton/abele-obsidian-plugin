import type { App } from 'obsidian'
import { writePictureBytes } from '@/helpers/reduceImage'
import { MediaSourceReader } from '@/helpers/mediaReferences'
import { boundedNativeRead, NativeReadTimeout } from '@/sync/nativeReadDeadline'
import { vaultDisk, withVaultAdapterWriteLease } from '@/sync/vaultPathLinks'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'
import { newOriginalsFolder, shrinkOriginals } from './shrinkOriginals'
import { encodeSmaller } from './shrinkEncoding'
import { comparePictureBytes } from './comparePictureBytes'
import { pictureWriteWatchdog, PictureWriteUnsettled } from './shrinkWork'
import {
  pictureByteLimit,
  PictureWriteNotStarted,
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
    stopSignal?: AbortSignal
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
  let recoveryItem: string | undefined
  let timedOut = false
  let watchdog = pictureWriteWatchdog(vault, options.stopSignal)
  let writeVault = vault
  const nativeMtimes = new Map<string, number>()

  async function current(item: PictureSnapshot) {
    if (recoveryItem !== item.path) recoveryPath = undefined
    const file = vault.getFileByPath(item.path)
    const stat = await boundedNativeRead(disk.stat(item.path), 'check picture before replacement')
    if (!stat && file) await root.checkRoot({ preserveTimeout: true })
    if (
      !file ||
      vault.getFileByPath(item.path) !== file ||
      file.stat.mtime !== item.mtime ||
      file.stat.size !== item.size ||
      stat?.type !== 'file' ||
      stat.size !== item.size
    )
      return false
    // The host index can expose whole milliseconds while guarded stat retains the fraction.
    // Use the precise timestamp for every subsequent check in this batch.
    const indexedMtime = Number.isInteger(item.mtime) ? Math.round(stat.mtime) : stat.mtime
    if (indexedMtime !== item.mtime) return false
    const firstMtime = nativeMtimes.get(item.path)
    if (firstMtime !== undefined) return stat.mtime === firstMtime
    nativeMtimes.set(item.path, stat.mtime)
    return true
  }

  async function readPicture(path: string, operation: string) {
    const stat = await boundedNativeRead(disk.stat(path), operation)
    if (stat?.type !== 'file')
      throw Object.assign(new Error('Picture disappeared'), { code: 'ENOENT' })
    if (stat.size > pictureByteLimit(options.mobile))
      throw new Error('Picture unavailable or exceeds read limit')
    return boundedNativeRead(disk.readBinary(path), operation)
  }

  let finish = await shrinkBatch(items, {
    maxBytes: pictureByteLimit(options.mobile),
    cancelled: options.cancelled,
    current,
    onStorageError: (error) => {
      timedOut =
        error instanceof NativeReadTimeout ||
        error instanceof PictureWriteUnsettled ||
        (error instanceof PictureWriteNotStarted && error.cause instanceof NativeReadTimeout)
    },
    async read(item) {
      return readPicture(item.path, 'read picture for shrinking')
    },
    encode: (_item, source) => encodeSmaller(source, options.largest, options.mobile),
    keep: options.keep,
    async backup(item, source, bytes) {
      try {
        await originals.backup(backupRoot, item.path, source, bytes, () => {
          recoveryItem = item.path
          recoveryPath = backupRoot + '/' + item.path
        })
      } catch (error) {
        if (recoveryPath && !(error instanceof NativeReadTimeout)) {
          try {
            await discard(item)
          } catch (cleanupError) {
            console.debug('[abele] Could not discard unused picture backup', cleanupError)
            if (cleanupError instanceof NativeReadTimeout) throw cleanupError
          }
        }
        throw error
      }
    },
    readBack: (item) => readPicture(item.path, 'verify written picture'),
    async confirm(item) {
      await originals.flush(item.path)
      await originals.confirm(backupRoot, item.path)
    },
    discard,
    settled: () => {
      recoveryPath = undefined
    },
    withTarget(item, work) {
      watchdog = pictureWriteWatchdog(vault, options.stopSignal)
      return watchdog.wait(
        pathCoordinatorOf(vault).run([item.path], () =>
          withVaultAdapterWriteLease(vault, item.path, (receiver) => {
            writeVault = receiver
            return work()
          })
        )
      )
    },
    async replace(item, source, bytes) {
      const file = vault.getFileByPath(item.path)
      try {
        if (!file || options.cancelled?.() || !(await current(item))) return false
        const actual = await readPicture(item.path, 'verify picture before replacement').catch(
          async (error: unknown): Promise<null> => {
            if (!(error instanceof NativeReadTimeout) && !(await current(item))) return null
            throw error
          }
        )
        if (
          !actual ||
          !(await comparePictureBytes(actual, source)) ||
          !(await current(item)) ||
          options.cancelled?.() ||
          vault.getFileByPath(item.path) !== file ||
          file.stat.size !== item.size ||
          file.stat.mtime !== item.mtime
        )
          return false
      } catch (error) {
        throw new PictureWriteNotStarted('Could not check the picture before writing', {
          cause: error,
        })
      }
      await watchdog.write(() => writePictureBytes(writeVault, file, bytes))
      return true
    },
    stopped: options.stopped,
    report(item, result) {
      report(item, result)
    },
  })
  try {
    await originals.finish(timedOut)
  } catch (error) {
    // A missing summary is recoverable from the retained records.
    console.debug('[abele] Could not update picture originals summary', error)
    finish = 'storage'
  }
  return { finish, recoveryPath: finish === 'storage' ? recoveryPath : undefined }

  function discard(item: PictureSnapshot, unwritten?: boolean) {
    return originals.discard(
      backupRoot,
      item.path,
      undefined,
      () => {
        recoveryPath = undefined
      },
      unwritten
    )
  }
}
