import { Platform, type App } from 'obsidian'
import { replacePicture } from '@/helpers/reduceImage'
import { createVaultResource } from '@/helpers/vaultUtils'
import { boundedNativeRead, NativeReadTimeout } from '@/sync/nativeReadDeadline'
import { ensureVaultDirectory, nativeOf, vaultDisk } from '@/sync/vaultPathLinks'
import { pictureByteLimit } from './shrinkBatch'
import {
  pictureOriginalRoots,
  unsupportedFlush,
  warnedFlush,
  picturePath,
  hasFingerprints,
  isRecord,
  copyPaths,
  parent,
  summaryPath,
  confirmation,
  hashPicture,
  canRestorePicture,
  displacedStem,
  displacedMarker,
  listDisplaced,
  type ShrinkOriginal,
  type RestoreSkipReason,
  type UnrestoredOriginal,
} from './shrinkRecoveryRecords'
export {
  newOriginalsFolder,
  hashPicture,
  canRestorePicture,
  type ShrinkOriginal,
  type UnrestoredOriginal,
} from './shrinkRecoveryRecords'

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
  async function sidecar(path: string, limit: number) {
    const info = await stat(path)
    if (info?.type !== 'file' || info.size > limit) return
    try {
      return await text(path)
    } catch (error) {
      if ((error as { code?: string })?.code !== 'ENOENT' || (await stat(path))) throw error
    }
  }

  const read = async (path: string) => {
    const info = await stat(path)
    if (!info) throw Object.assign(new Error('Picture disappeared'), { code: 'ENOENT' })
    if (info.type !== 'file' || info.size > maxBytes)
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

  function parse(value: string | undefined): unknown {
    try {
      return value === undefined ? undefined : JSON.parse(value)
    } catch {
      return undefined
    }
  }

  async function inventory(root: string, stopped = () => false): Promise<ShrinkOriginal[]> {
    const summary = summaryPath(root)
    const index = parse(await sidecar(summary, 16_000_000))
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
    const originals: ShrinkOriginal[] = []
    for (const root of await pictureOriginalRoots({ stat, list }, stopped)) {
      if (stopped()) break
      originals.push(...(await inventory(root, stopped)))
    }
    return originals
  }

  async function collectDisplaced(stopped = () => false) {
    return listDisplaced(
      await pictureOriginalRoots({ stat, list }, stopped),
      { stat, list, sidecar },
      stopped
    )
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

  async function writeRecord(path: string, value: string, assertActive?: () => void) {
    await ensureVaultDirectory(disk, parent(path))
    assertActive?.()
    await disk.write(path, value)
    const bytes = new TextEncoder().encode(value).byteLength
    if ((await sidecar(path, bytes)) !== value)
      throw new Error('Picture recovery record differs from source')
  }

  async function recordFor(root: string, path: string) {
    const paths = await copyPaths(root, path)
    const facts = parse(await sidecar(paths.record, 64_000))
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

  async function confirm(root: string, path: string, assertActive?: () => void) {
    const saved = await recordFor(root, path)
    if (!saved) throw new Error('Picture recovery record is missing')
    // Keep the original record intact even if writing the confirmation is interrupted.
    await writeRecord(saved.receipt, confirmation(saved.facts.written), assertActive)
    await flush(saved.receipt)
  }

  async function confirmed(saved: NonNullable<Awaited<ReturnType<typeof recordFor>>>) {
    return (
      !(await stat(saved.restoring)) &&
      (await sidecar(saved.receipt, 4_096)) === confirmation(saved.facts.written)
    )
  }

  async function discard(
    root: string,
    path: string,
    stopped = () => false,
    copyGone?: () => void,
    unwritten = false
  ) {
    const entries = await editing(root)
    const { copy, record, receipt, restoring } = await copyPaths(root, path)
    if (stopped()) return
    // Hide a definite no-write from recovery even if removing its copy fails.
    if (unwritten && (await stat(record))) {
      await disk.remove(record)
      entries.delete(path)
    }
    try {
      await disk.remove(copy)
    } catch (error) {
      uncertainSummary.add(root)
      if ((error as { code?: string })?.code !== 'ENOENT' || (await stat(copy))) throw error
      copyGone?.()
      entries.delete(path)
      return
    }
    copyGone?.()
    entries.delete(path)
    for (const sidecar of [record, receipt, restoring]) {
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

  async function finish(timedOut = false) {
    try {
      if (timedOut) return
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
      for (const folder of (timedOut ? [] : [...prune]).sort((a, b) => b.length - a.length)) {
        try {
          if (!(await stat(folder))) continue
          const entries = await list(folder)
          if (entries.files.length || entries.folders.length) continue
          if (native) await native.rmdirEmpty(folder)
          else await disk.rmdir(folder, false)
        } catch (error) {
          console.debug('[abele] Could not prune picture recovery directories', error)
          if (error instanceof NativeReadTimeout) break
        }
      }
      prune.clear()
    }
  }

  async function forgetAbsent(item: ShrinkOriginal) {
    uncertainSummary.add(item.root)
    if (await stat(item.root)) (await editing(item.root)).delete(item.path)
  }

  async function archived(item: ShrinkOriginal) {
    const paths = await copyPaths(item.root, item.path)
    if (!(await stat(paths.copy)) || !(await stat(paths.record))) {
      await forgetAbsent(item)
      return null
    }
    const saved = await recordFor(item.root, item.path)
    if (!saved && !(await stat(paths.record))) {
      await forgetAbsent(item)
      return null
    }
    return saved
  }

  async function protectRestore(path: string) {
    await writeRecord(path, 'restore in progress')
    await flush(path)
  }

  async function preserveDisplaced(root: string, copy: string, bytes: ArrayBuffer, hash: string) {
    const dot = copy.lastIndexOf('.')
    const base =
      parent(copy) +
      '/' +
      displacedStem(copy.slice(parent(copy).length + 1, dot)) +
      ' (before restore'
    const extension = copy.slice(dot)
    for (let attempt = 1; ; attempt++) {
      const held = base + (attempt === 1 ? '' : ' ' + attempt) + ')' + extension
      const relative = held.slice(root.length + 1)
      const { record } = await copyPaths(root, relative)
      if ((await stat(held)) || (await stat(record))) continue
      await disk.writeBinary(held, bytes)
      if ((await hashPicture(await read(held))) !== hash) {
        throw new Error('Displaced picture verification failed')
      }
      await flush(held)
      const marker = await displacedMarker(root, relative)
      await writeRecord(marker, JSON.stringify(relative))
      await flush(marker)
      return held
    }
  }

  async function restoreOne(
    item: ShrinkOriginal,
    stopped: () => boolean,
    onDisplaced: (path: string) => void
  ): Promise<true | RestoreSkipReason | null> {
    const { root, path } = item
    const saved = await archived(item)
    if (saved === null) return null
    if (!saved || saved.facts.size > maxBytes || stopped()) return 'unavailable'
    const original = await read(saved.copy).catch(async (error: unknown): Promise<null> => {
      if ((error as { code?: string })?.code !== 'ENOENT' || (await stat(saved.copy))) throw error
      await forgetAbsent(item)
      return null
    })
    if (!original) return null
    if ((await hashPicture(original)) !== saved.facts.original) return 'unavailable'
    const wasConfirmed = await confirmed(saved)
    const before = await stat(path)
    if (before) {
      if (before.type !== 'file' || before.size > maxBytes) return 'unavailable'
      const file = vault.getFileByPath(path)
      const current = await read(path)
      const hash = await hashPicture(current)
      if (stopped()) return 'unavailable'
      if (hash === saved.facts.original) {
        await flush(path)
        await discard(root, path)
        return true
      }
      if (!canRestorePicture(hash, saved.facts.written)) {
        if (wasConfirmed) return 'changed'
        onDisplaced(await preserveDisplaced(root, saved.copy, current, hash))
      }
      if (stopped()) return 'unavailable'
      await protectRestore(saved.restoring)
      if (stopped()) return 'unavailable'
      if (file) {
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
          return 'changed'
      } else {
        // A failed create can leave an on-disk file before Obsidian indexes it.
        await disk.writeBinary(path, original)
      }
    } else {
      const parts = path.split('/').slice(0, -1)
      for (let n = 1; n <= parts.length; n++) {
        if (stopped()) return 'unavailable'
        const folder = parts.slice(0, n).join('/')
        const status = await stat(folder)
        if (!status) await vault.createFolder(folder)
        else if (status.type !== 'folder') return 'unavailable'
      }
      if ((await stat(path)) || vault.getAbstractFileByPath(path) || stopped()) return 'unavailable'
      await protectRestore(saved.restoring)
      if (stopped()) return 'unavailable'
      await createVaultResource(app, path, original)
    }
    if ((await hashPicture(await read(path))) !== saved.facts.original)
      throw new Error('Restored bytes differ from original')
    await flush(path)
    await discard(root, path)
    return true
  }

  async function restore(
    items: readonly ShrinkOriginal[],
    stopped = () => false,
    onDisplaced: (path: string) => void = () => {}
  ) {
    const left: UnrestoredOriginal[] = []
    let restored = 0
    const seen = new Set<string>()
    let timedOut = false
    try {
      for (const item of items) {
        if (stopped()) break
        // Restore only the newest copy per path.
        const result = seen.has(item.path) ? 'newer' : await restoreOne(item, stopped, onDisplaced)
        if (result === null) continue
        if (result === true) restored++
        else left.push({ ...item, reason: result })
        seen.add(item.path)
      }
    } catch (error) {
      timedOut = error instanceof NativeReadTimeout
      throw error
    } finally {
      await finish(timedOut)
    }
    return { left, restored }
  }

  async function remove(
    items: readonly ShrinkOriginal[],
    stopped = () => false,
    onIncomplete?: () => void
  ) {
    let unconfirmed = 0
    let timedOut = false
    try {
      for (const item of items) {
        if (stopped()) break
        const saved = await archived(item)
        if (!saved) continue
        if (!(await confirmed(saved))) {
          onIncomplete?.()
          unconfirmed++
          continue
        }
        const copy = await stat(saved.copy)
        if (!copy) {
          await forgetAbsent(item)
          continue
        }
        if (copy.type !== 'file' || copy.size !== saved.facts.size || copy.size !== item.size)
          continue
        const target = await stat(item.path)
        const hash =
          target?.type === 'file' && target.size <= maxBytes
            ? await hashPicture(await read(item.path))
            : undefined
        if (hash !== saved.facts.original && hash !== saved.facts.written) {
          unconfirmed++
          continue
        }
        if (stopped()) break
        await flush(item.path)
        await discard(item.root, item.path, stopped)
      }
    } catch (error) {
      timedOut = error instanceof NativeReadTimeout
      throw error
    } finally {
      await finish(timedOut)
    }
    return unconfirmed
  }

  return { collect, collectDisplaced, backup, confirm, discard, restore, remove, flush, finish }
}
