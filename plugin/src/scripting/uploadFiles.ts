import { Platform, type App } from 'obsidian'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { assertVaultPath, nativeChunkPort, vaultDisk } from '@/sync/vaultPathLinks'
import { resourceUrl } from '@/sync/mobileResourceRanges'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'
import { tokenOffloadsOf } from '@/sync/tokenOffloadCoordinator'

const chunkSize = 256 * 1024
interface ReadHandle {
  stat?(options: { bigint: true }): Promise<{ size: bigint; isFile(): boolean }>
  read(
    bytes: Uint8Array,
    offset: number,
    length: number,
    position: number
  ): Promise<{ bytesRead: number }>
  close(): Promise<void>
}

export class UploadError extends Error {
  constructor(
    readonly code: string,
    readonly sent = false,
    readonly index?: number
  ) {
    super(
      code +
        (index === undefined ? '' : ' at file ' + index) +
        (sent ? '. The server may have received the request. Check before retrying.' : '')
    )
  }
}

export function browserUploadFetch() {
  const fetcher = (window as Window & { CapacitorWebFetch?: typeof fetch }).CapacitorWebFetch
  if (typeof fetcher !== 'function') throw new UploadError('UPLOAD_UNSUPPORTED')
  return fetcher.bind(window)
}

export function validateUploadPath(path: string) {
  if (
    typeof path !== 'string' ||
    /^(?:[a-z][a-z\d+.-]*:|~\/)|[\\\p{Cc}]/iu.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new UploadError('INVALID_PATH')
}

export async function inspectUploadFile(
  app: App,
  path: string,
  index: number,
  signal: AbortSignal
) {
  validateUploadPath(path)
  const { vault } = app
  const disk = vaultDisk(vault)
  const offloads = tokenOffloadsOf(vault, pathCoordinatorOf(vault))
  const stat = async () => {
    signal.throwIfAborted()
    const file = vault.getFileByPath(path)
    if (
      !file ||
      file.path !== path ||
      offloads.isOffloaded(path) ||
      offloads.originalPath(path) !== path
    )
      throw new UploadError('FILE_NOT_FOUND', false, index)
    await assertVaultPath(disk, path)
    const info = await disk.stat(path)
    if (
      info?.type !== 'file' ||
      !Number.isSafeInteger(info.size) ||
      info.size < 0 ||
      !Number.isFinite(info.mtime)
    )
      throw new UploadError('FILE_NOT_FOUND', false, index)
    signal.throwIfAborted()
    return info
  }
  const initial = await stat().catch(() => {
    throw new UploadError('FILE_NOT_FOUND', false, index)
  })
  const { size, mtime } = initial
  const unchanged = async () => {
    const current = await stat().catch((): null => null)
    signal.throwIfAborted()
    if (current?.size !== size || current.mtime !== mtime)
      throw new UploadError('FILE_CHANGED', false, index)
  }
  const port = nativeChunkPort(disk)
  let handle: ReadHandle | undefined
  async function open() {
    await unchanged()
    if (Platform.isMobile) return
    if (!port.open || !port.fullPath) throw new UploadError('UPLOAD_UNSUPPORTED')
    try {
      handle = await port.open(port.fullPath(path), 'r')
      const info = await handle.stat?.({ bigint: true })
      if (info && (!info.isFile() || Number(info.size) !== size))
        throw new UploadError('FILE_CHANGED', false, index)
      await unchanged()
    } catch (error) {
      if (error instanceof UploadError) throw error
      throw new UploadError('FILE_NOT_FOUND', false, index)
    }
  }
  async function consume(write: (bytes: Uint8Array) => Promise<void>, hashing = false) {
    await unchanged()
    try {
      if (handle) {
        const buffer = new Uint8Array(Math.min(size, chunkSize))
        for (let at = 0; at < size; ) {
          signal.throwIfAborted()
          const { bytesRead } = await handle
            .read(buffer, 0, Math.min(buffer.length, size - at), at)
            .catch(async () => {
              await unchanged()
              throw new UploadError('FILE_READ_FAILED', false, index)
            })
          signal.throwIfAborted()
          if (!bytesRead) throw new UploadError('FILE_CHANGED', false, index)
          await write(buffer.subarray(0, bytesRead))
          at += bytesRead
        }
      } else if (hashing) {
        const fetcher = browserUploadFetch()
        const url = resourceUrl(disk, path)
        for (let at = 0; at < size; at += chunkSize) {
          signal.throwIfAborted()
          const end = Math.min(size, at + chunkSize) - 1
          const range = at + '-' + end
          const response = await fetcher(url, {
            headers: { Range: 'bytes=' + range },
            signal,
            cache: 'no-store',
            redirect: 'error',
          })
          if (
            response.status !== 206 ||
            response.headers.get('Content-Range') !== 'bytes ' + range + '/' + size
          ) {
            await response.body?.cancel()
            throw new UploadError('UPLOAD_UNSUPPORTED')
          }
          const bytes = new Uint8Array(await response.arrayBuffer())
          signal.throwIfAborted()
          if (bytes.length !== end - at + 1) throw new UploadError('FILE_CHANGED', false, index)
          await write(bytes)
        }
      } else {
        const bytes = new Uint8Array(
          await disk.readBinary(path).catch(async () => {
            await unchanged()
            throw new UploadError('FILE_READ_FAILED', false, index)
          })
        )
        signal.throwIfAborted()
        if (bytes.length !== size) throw new UploadError('FILE_CHANGED', false, index)
        await write(bytes)
      }
    } catch (error) {
      if (error instanceof UploadError) throw error
      await unchanged()
      throw error
    }
    await unchanged()
  }
  return {
    size,
    open,
    consume,
    unchanged,
    close: async () => {
      await handle?.close()
    },
  }
}

export async function hashScriptFile(
  app: App,
  path: string,
  algorithm: string,
  signal: AbortSignal
) {
  if (algorithm !== 'SHA-256') throw new UploadError('INVALID_ALGORITHM')
  try {
    const file = await inspectUploadFile(app, path, 0, signal)
    try {
      await file.open()
      const hash = sha256.create()
      await file.consume(async (bytes) => {
        hash.update(bytes)
      }, true)
      return bytesToHex(hash.digest())
    } finally {
      await file.close()
    }
  } catch (error) {
    if (signal.aborted) throw new UploadError('UPLOAD_ABORTED')
    if (error instanceof UploadError) throw error
    throw new UploadError(Platform.isMobile ? 'UPLOAD_UNSUPPORTED' : 'FILE_READ_FAILED')
  }
}
