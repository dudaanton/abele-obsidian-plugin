// @vitest-environment node
import '../helpers/desktopRequire'
import { promises as fsp } from 'node:fs'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { App, DataAdapter } from 'obsidian'
import { VaultFs } from '@/ai/rewind/vaultFs'
import { nativeOf } from '@/sync/nativeVaultFs'

/** Real link(2), not only a fake adapter's exists check. */
describe('native exclusive installation capability', () => {
  it('never overwrites a recreated target and leaves source bytes recoverable', async () => {
    const scratch = fileURLToPath(new URL('../../../.scratch/batch4/fs-13/', import.meta.url))
    await mkdir(scratch, { recursive: true })
    const dir = await mkdtemp(join(scratch, 'sample-'))
    try {
      const native = nativeOf({
        fsPromises: fsp,
        getFullPath: (path: string) => join(dir, path),
      } as unknown as DataAdapter)!
      await fsp.writeFile(join(dir, 'incoming.tmp'), 'incoming bytes')
      await fsp.writeFile(join(dir, 'sample.md'), 'local recreation')
      await expect(native.installExclusive!('incoming.tmp', 'sample.md')).rejects.toThrow(/EEXIST/)
      expect(await fsp.readFile(join(dir, 'sample.md'), 'utf8')).toBe('local recreation')
      expect(await fsp.readFile(join(dir, 'incoming.tmp'), 'utf8')).toBe('incoming bytes')
      await fsp.unlink(join(dir, 'sample.md'))
      await native.installExclusive!('incoming.tmp', 'sample.md')
      expect(await fsp.readFile(join(dir, 'sample.md'), 'utf8')).toBe('incoming bytes')
      expect(await fsp.readFile(join(dir, 'incoming.tmp'), 'utf8')).toBe('incoming bytes')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

it('removes an unindexed empty folder through guarded native disk', async () => {
  const scratch = fileURLToPath(new URL('../../../.scratch/rewind-empty/', import.meta.url))
  await mkdir(scratch, { recursive: true })
  const dir = await mkdtemp(join(scratch, 'sample-'))
  const adapter = {
    fsPromises: fsp,
    getFullPath: (path: string) => join(dir, path),
    list: async () => ({ files: [], folders: [] }),
    rmdir: async () => {
      throw Object.assign(new Error('Path is a directory'), { code: 'EISDIR' })
    },
  }
  const vault = new VaultFs({
    vault: { adapter, getAbstractFileByPath: () => null },
  } as unknown as App)
  try {
    await mkdir(join(dir, '.sample'))
    await expect(vault.removeIfEmpty('.sample')).resolves.toBe(true)
    await expect(fsp.stat(join(dir, '.sample'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
