import type { TFile, Vault } from 'obsidian'
import { BoundedVaultIo } from '@/sync/boundedVaultIo'
import { vaultDisk } from '@/sync/vaultPathLinks'
import { EDIT_BYTES, PREVIEW_BYTES, SAMPLE_BYTES, maybeBinary } from './codeFile'

const readers = new WeakMap<Vault, BoundedVaultIo>()

export async function readCodeFile(vault: Vault, file: TFile, consent: boolean) {
  let reader = readers.get(vault)
  if (!reader) {
    const guarded = vaultDisk(vault)
    const disk = new Proxy(guarded, {
      get(target, key) {
        if (key === 'readBinary') {
          return async (path: string) => {
            const stat = await guarded.stat(path)
            if (!stat || stat.size > 4 * 1024 * 1024)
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
    const binary = maybeBinary(sample, source.size > sample.length)
    if (binary && !consent) {
      await source.assertUnchanged()
      return { size: source.size, binary, bytes: null }
    }
    const limit = consent ? PREVIEW_BYTES : source.size > EDIT_BYTES ? 4 * SAMPLE_BYTES : EDIT_BYTES
    const length = Math.min(source.size, limit)
    const bytes = new Uint8Array(length)
    bytes.set(sample)
    for (let at = sample.length; at < length; at += SAMPLE_BYTES) {
      bytes.set(await source.read(at, Math.min(SAMPLE_BYTES, length - at)), at)
    }
    await source.assertUnchanged()
    return { size: source.size, binary, bytes }
  } finally {
    await source.close()
  }
}
