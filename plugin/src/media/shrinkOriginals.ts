import type { App } from 'obsidian'
import { replacePicture } from '@/helpers/reduceImage'
import { createVaultResource } from '@/helpers/vaultUtils'
import { boundedNativeRead } from '@/sync/nativeReadDeadline'
import { sha256 } from '@/sync/external/hash'
import { ensureVaultDirectory, nativeOf, vaultDisk } from '@/sync/vaultPathLinks'

const trash = '.trash'
const prefix = 'shrink-pictures-v2-'
const datedFolder =
  /^\.trash\/shrink-pictures-(?:v2-)?\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/
const fingerprint = /^[\da-f]{64}$/

export interface ShrinkOriginal {
  root: string
  path: string
  size: number
}

export function newOriginalsFolder() {
  return `${trash}/${prefix}${new Date().toISOString().replaceAll(':', '-')}-${crypto.randomUUID()}`
}

export const hashPicture = (bytes: ArrayBuffer) => sha256(new Uint8Array(bytes))

function children(path: string) {
  return path.split('/').every((part) => part && !part.startsWith('.') && !part.includes('\\'))
}

async function copyPaths(root: string, path: string) {
  if (!datedFolder.test(root) || !children(path)) throw new Error('Invalid picture recovery path')
  const key = await sha256(new TextEncoder().encode(path.normalize('NFC')))
  return { copy: root + '/' + path, record: root + '/.records/' + key + '.json' }
}

const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

export function canRestorePicture(current: string | null, written: string | undefined) {
  return current === null || (written !== undefined && current === written)
}

export function shrinkOriginals(app: App) {
  const { vault } = app
  const disk = vaultDisk(vault)
  const native = nativeOf(disk)
  const read = (path: string) =>
    boundedNativeRead(disk.readBinary(path), 'read picture recovery bytes')
  const stat = (path: string) => boundedNativeRead(disk.stat(path), 'check picture recovery path')
  const list = (path: string) => boundedNativeRead(disk.list(path), 'list picture originals')

  async function collect(): Promise<ShrinkOriginal[]> {
    if (!(await stat(trash))) return []
    const originals: ShrinkOriginal[] = []
    const roots = (await list(trash)).folders
      .filter((root) => datedFolder.test(root))
      .sort()
      .reverse()
    for (const root of roots) {
      const folders = [root]
      for (let index = 0; index < folders.length; index++) {
        const folder = folders[index]
        const entries = await list(folder)
        folders.push(
          ...entries.folders.filter(
            (path) => path.startsWith(root + '/') && children(path.slice(root.length + 1))
          )
        )
        for (const copy of entries.files) {
          if (!copy.startsWith(root + '/')) continue
          const path = copy.slice(root.length + 1)
          if (!children(path)) continue
          const info = await stat(copy)
          if (info?.type === 'file') originals.push({ root, path, size: info.size })
        }
      }
    }
    return originals
  }

  async function backup(
    root: string,
    path: string,
    source: ArrayBuffer,
    replacement: ArrayBuffer,
    verified: () => void
  ) {
    const { copy, record } = await copyPaths(root, path)
    const original = await hashPicture(source)
    const written = await hashPicture(replacement)
    await ensureVaultDirectory(disk, parent(copy))
    await disk.writeBinary(copy, source)
    if ((await hashPicture(await read(copy))) !== original)
      throw new Error('Picture backup differs from source')

    await native?.syncPath?.(copy)
    verified()

    // Write and verify the evidence before the destination can change.
    const facts = JSON.stringify({ original, written })
    await ensureVaultDirectory(disk, parent(record))
    await disk.write(record, facts)
    if ((await boundedNativeRead(disk.read(record), 'verify picture recovery record')) !== facts)
      throw new Error('Picture recovery record differs from source')
    await native?.syncPath?.(record)
  }

  async function discard(root: string, path: string) {
    const { copy, record } = await copyPaths(root, path)
    await disk.remove(copy)
    try {
      if (await stat(record)) await disk.remove(record)
      // Only the two trees that held the copy and record can now be empty.
      for (const start of [parent(copy), parent(record)]) {
        for (
          let folder = start;
          folder === root || folder.startsWith(root + '/');
          folder = parent(folder)
        ) {
          if (!(await stat(folder))) break
          const entries = await list(folder)
          if (entries.files.length || entries.folders.length) break
          if (native?.rmdirEmpty) await native.rmdirEmpty(folder)
          else await disk.rmdir(folder, false)
        }
      }
    } catch (error) {
      console.debug('[abele] Could not prune picture recovery directories', error)
    }
  }

  async function restoreOne(item: ShrinkOriginal) {
    const { root, path } = item
    const { copy, record } = await copyPaths(root, path)
    const original = await read(copy)
    const originalHash = await hashPicture(original)
    let written: string | undefined
    if (await stat(record)) {
      const facts: unknown = JSON.parse(
        await boundedNativeRead(disk.read(record), 'read picture recovery record')
      )
      if (
        !facts ||
        typeof facts !== 'object' ||
        !('original' in facts) ||
        facts.original !== originalHash ||
        !('written' in facts) ||
        typeof facts.written !== 'string' ||
        !fingerprint.test(facts.written)
      )
        return false
      written = facts.written
    } else if (root.startsWith(trash + '/' + prefix)) return false

    const before = await stat(path)
    if (before) {
      const file = vault.getFileByPath(path)
      if (!file || before.type !== 'file' || !written) return false
      const current = await read(path)
      if (!canRestorePicture(await hashPicture(current), written)) return false
      if (
        !(await replacePicture(
          file,
          current,
          original,
          async () => file.path === path && vault.getFileByPath(path) === file
        ))
      )
        return false
    } else {
      const parts = path.split('/').slice(0, -1)
      for (let n = 1; n <= parts.length; n++) {
        const folder = parts.slice(0, n).join('/')
        const status = await stat(folder)
        if (!status) await vault.createFolder(folder)
        else if (status.type !== 'folder') return false
      }
      if ((await stat(path)) || vault.getAbstractFileByPath(path)) return false
      await createVaultResource(app, path, original)
    }
    if ((await hashPicture(await read(path))) !== originalHash)
      throw new Error('Restored bytes differ from original')
    await native?.syncPath?.(path)
    await discard(root, path)
    return true
  }

  async function restore(items: readonly ShrinkOriginal[]) {
    const left: ShrinkOriginal[] = []
    let restored = 0
    // Restore only the newest copy per path. Older generations stay available for deletion.
    const seen = new Set<string>()
    for (const item of items) {
      try {
        if (!seen.has(item.path) && (await restoreOne(item))) restored++
        else left.push(item)
      } catch (error) {
        console.debug('[abele] Could not restore picture original', error)
        left.push(item)
      }
      seen.add(item.path)
    }
    return { left, restored }
  }

  async function remove(items: readonly ShrinkOriginal[]) {
    for (const root of new Set(items.map((item) => item.root))) {
      if (!datedFolder.test(root)) throw new Error('Invalid picture originals folder')
      await disk.rmdir(root, true)
    }
  }

  return {
    collect,
    backup,
    discard,
    restore,
    remove,
    flush: (path: string) => native?.syncPath?.(path),
  }
}
