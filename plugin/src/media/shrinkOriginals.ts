import { Platform, type App } from 'obsidian'
import { replacePicture } from '@/helpers/reduceImage'
import { createVaultResource } from '@/helpers/vaultUtils'
import { boundedNativeRead } from '@/sync/nativeReadDeadline'
import { sha256 } from '@/sync/external/hash'
import { ensureVaultDirectory, nativeOf, vaultDisk } from '@/sync/vaultPathLinks'
import { pictureByteLimit, pictureKind } from './shrinkBatch'

const trash = '.trash'
const prefix = 'shrink-pictures-v2-'
const datedFolder =
  /^\.trash\/shrink-pictures-v2-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/
const fingerprint = /^[\da-f]{64}$/
const unsupportedFlush = new Set(['ENOTSUP', 'EINVAL', 'ENOSYS', 'EPERM', 'EOPNOTSUPP'])
const warnedFlush = new WeakSet<App['vault']>()

export interface ShrinkOriginal {
  root: string
  path: string
  size: number
}

interface RecoveryRecord {
  path: string
  size: number
  original: string
  written: string
}

export function newOriginalsFolder() {
  return `${trash}/${prefix}${new Date().toISOString().replaceAll(':', '-')}-${crypto.randomUUID()}`
}

export const hashPicture = (bytes: ArrayBuffer) => sha256(new Uint8Array(bytes))

function picturePath(path: unknown): path is string {
  if (typeof path !== 'string') return false
  const dot = path.lastIndexOf('.')
  return (
    dot > path.lastIndexOf('/') &&
    !!pictureKind(path.slice(dot + 1)) &&
    path.split('/').every((part) => part && !part.startsWith('.') && !part.includes('\\'))
  )
}

function hasFingerprints(value: unknown): value is Pick<RecoveryRecord, 'original' | 'written'> {
  if (!value || typeof value !== 'object') return false
  const { original, written } = value as Partial<RecoveryRecord>
  return (
    typeof original === 'string' &&
    fingerprint.test(original) &&
    typeof written === 'string' &&
    fingerprint.test(written)
  )
}

function isRecord(value: unknown): value is RecoveryRecord {
  if (!hasFingerprints(value)) return false
  const { path, size } = value as Partial<RecoveryRecord>
  return picturePath(path) && typeof size === 'number' && Number.isSafeInteger(size) && size >= 0
}

async function copyPaths(root: string, path: string) {
  if (!datedFolder.test(root) || !picturePath(path))
    throw new Error('Invalid picture recovery path')
  const key = await sha256(new TextEncoder().encode(path.normalize('NFC')))
  const record = root + '/.records/' + key + '.json'
  return { copy: root + '/' + path, record, receipt: record + '.confirmed' }
}

const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const summaryPath = (root: string) => root + '/.summary.json'
const confirmation = (written: string) => JSON.stringify({ confirmed: true, written })

export function canRestorePicture(current: string | null, written: string | undefined) {
  return current === null || (written !== undefined && current === written)
}

export function shrinkOriginals(app: App) {
  const { vault } = app
  const disk = vaultDisk(vault)
  const native = nativeOf(disk)
  const pending = new Map<string, Map<string, ShrinkOriginal>>()
  const prune = new Set<string>()
  const uncertainSummary = new Set<string>()
  const maxBytes = pictureByteLimit(Platform.isMobile)

  const stat = (path: string) => boundedNativeRead(disk.stat(path), 'check picture recovery path')
  const list = (path: string) => boundedNativeRead(disk.list(path), 'list picture originals')
  const text = (path: string) => boundedNativeRead(disk.read(path), 'read picture recovery record')
  const read = async (path: string) => {
    const info = await stat(path)
    if (info?.type !== 'file' || info.size > maxBytes)
      throw new Error('Picture unavailable or exceeds read limit')
    return boundedNativeRead(disk.readBinary(path), 'read picture recovery bytes')
  }

  const flushedDirectories = new Set<string>()

  async function flush(path: string) {
    if (!native?.syncFile) return
    const sync = native.syncFile.bind(native)
    const barrier = async (target: string) => {
      try {
        await sync(target)
      } catch (error) {
        const code = (error as { code?: string })?.code
        if (!code || !unsupportedFlush.has(code)) throw error
        if (!warnedFlush.has(vault)) {
          warnedFlush.add(vault)
          console.debug(
            '[abele] Picture storage does not support a flush; using readback verification',
            error
          )
        }
      }
    }
    await barrier(path)
    // Keep these portable barriers separate from the sync engine's durability receipts.
    // Always check the file's parent and a newly created branch of ancestors.
    for (let folder = parent(path); ; folder = parent(folder)) {
      await barrier(folder)
      if (!folder || flushedDirectories.has(folder)) break
      flushedDirectories.add(folder)
    }
  }

  function parse(value: string): unknown {
    try {
      return JSON.parse(value)
    } catch {
      return undefined
    }
  }

  async function inventory(root: string, stopped = () => false): Promise<ShrinkOriginal[]> {
    const summary = summaryPath(root)
    if (await stat(summary)) {
      const index = parse(await text(summary))
      if (
        index &&
        typeof index === 'object' &&
        'files' in index &&
        Array.isArray(index.files) &&
        'count' in index &&
        index.count === index.files.length &&
        index.files.every(
          (item) => picturePath(item?.path) && Number.isSafeInteger(item.size) && item.size >= 0
        ) &&
        'bytes' in index &&
        index.bytes === index.files.reduce((sum, item) => sum + item.size, 0)
      )
        return index.files.map(({ path, size }) => ({ root, path, size }))
    }

    if (!(await stat(root + '/.records'))) return []
    const result: ShrinkOriginal[] = []
    const folders = [root]
    const prefix = root + '/'
    for (let index = 0; index < folders.length && !stopped(); index++) {
      const entries = await list(folders[index])
      folders.push(
        ...entries.folders.filter(
          (folder) =>
            folder.startsWith(prefix) &&
            folder
              .slice(prefix.length)
              .split('/')
              .every((part) => part && !part.startsWith('.') && !part.includes('\\'))
        )
      )
      for (const copy of entries.files) {
        if (stopped()) break
        const path = copy.slice(prefix.length)
        if (!copy.startsWith(prefix) || !picturePath(path)) continue
        const saved = await recordFor(root, path)
        if (saved && (await stat(copy))?.type === 'file')
          result.push({ root, path, size: saved.facts.size })
      }
    }
    return result
  }

  async function collect(stopped = () => false): Promise<ShrinkOriginal[]> {
    if (stopped() || !(await stat(trash))) return []
    const roots = (await list(trash)).folders
      .filter((root) => datedFolder.test(root))
      .sort()
      .reverse()
    const originals: ShrinkOriginal[] = []
    for (const root of roots) {
      if (stopped()) break
      originals.push(...(await inventory(root, stopped)))
    }
    return originals
  }

  async function editing(root: string) {
    let entries = pending.get(root)
    if (!entries) {
      entries = new Map((await inventory(root)).map((item) => [item.path, item]))
      // A crash mid-operation forces the next collector to rediscover the surviving records.
      const summary = summaryPath(root)
      if (await stat(summary)) await disk.remove(summary)
      pending.set(root, entries)
    }
    return entries
  }

  async function backup(
    root: string,
    path: string,
    source: ArrayBuffer,
    replacement: ArrayBuffer,
    verified: () => void
  ) {
    const paths = await copyPaths(root, path)
    const entries = await editing(root)
    const original = await hashPicture(source)
    const written = await hashPicture(replacement)
    await ensureVaultDirectory(disk, parent(paths.copy))
    await disk.writeBinary(paths.copy, source)
    if ((await hashPicture(await read(paths.copy))) !== original)
      throw new Error('Picture backup differs from source')

    verified()
    try {
      await writeRecord(
        paths.record,
        JSON.stringify({ path, size: source.byteLength, original, written })
      )
    } catch (error) {
      uncertainSummary.add(root)
      throw error
    }
    entries.set(path, { root, path, size: source.byteLength })
    await flush(paths.copy)
    await flush(paths.record)
  }

  async function writeRecord(path: string, value: string) {
    await ensureVaultDirectory(disk, parent(path))
    await disk.write(path, value)
    if ((await text(path)) !== value) throw new Error('Picture recovery record differs from source')
  }

  async function recordFor(root: string, path: string) {
    const paths = await copyPaths(root, path)
    if (!(await stat(paths.record))) return
    const facts = parse(await text(paths.record))
    if (isRecord(facts) && facts.path === path) return { ...paths, facts }
    // Early v2 records held fingerprints only. With no receipt, they remain unconfirmed.
    if (!hasFingerprints(facts) || 'path' in facts || 'size' in facts) return
    const copy = await stat(paths.copy)
    if (copy?.type === 'file')
      return {
        ...paths,
        facts: { original: facts.original, written: facts.written, path, size: copy.size },
      }
  }

  async function confirm(root: string, path: string) {
    const saved = await recordFor(root, path)
    if (!saved) throw new Error('Picture recovery record is missing')
    // Keep the original record intact even if writing the confirmation is interrupted.
    await writeRecord(saved.receipt, confirmation(saved.facts.written))
    await flush(saved.receipt)
  }

  async function confirmed(saved: NonNullable<Awaited<ReturnType<typeof recordFor>>>) {
    return (
      (await stat(saved.receipt))?.type === 'file' &&
      (await text(saved.receipt)) === confirmation(saved.facts.written)
    )
  }

  async function discard(root: string, path: string, stopped = () => false) {
    const entries = await editing(root)
    const { copy, record, receipt } = await copyPaths(root, path)
    if (stopped()) return
    try {
      await disk.remove(copy)
    } catch (error) {
      uncertainSummary.add(root)
      throw error
    }
    entries.delete(path)
    for (const sidecar of [record, receipt]) {
      if (await stat(sidecar)) await disk.remove(sidecar)
    }
    for (const start of [parent(copy), parent(record)]) {
      for (
        let folder = start;
        folder === root || folder.startsWith(root + '/');
        folder = parent(folder)
      )
        prune.add(folder)
    }
  }

  async function finish() {
    try {
      for (const [root, entries] of pending) {
        if (!entries.size || uncertainSummary.has(root)) continue
        const files = [...entries.values()].map(({ path, size }) => ({ path, size }))
        const bytes = files.reduce((total, file) => total + file.size, 0)
        await disk.write(summaryPath(root), JSON.stringify({ count: files.length, bytes, files }))
      }
    } finally {
      pending.clear()
      uncertainSummary.clear()
      flushedDirectories.clear()
      for (const folder of [...prune].sort((a, b) => b.length - a.length)) {
        try {
          if (!(await stat(folder))) continue
          const entries = await list(folder)
          if (entries.files.length || entries.folders.length) continue
          if (native) await native.rmdirEmpty(folder)
          else await disk.rmdir(folder, false)
        } catch (error) {
          console.debug('[abele] Could not prune picture recovery directories', error)
        }
      }
      prune.clear()
    }
  }

  async function restoreOne(item: ShrinkOriginal, stopped: () => boolean) {
    const { root, path } = item
    const saved = await recordFor(root, path)
    if (!saved || saved.facts.size > maxBytes || stopped()) return false
    const original = await read(saved.copy)
    if ((await hashPicture(original)) !== saved.facts.original) return false
    const wasConfirmed = await confirmed(saved)
    const before = await stat(path)
    if (before) {
      const file = vault.getFileByPath(path)
      if (!file || before.type !== 'file' || before.size > maxBytes) return false
      const current = await read(path)
      const hash = await hashPicture(current)
      if (stopped()) return false
      if (hash === saved.facts.original) {
        await discard(root, path)
        return true
      }
      if (!canRestorePicture(hash, saved.facts.written)) {
        if (wasConfirmed) return false
        const extension = path.slice(path.lastIndexOf('.'))
        const held = parent(saved.copy) + '/.before-restore-' + hash + extension
        if (!(await stat(held))) {
          if (stopped()) return false
          await disk.writeBinary(held, current)
        }
        if ((await hashPicture(await read(held))) !== hash)
          throw new Error('Displaced picture verification failed')
        await flush(held)
      }
      if (
        !(await replacePicture(
          file,
          current,
          original,
          async () =>
            !stopped() &&
            file.path === path &&
            vault.getFileByPath(path) === file &&
            (await stat(path))?.size === current.byteLength
        ))
      )
        return false
    } else {
      const parts = path.split('/').slice(0, -1)
      for (let n = 1; n <= parts.length; n++) {
        if (stopped()) return false
        const folder = parts.slice(0, n).join('/')
        const status = await stat(folder)
        if (!status) await vault.createFolder(folder)
        else if (status.type !== 'folder') return false
      }
      if ((await stat(path)) || vault.getAbstractFileByPath(path) || stopped()) return false
      await createVaultResource(app, path, original)
    }
    if ((await hashPicture(await read(path))) !== saved.facts.original)
      throw new Error('Restored bytes differ from original')
    await flush(path)
    await discard(root, path)
    return true
  }

  async function restore(items: readonly ShrinkOriginal[], stopped = () => false) {
    const left: ShrinkOriginal[] = []
    let restored = 0
    const seen = new Set<string>()
    try {
      for (const item of items) {
        if (stopped()) break
        // Restore only the newest copy per path.
        if (!seen.has(item.path) && (await restoreOne(item, stopped))) restored++
        else left.push(item)
        seen.add(item.path)
      }
    } finally {
      await finish()
    }
    return { left, restored }
  }

  async function remove(items: readonly ShrinkOriginal[], stopped = () => false) {
    let unconfirmed = 0
    try {
      for (const item of items) {
        if (stopped()) break
        const saved = await recordFor(item.root, item.path)
        if (!saved) continue
        if (!(await confirmed(saved))) {
          unconfirmed++
          continue
        }
        const copy = await stat(saved.copy)
        if (copy?.type !== 'file' || copy.size !== saved.facts.size || copy.size !== item.size)
          continue
        if (stopped()) break
        await discard(item.root, item.path, stopped)
      }
    } finally {
      await finish()
    }
    return unconfirmed
  }

  return { collect, backup, confirm, discard, restore, remove, flush, finish }
}
