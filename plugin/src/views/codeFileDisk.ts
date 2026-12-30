import type { TFile, Vault } from 'obsidian'
import { BoundedVaultIo } from '@/sync/boundedVaultIo'
import { vaultDisk } from '@/sync/vaultPathLinks'
import { EDIT_BYTES, PREVIEW_BYTES, SAMPLE_BYTES, codeKind } from './codeFile'

const editReaders = new WeakMap<Vault, BoundedVaultIo>()
const previewReaders = new WeakMap<Vault, BoundedVaultIo>()

export async function readCodeFile(vault: Vault, file: TFile, consent: boolean) {
  const readers = consent ? previewReaders : editReaders
  const wholeReadLimit = consent ? 4 * 1024 * 1024 : EDIT_BYTES
  let reader = readers.get(vault)
  if (!reader) {
    const guarded = vaultDisk(vault)
    const disk = new Proxy(guarded, {
      get(target, key) {
        if (key === 'readBinary') {
          return async (path: string) => {
            const stat = await guarded.stat(path)
            if (!stat || stat.size > wholeReadLimit)
              throw new Error('Large code previews require native range reads')
            return guarded.readBinary(path)
          }
        }
        return Reflect.get(target, key)
      },
    })
    reader = new BoundedVaultIo(disk, undefined, undefined, guarded, vault.configDir)
    readers.set(vault, reader)
  }
  const source = await reader.openRead(file.path)
  try {
    const sample = await source.read(0, Math.min(source.size, SAMPLE_BYTES))
    const kind = codeKind(sample, source.size > sample.length)
    const binary = kind === 'binary'
    if (binary && !consent) {
      await source.assertUnchanged()
      return { size: source.size, binary, bytes: null }
    }
    const limit = consent
      ? PREVIEW_BYTES
      : source.size > EDIT_BYTES || kind === 'encoding'
        ? 4 * SAMPLE_BYTES
        : EDIT_BYTES
    const length = Math.min(source.size, limit)
    const bytes = new Uint8Array(length)
    bytes.set(sample)
    const chunk = 256 * 1024
    for (let at = sample.length; at < length; at += chunk) {
      bytes.set(await source.read(at, Math.min(chunk, length - at)), at)
    }
    await source.assertUnchanged()
    return { size: source.size, binary, bytes }
  } finally {
    await source.close()
  }
}
